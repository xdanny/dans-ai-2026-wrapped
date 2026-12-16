// Build the two small downloads in the browser so their source files are the
// same ones checked by the Pages package. Use stored (uncompressed) ZIP entries.
const utf8=new TextEncoder();
const u16=n=>[n&255,n>>>8&255];
const u32=n=>[...u16(n),...u16(n>>>16)];

function crc32(bytes) {
  let n=-1;
  for(const byte of bytes){
    n^=byte;
    for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);
  }
  return ~n;
}

export function zip(entries) {
  const local=[],central=[];
  let offset=0,size=0;
  for(const [path,content] of entries){
    if(!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_.-]+)+$/.test(path)||path.split("/").some(part=>part.startsWith(".")))throw Error("Invalid download path");
    const name=utf8.encode(path), bytes=typeof content==="string"?utf8.encode(content):content;
    // UTF-8 filenames, no compression, fixed DOS date of 1980-01-01.
    const fields=[...u16(20),...u16(0x800),...u16(0),...u16(0),...u16(33),
      ...u32(crc32(bytes)),...u32(bytes.length),...u32(bytes.length),...u16(name.length),...u16(0)];
    const header=Uint8Array.of(...u32(0x04034b50),...fields,...name);
    const record=Uint8Array.of(...u32(0x02014b50),...u16(20),...fields,
      ...u16(0),...u16(0),...u16(0),...u32(0),...u32(offset),...name);
    local.push(header,bytes);
    central.push(record);
    offset+=header.length+bytes.length;
    size+=record.length;
  }
  const count=u16(central.length);
  const end=Uint8Array.of(...u32(0x06054b50),...u16(0),...u16(0),...count,...count,...u32(size),...u32(offset),...u16(0));
  return new Blob([...local,...central,end],{type:"application/zip"});
}

const extractor=["trace-extraction/SKILL.md","trace-extraction/agents/openai.yaml","trace-extraction/scripts/evidence.mjs"];
const example=["dbt-duckdb/SKILL.md","dbt-duckdb/agents/openai.yaml"];

export function bundle(study,files,full) {
  const entries=new Map();
  for(const file of full?[...extractor,...example]:extractor)entries.set(file,files.get(file));
  if(full){
    const {base,omit,decisions}=study.proposal;
    const json=data=>JSON.stringify(data,null,2)+"\n";
    for(const [name,file] of Object.entries(study.teacherSources.skills))entries.set("review/"+name+".md",file.body);
    entries.set("review/base.md",base);
    entries.set("review/omit.json",json(omit));
    entries.set("review/decisions.json",json(decisions));
    entries.set("review/traces.json",JSON.stringify(study.teachers.map(({run,events})=>({run,events}))));
    entries.set("review/verify.txt",[
      "December study. review/base.md is the 344-token control. dbt-duckdb/SKILL.md is the 593-token augmented skill.",
      "The base was adapted from the two Taxi skills without the traces.",
      "Run these commands from the extracted directory with Node.js 18 or later.",
      "The first command creates a new packet. Choose a fresh name on repeat runs.",
      "",
      "node trace-extraction/scripts/evidence.mjs prepare review/traces.json packet.json --omit review/omit.json review/dbt-data-product.md review/duckdb-analysis.md review/base.md",
      "node trace-extraction/scripts/evidence.mjs check packet.json review/decisions.json dbt-duckdb/SKILL.md review/base.md",
      "",
      "The second command checks the evidence references and every byte of the augmented file.",
      "Review the decisions separately to judge whether each addition follows from the evidence.",
      "Install the trace-extraction folder alone to use it for another task. Keep the two dbt versions separate.",""
    ].join("\n"));
  }
  return zip(entries);
}

async function source(file,expected) {
  const response=await fetch(new URL("./skills/"+file,import.meta.url));
  if(!response.ok)throw Error("Missing file");
  const bytes=new Uint8Array(await response.arrayBuffer());
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  if(Array.from(digest,n=>n.toString(16).padStart(2,"0")).join("")!==expected)throw Error("Changed file");
  return [file,bytes];
}

const summaries={
  "lookup-coverage":"Check uniqueness and count matches per role. One missing match and one double match can cancel out in the total.",
  "aggregate-grain":"Test the full grouping key. A subtotal and a row with an unknown category can look identical.",
  "dbt-coverage":"Check where dbt ran and which tables it built. An old table can still exist in the target database.",
  "source-reconciliation":"Recompute values by key from the complete input snapshot. Two groups can swap amounts without changing the total.",
  "export-assurance":"Compare the exported values with the expected rows. Check for precision loss and missing duplicates.",
  "duckdb-results":"Parse the queries and read each result before running the next. A batch can display only its last result."
};

export function plan(study,inspect,{node,button}) {
  const {changes}=study.proposal.decisions;
  const list=document.querySelector("#additions");
  for(const c of changes.filter(c=>["keep","qualify"].includes(c.decision))){
    const row=node("li");
    row.append(button(c.title+" ↗",()=>inspect.info("council",c.id),"link"),node("p",summaries[c.id]||c.rule));
    list.append(row);
  }
  const status=document.querySelector("#download-note");
  for(const control of document.querySelectorAll("[data-skill-download]")){
    control.onclick=async()=>{
      const full=control.dataset.skillDownload==="example";
      const paths=full?[...extractor,...example]:extractor;
      status.textContent="Checking the skill files…";
      control.disabled=true;
      try{
        const files=new Map(await Promise.all(paths.map(f=>source(f,study.proposal.files[f]))));
        const url=URL.createObjectURL(bundle(study,files,full));
        const link=node("a");
        link.href=url;
        link.download=full?"dbt-duckdb-example.zip":"trace-extraction.zip";
        link.click();
        setTimeout(()=>URL.revokeObjectURL(url),5000);
        status.textContent=full?"The example includes both skills and the evidence. See review/verify.txt for the two verification commands.":"The ZIP contains the trace-extraction folder. Start with SKILL.md.";
      }catch{status.textContent="I couldn’t verify the download. Reload the page and try again."}
      finally{control.disabled=false}
    };
  }
}
