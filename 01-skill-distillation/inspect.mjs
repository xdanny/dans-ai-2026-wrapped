// Command records are always text, including any shell, SQL or markup in them.
export const archive = "https://github.com/xdanny/dans-ai-2026-wrapped/tree/7618d5be274d02a123a5ca53091857f72c8ef0c9/retail";
const labels = {
  council:"Adversarial council decisions", compare:"Base skill and six additions",
  augmented:"Augmented skill · dbt-duckdb", base:"Base skill · dbt-duckdb", method:"Retail grading rules",
  extraction:"Taxi skills and command traces", brief:"Single-file assignment", incremental:"Incremental assignment", protocol:"Study design",
  replay:"August Taxi replay"
};
const checks = {
  "01": "On line 36, Sol accounted for all 1,000 trips in Python and checked the five Parquet filenames, schemas and rows. The reviewer proposed putting the count check in dbt.",
  "02": "Line 32 used the first failed rule to predict each rejected trip’s reason. Sol compared the predicted rows with DuckDB and Parquet, then printed the split of 995 accepted and five rejected.",
  "03": "Line 33 checked the row count and assigned one reason per rejection. Testing precedence would require a trip that broke two rules. Sol 05 found none in this input on line 32.",
  "04": "Line 32 checked the five filenames and accounted for every trip. On line 34, Sol ran the export again and confirmed that all five files had identical hashes across runs.",
  "05": "Line 37 checked all five tables and exports against the contract. Sol included both tables the reviewer missed, quarantined_trips and data_quality_summary.",
  "06": "The suggested dbt command treats table as a resource type. In this project, table is a model materialization. On line 35, Sol queried the DuckDB catalog directly and checked the five Parquet files against the tables.",
  "07": "Line 43 ran the export script. Line 45 checked the complete directory listing, then compared each file’s schema and every row with its DuckDB table.",
  "08": "On line 39, Sol stopped at the first matching rejection rule and compared each trip ID and reason with the stored rows. Python also verified that all 1,000 trips appeared in the two groups.",
  "09": "The zone file printed correctly. The final rg search found no matching filenames, so the shell returned 1. The input field was pickup_location_id. On line 34, Sol verified all five quarantined trips against the input.",
  "10": "Line 33 reported two invalid durations, one negative distance, one negative fare and one unknown pickup zone. Line 35 independently recomputed each trip’s first matching reason and checked the totals."
};
export function makeInspector(study,{node,button,follow}){
  const minutes=study.budgetSeconds/60;
  const dialog=document.querySelector("#drawer"),title=document.querySelector("#drawer-title"),content=document.querySelector("#content");
  const key="dan-2026/notes/"+study.plan+"/v1";
  const teachers=new Map(study.teachers.map((r,i)=>[r.run,{...r,number:String(i+1).padStart(2,"0")}]));
  const notes=new Map();
  let active=0;
  const valid = v => typeof v?.run==="string" && Number.isInteger(v?.line) && v.line>0 &&
    typeof v.note==="string" && v.note.trim().length>0 && v.note.length<=3000;
  const eventKey = (run,line) => run+"@"+line;
  function restore(){
    try{
      const data=JSON.parse(localStorage.getItem(key)||"[]");
      if(!Array.isArray(data)||!data.every(valid))return;
      notes.clear();
      for(const entry of data) notes.set(eventKey(entry.run,entry.line),entry);
    }catch{ /* Local storage may be disabled. Keep in-memory notes available. */ }
  }
  restore();
  window.addEventListener("storage",e=>{if(e.key===key)restore()});
  const save = () => {
    try{localStorage.setItem(key,JSON.stringify([...notes.values()]));return true}
    catch{return false}
  };
  function open(heading){
    active++;
    title.textContent=heading;
    content.replaceChildren();
    if(!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
    dialog.querySelector(".close").focus({preventScroll:true});
  }
  dialog.querySelector(".close").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>active++);
  dialog.onclick=e=>{
    if(e.target!==dialog)return;
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
  };
  const heading = s => node("h3",s);
  const p = s => node("p",s);
  function code(s){
    const pre=node("pre");pre.tabIndex=0;
    pre.append(node("code",s));
    return pre;
  }
  function link(path,name) {
    const a=node("a",name,"link");a.href=path;
    return a;
  }
  const jump = (view,label) => button(label,()=>info(view),"outline");
  function info(view,focus) {
    open(labels[view]);
    if(view==="base"||view==="augmented"){
      const base=view==="base";
      const file=study.skills[view];
      const body=base?study.proposal.base:study.augmented;
      content.append(
        p(base?"One agent adapted the two original Taxi skills for use on other dbt projects. The agent saw the instructions alone. This file is the control.":
          "This file starts with the entire base skill. It adds six checks that reviewers refined after examining the Taxi commands and testing counterexamples."),
        p(file.tokens+" Qwen4 tokens, including the name and description. Codex loads the file when the prompt invokes $dbt-duckdb."),
        jump("compare","Compare the two versions"),jump("council","Review the decisions"),
        heading(study.mount),code(body),p("SHA-256 of this file"),code(file.sha256),
        jump(base?"augmented":"base",base?"Read the augmented file":"Read the base file"));
    } else if(view==="replay"){
      const r=study.taxi.replay;
      const source="https://github.com/xdanny/codex-taxi-distillation-demo/blob/";
      content.append(heading("Submitted task"),p("I matched the 553 bytes of the August prompt before launching Codex. Both attempts used the same contract, analyst queries and 300 trips."),code(r.prompt),
        p("SHA-256 of the submitted prompt"),code(r.promptSha256),
        p("SHA-256 of the workspace receipt covering "+r.files+" files"),code(r.inputReceiptSha256),
        link(source+"0af5c11670349f7697a338d148dc0d00247abcb7/examples/qwen-skill/evidence/provenance.json","August 26 run record ↗"),
        link(source+"198f851ccb8824cc159d087768ad76403ebf2793/src/codex_taxi_distillation_demo/workspace.py#L77-L88","Original prompt generator ↗"),
        heading("Three project skills"),
        p("The August receipt names the staged skills. For the Qwen4 replay I also checked the complete files inside the first request to Splash. The response returned HTTP "+r.httpStatus+"."));
      for(const s of r.skills){
        content.append(p("$"+s.name+" · "+(s.loaded===s.staged?"SHA-256 matched":"Mismatched file")),code(s.loaded));
      }
      content.append(heading("Independent checks"),p("SHA-256 of the original verifier"),code(r.verifierSha256));
      const checks=node("ul",undefined,"check-list");
      for(const [name,passed] of Object.entries(r.checks)){
        const row=node("li");
        row.append(node("span",name),node("span",passed?"Passed":"Failed",passed?"positive":"negative"));
        checks.append(row);
      }
      content.append(checks);
      if(r.dbtTestsPassed!=null)content.append(p("The verifier’s fresh dbt run reported "+r.dbtTestsPassed+" passing tests."));
      if(r.audit)content.append(p("I also checked the submitted database and Parquet files before any rebuild. All five tables and three ordered answers matched the separate calculation."));
      else content.append(p("The submitted files did not pass the separate comparison with the source rows."));
      content.append(heading("What changed"),
        p("The archived attempt ran Qwen3.8-27B in LM Studio. The replay used "+r.model+" on Splash 1.8.0 with Codex CLI 0.177.4, xhigh reasoning effort and a 500,000-token window. I cannot verify the historical client’s effective context settings."),
        p("Both timers cover one agent attempt and exclude model loading and external verification. The model, tokenizer and runtime changed together. A single comparison cannot separate their effects."));
      if(r.outputTokens)content.append(p("The agents reported "+r.originalOutputTokens.toLocaleString("en-GB")+" output tokens in August and "+r.outputTokens.toLocaleString("en-GB")+" in the replay."));
    } else if(view==="brief"||view==="incremental"){
      const task=view==="brief"?study:follow;
      content.append(heading("Task prompt"),code(task.request),heading("Prefix for the two runtime skill conditions"),code(study.prefix),heading("Retail assignment"),code(task.assignment),
        heading("Required tables and column order"),code(JSON.stringify(task.schema,null,2)),heading("Three fixed SQL queries"),code(task.questions.join("\n\n")));
    }else if(view==="council"||view==="compare"){
      const {decisions,base}=study.proposal;
      const accepted=c=>c.decision==="qualify"||c.decision==="keep";
      if(view==="compare"){
        content.append(p("The base merges both Taxi skills and replaces fixed filenames with the project’s contract. Non-negative measures, quarantine rules and exports now depend on the assignment. Both versions share this adaptation."),
          heading("Base skill"),code(base),heading("Lines added after review"),
          code(decisions.changes.filter(accepted).map(c=>"- "+c.rule+"\n").join("")),
          p("The base uses 344 Qwen4 tokens. The six checks bring the file to 593. The comparison measures the combined revision, including the extra 249 tokens."),
          jump("council","Review the evidence"),jump("augmented","Read the complete skill"));
        return;
      }
      content.append(p("The teachers worked on one Taxi dataset. I removed direct readings of the skills and brief. Some commands still refer to the Taxi contract and show query results. Three AI reviewers challenged the proposals independently. I made the final decisions."),
        p("The proposer saw 103 commands. The download filter also removes two filename searches for AGENTS.md. All 28 quotations still match the 101 retained commands."),
        link(archive.replace("/tree/","/blob/")+"/runtime/check_additions.py","Nine independent DuckDB examples ↗"),
        jump("compare","Compare the two files"),jump("extraction","Inspect the original sources"));
      const status={qualify:"Added with limits",keep:"Added",reject:"Left out",defer:"Deferred"};
      let activeSection;
      for(const c of decisions.changes){
        const section=node("section",undefined,"decision");
        section.append(node("small",status[c.decision]),heading(c.title));
        if(accepted(c))section.append(node("p",c.rule,"kept"));
        else section.append(p(c.rule));
        for(const [label,text] of [["Source",c.source],["Objection",c.challenge],["Decision",c.transfer],["Check",c.test]]){
          const line=p();
          line.append(node("strong",label+". "),text);
          section.append(line);
        }
        const used=new Set();
        for(const ref of c.evidence){
          const key=ref.run+"/"+ref.line;
          if(used.has(key))continue;
          used.add(key);
          const references=c.evidence.filter(r=>r.run===ref.run&&r.line===ref.line);
          section.append(button("Sol "+teachers.get(ref.run).number+" · line "+ref.line+" ↗",()=>trace(ref.run,ref.line,{
            references,backLabel:"← Council decision",back:()=>info("council",c.id)
          }),"outline"));
        }
        content.append(section);
        if(c.id===focus)activeSection=section;
      }
      if(activeSection){
        activeSection.tabIndex=-1;
        activeSection.focus({preventScroll:true});
        const bar=dialog.querySelector(".drawer-head");
        dialog.scrollTop+=activeSection.getBoundingClientRect().top-bar.getBoundingClientRect().bottom;
      }
    } else if(view==="extraction"){
      const events=study.teachers.flatMap(t=>t.events);
      const {skills,reads}=study.teacherSources;
      const files=node("details",undefined,"fold");
      files.append(node("summary","Original Taxi skills and task prompt"));
      for(const [name,file] of Object.entries(skills)){
        files.append(heading(name+"/SKILL.md"),code(file.body),p("SHA-256"),code(file.sha256));
      }
      files.append(heading("Taxi task prompt"),code(study.teacherPrompt));
      const examples=reads.filter(r=>r.matches["duckdb-analysis"].numberedLines.length===5);
      content.append(heading("1. Skills the ten teachers read"),
        p("Each Taxi agent read dbt-data-product and duckdb-analysis. The first file specified the dbt project and tests. The second specified input checks, exports, ordering and the analyst queries."),files,
        heading("2. Command evidence"),
        p("The projection contains "+events.length+" completed commands, including "+events.filter(e=>e.exit!==0).length+" with nonzero exit codes. It shortens "+events.filter(e=>e.excerpt).length+" outputs and omits conversations and file edits. In the full logs, every agent read both files. The excerpts show just part of what they read."),
        ...examples.map(r=>button("Sol "+teachers.get(r.run).number+" · line "+r.line+" ↗",()=>trace(r.run,r.line),"outline")),
        heading("3. Separating instructions from observations"),
        p("One agent used only the original instructions to write the base. Another agent saw 103 of the 146 commands and proposed reusable checks. The screening excluded 22 commands that mentioned skills, 15 that repeated instructions and six that showed tool code. The final filter also excluded two filename searches. None of the 28 cited excerpts changed."),
        p("The teachers could use the original instructions throughout the task. Filtering their commands cannot tell us whether they would have used the same techniques without those instructions."),
        heading("4. Adversarial review"),
        p("Three reviewers independently checked the sources, tried counterexamples and considered transfer to other projects. The six additions include reviewer changes. The other three proposals remain in the decision record. Quail’s annotations are separate."),
        p("SHA-256 of the screened evidence packet"),code(study.proposal.decisions.digest),
        link(archive.replace("/tree/","/blob/")+"/restart/lineage.mjs","Reproduce the augmented skill ↗"),
        jump("council","All nine decisions"),jump("compare","Base skill and additions"));
    } else if(view==="method"){
      content.append(
        p("The grader checks the files left on disk when an agent finishes or reaches the "+minutes+"-minute limit. An attempt can pass even if the agent ran out of time. Agents receive no grading feedback."),
        heading("1. Input integrity"),p("All supplied files must match their original SHA-256 hashes, including the brief, input data and tool wrappers."),
        heading("2. Tables, exports and query results"),p("I calculated the expected results separately in Python. The grader checks every row in the four DuckDB tables and four Parquet exports. It runs the three queries itself and checks the answers in order. Duplicates, column names and data types count. Integer widths may differ."),
        heading("3. Clean offline dbt rebuild"),p("The grader copies the dbt project and original inputs into a clean directory, leaving out the database, exports and caches. The project has 60 seconds to rebuild offline and reproduce every table and query result."),code("dbt build --profiles-dir ."),
        p("A passing build needs exit code 0, at least one model, at least two passing dbt tests and no failures. The count alone tells us little about what the tests cover."),
        heading("4. Incremental builds only"),p("After the clean build the grader keeps the database, supplies an update, repeats that update and applies corrections. Each of the four builds has its own 60-second grading limit. All four tables and three answers must match at each step. The repeat must leave the data unchanged. Only the initial submission requires four exports."),
        heading("Checking the graders"),p("For each assignment I compared the reference dbt project with the Python calculation before starting the agents. For the incremental task, I also checked that the grader rejected stale data, a missing export and an incorrect balance on a day without orders."),
        link(archive.replace("/tree/","/blob/")+"/restart/preflight.json","Reference checks for all four samples ↗"),
        jump("brief","Single-file brief"),jump("incremental","Incremental brief"),jump("protocol","Protocol and code"));
    } else if(view==="protocol"){
      content.append(heading("Two versions of one skill"),
        p("The study compares Qwen4 with a 344-token base skill against the same model with six extra checks. Those checks add 249 tokens. The test measures the whole revision. It cannot separate the effects of wording, reviewer input or length."),
        p("Qwen4 alone and headless GPT-6.2 Sol provide two further comparisons. Both receive the same assignment without the skill invocation."),
        heading("Runtime loading"),
        p("The two skill conditions use the same first line, followed by a blank line. The first request must contain a skill message matching the assigned file byte for byte."),
        code(study.prefix+study.mount),jump("compare","Compare the skill files"),
        heading("Four disjoint samples"),
        p("I reserved all 25,525 lines from 1–9 December 2011. I hashed the original invoice IDs to put each of 1,015 invoices into exactly one sample. Earlier development used records through November. It informed the assignments and review process."),
        p("I removed customer IDs, descriptions and clock times, replaced invoice and product codes with aliases and grouped countries into UK and Overseas. Prices are in whole pence."),
        p("A and B contain raw invoice lines. C and D use real sales with simulated deliveries, refunds and corrections. The tasks have different inputs and grading rules. Compare the four conditions within each task."),
        heading("Run order and isolation"),
        p("Each condition runs twice on each sample. The order reverses on the second run. Within each project each condition occupies each position once. The two projects alternate every four builds."),
        p("Each launch uses fresh project, shell and Codex directories. The write sandbox still permits some reads outside the project. The launcher flags commands that mention hidden files. It can miss indirect reads. The models may reuse cached input tokens."),
        heading("Time and context"),
        p("I set both clients to 500,000 tokens with compaction at 425,000. Qwen4 runs on Splash at xhigh. The hosted Sol client requests high. Hardware, tokenizers and network latency differ."),
        p("The prompt omits the deadline. The launcher stops unfinished runs after "+minutes+" minutes and saves the files. Grading starts after all 32 submissions are saved."),
        heading("Frozen plan for both projects"),code(study.plan),link("./plan.json","Registration and file hashes ↗"),
        link(archive+"/restart","Code, input samples and skill files ↗"),
        link("https://learn.chatgpt.com/docs/build-skills","How Codex loads skills ↗"),
        link("https://doi.org/10.24432/C5BW33","Daqing Chen, UCI Online Retail · CC BY 4.0 ↗"),
        jump("method","Grading rules"),jump("extraction","Teacher evidence"));
    }
  }
  for(const b of document.querySelectorAll("[data-info]")) b.onclick=()=>info(b.dataset.info);
  function describe(run) {
    const teacher=teachers.get(run);
    return teacher?"Sol "+teacher.number+" · Taxi":"Unrecognized trace";
  }
  // Only public record coordinates go into a link. Exclude notes, searches
  // and any query parameters the visitor arrived with.
  function commandURL(run,line){
    const url=new URL("./",location.href);
    url.search=new URLSearchParams({teacher:run,line});
    url.hash="traces";
    return url.href;
  }
  function openLinkedCommand(){
    const url=new URL(location.href), q=url.searchParams;
    if(url.hash==="#notes"){
      dialog.addEventListener("close",()=>{
        url.hash="results";
        history.replaceState(null,"",url);
        document.querySelector("#results").scrollIntoView();
      },{once:true});
      notebook();
      return;
    }
    const line=Number(q.get("line"));
    if(!Number.isSafeInteger(line)||line<=0)return;
    let run;
    if(url.hash==="#traces"){
      if(teachers.has(q.get("teacher")))run=q.get("teacher");
    }
    if(!run)return;
    dialog.addEventListener("close",()=>{
      q.delete("line");
      history.replaceState(null,"",url);
    },{once:true});
    trace(run,line);
  }
  function saveFile(name,text,type) {
    const url=URL.createObjectURL(new Blob([text],{type}));
    const a=node("a");a.href=url;a.download=name;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function download() {
    const data={plan:study.plan,notes:[...notes.values()]};
    saveFile("wrapped-trace-notes-"+minutes+"min.json",JSON.stringify(data,null,2),"application/json");
  }
  async function importNotes(file){
    if(file.size>16*1024*1024)throw Error();
    const data=JSON.parse(await file.text());
    if(data?.plan!==study.plan||!Array.isArray(data.notes)||!data.notes.every(valid))throw Error();
    const incoming=new Map();
    for(const {run,line,note} of data.notes){
      let events=teachers.get(run)?.events;
      const id=eventKey(run,line);
      if(incoming.has(id)||!events?.some(e=>e.line===line))throw Error();
      incoming.set(id,{run,line,note});
    }
    let added=0;
    for(const [id,value] of incoming)if(!notes.has(id)){notes.set(id,value);added++}
    return "Added "+added+" of "+incoming.size+" notes. Existing notes stayed in place."+
      (save()?"":" Browser storage is unavailable. Download your notes before leaving.");
  }
  function notebook(message){
    open("Trace notes · "+minutes+"-minute batch");
    content.append(p("Notes stay in this browser. Download a copy to move them to another browser. Importing adds notes only to commands you haven’t annotated."));
    const input=node("input"),status=p(typeof message==="string"?message:"");
    const token=active;
    input.type="file";input.accept=".json,application/json";input.hidden=true;
    status.setAttribute("role","status");
    input.onchange=async()=>{
      const file=input.files[0];if(!file)return;
      input.value="";status.textContent="Checking command references…";
      try{
        const report=await importNotes(file);
        if(token===active)notebook(report);
      }catch{status.textContent="Couldn’t load that file. Choose a notes JSON file from the "+minutes+"-minute batch."}
    };
    if(notes.size)content.append(button("Download notes JSON",download,"outline"));
    content.append(button("Import notes",()=>input.click(),"outline"),input,status);
    if(!notes.size)content.append(p("Open a trace to attach a note to a command."));
    for(const entry of notes.values()){
      const section=node("section",undefined,"step");
      section.append(button(describe(entry.run)+" · line "+entry.line+" ↗",()=>trace(entry.run,entry.line),"link"),p(entry.note));
      content.append(section);
    }
  }
  for(const b of document.querySelectorAll("[data-notes]"))b.onclick=notebook;
  function trace(run,line,origin) {
    open(describe(run));
    const events=teachers.get(run)?.events;
    if(!events){content.append(p("Unknown Taxi trace."));return}
    if(!events.length){content.replaceChildren(p("This build recorded no completed commands."));return}
    if(line!==undefined&&!events.some(e=>e.line===line)){
      content.replaceChildren(p("This trace has no command on that line."),button("Open the full trace",()=>trace(run),"outline"));
      return;
    }
    const toolbar=node("div",undefined,"trace-tools");
    const selector=node("select");
    selector.setAttribute("aria-label","Choose a completed command");
    const filter=node("div",undefined,"find-command");
    const search=node("input"),exit=node("input"),label=node("label","Nonzero exit");
    search.type="search";search.placeholder="Search commands and output";
    search.setAttribute("aria-label",search.placeholder);
    exit.type="checkbox";label.prepend(exit);filter.append(search,label);
    let matches=[];
    const prev=button("←",()=>paint(+selector.value-1),"outline");
    const next=button("→",()=>paint(+selector.value+1),"outline");
    prev.setAttribute("aria-label","Previous command"); next.setAttribute("aria-label","Next command");
    toolbar.append(prev,selector,next,button("Notes",notebook,"link"));
    const panel=node("div",undefined,"event");
    content.replaceChildren(filter,toolbar,p("Private details are omitted. A command can fail in a passing build."),panel);
    const teacher=teachers.get(run);
    if(teacher?.review){
      content.querySelector("p").textContent="Sol · high · "+teacher.seconds.toFixed(1)+" s · "+teacher.events.length+" commands · "+teacher.tests+" passing dbt tests in the independent build. Private details are omitted.";
      const {line:anchor,recommendation}=teacher.review;
      const review=node("details",undefined,"review");
      review.open=!!origin?.review;
      const tags=study.quail.rows[run];
      const tag=tags[teacher.events.findIndex(e=>e.line===anchor)];
      const source=node("details",undefined,"projection");
      const instruction=study.quail.instructions[Number(teacher.review.audit.maxOutputTokens===16384)];
      source.append(node("summary","Inspect all "+tags.length+" commands as tags"),
        p("The reviewer received this task and these tag records. The row numbers start at zero."),
        code(instruction),code(tags.map(r=>JSON.stringify(r)).join("\n")),
        p("SHA-256 of the tag records"),code(teacher.review.projectionSha256));
      const go=button("Inspect line "+anchor,()=>{
        search.value="";exit.checked=false;filterCommands();
        paint(matches.findIndex(e=>e.line===anchor));
        review.open=false;
        selector.focus({preventScroll:true});
      },"link");
      review.append(node("summary","Quail review · Qwen4 on line "+anchor),
        p("Quail sent Qwen4 the exit codes and tags through AI.MAP on Splash. Qwen4 saw no command text, agent names or grades. It ran at xhigh, separately from skill extraction."),
        node("strong","Input for line "+anchor),
        code(["Exit "+tag.exit,...tag.mentions,...tag.signals].join(" · ")),
        node("strong","Qwen4’s suggestion"),
        node("blockquote",recommendation),node("strong","What the trace shows"),p(checks[teacher.number]),go,source);
      const model=node("a","Run Sol "+teacher.number+"’s classifier in DuckDB ↗","link");
      model.href="./sql/?dataset=taxi&model=stg_trip_classification&build="+run;
      panel.before(review,model);
    }
    if(origin?.back){
      search.value=origin.term||"";
      content.prepend(button(origin.backLabel||"← Search results",origin.back,"link"));
    }
    function paint(index) {
      selector.value=String(index);prev.disabled=index===0;next.disabled=index===matches.length-1;
      const e=matches[index], id=eventKey(run,e.line);
      const note=node("textarea"), feedback=node("small");
      feedback.setAttribute("role","status");note.maxLength=3000;note.rows=2;
      note.value=notes.get(id)?.note||"";
      note.placeholder="Add a note on this command";
      note.setAttribute("aria-label","Note on this command");
      feedback.textContent="Stored in this browser only";
      note.oninput=()=>{
        if(!note.value.trim())notes.delete(id);
        else notes.set(id,{run,line:e.line,note:note.value});
        feedback.textContent=save()?(note.value.trim()?"Saved in this browser":"Note removed"):"Memory only. Download notes JSON to keep them.";
      };
      const box=node("div",undefined,"notepad");box.append(note,feedback);
      const raw=code(e.command);
      const citations=study.proposal.decisions.changes.flatMap(c=>c.evidence).filter(ref=>ref.run===run&&ref.line===e.line);
      const output=e.output?code(e.output):p(e.excerpt?"Output omitted from public excerpt.":"No output recorded.");
      const highlight=search.value.trim();
      const quotes=e.line===line&&origin?.references?origin.references:citations;
      if(quotes.length&&!highlight){
        // Multiple reviewed excerpts may refer to one event. Leave the text intact.
        for(const [field,block,value] of [["action",raw,e.command],["output",output,e.output]]){
          const hits=quotes.filter(q=>q.field===field).map(({quote})=>({quote,at:value.indexOf(quote)})).sort((a,b)=>a.at-b.at);
          if(!hits.length)continue;
          let last=0;
          block.firstChild.replaceChildren();
          for(const {quote,at} of hits){
            if(at<last)continue;
            block.firstChild.append(value.slice(last,at),node("mark",quote));
            last=at+quote.length;
          }
          block.firstChild.append(value.slice(last));
        }
      }else if(highlight) {
        const pos=e.command.toLowerCase().indexOf(highlight.toLowerCase());
        if(pos>=0) raw.firstChild.replaceChildren(e.command.slice(0,pos),node("mark",e.command.slice(pos,pos+highlight.length)),e.command.slice(pos+highlight.length));
      }
      const title=node("div",undefined,"command-title");
      const copy=button("Copy link",async()=>{
        const url=commandURL(run,e.line);
        try{
          await navigator.clipboard.writeText(url);
          copy.textContent="Link copied";
        }catch{
          const field=node("input");
          field.readOnly=true;field.value=url;field.setAttribute("aria-label","Link to this command");
          copy.replaceWith(field);field.focus();field.select();
        }
      },"link");
      copy.title="Copy a link to this command without your notes";
      copy.setAttribute("aria-live","polite");
      title.append(heading("Command"),copy);
      panel.replaceChildren(box,title,raw,heading("Recorded output"),output);
      dialog.scrollTop=0;
      for(const block of [raw,output]){
        const match=block.querySelector("mark");
        if(match)block.scrollTop=match.getBoundingClientRect().top-block.getBoundingClientRect().top-block.clientHeight/2;
      }
    }
    selector.onchange=()=>paint(+selector.value);
    function filterCommands(){
      const previous=matches[+selector.value]?.line??line;
      const needle=search.value.toLowerCase().trim();
      matches=events.filter(e=>(!exit.checked||(e.exit!=null&&e.exit!==0))&&
        (!needle||[e.command,e.output].some(s=>s.toLowerCase().includes(needle))));
      selector.replaceChildren(...matches.map((e,i)=>{
        const option=node("option",(i+1)+" of "+matches.length+" · line "+e.line+" · exit "+(e.exit??"unknown"));
        option.value=String(i);
        return option;
      }));
      selector.disabled=!matches.length;
      if(!matches.length){
        next.disabled=prev.disabled=true;
        panel.replaceChildren(p("No matching commands. Clear the search or change the exit filter."));
        return;
      }
      paint(Math.max(0,matches.findIndex(e=>e.line===previous)));
    }
    search.oninput=exit.onchange=filterCommands;
    filterCommands();
  }
  return {info,trace,openLinkedCommand};
}
