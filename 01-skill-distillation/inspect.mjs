// Command records are always text, including any shell, SQL or markup in them.
import {checksFor, samples} from "./sql/analyst.mjs";
export const archive = "https://github.com/xdanny/dans-ai-2026-wrapped/tree/7618d5be274d02a123a5ca53091857f72c8ef0c9/retail";
const labels = {
  rebuild:"The exports directory on a clean build", council:"Adversarial council decisions", compare:"Base skill and six additions",
  augmented:"Augmented skill · dbt-duckdb", base:"Base skill · dbt-duckdb", method:"Retail grading rules",
  extraction:"Taxi skills and command traces", brief:"Single-file assignment", incremental:"Incremental assignment", protocol:"Study design",
  delivery:"Runtime skill verification", replay:"August Taxi replay"
};
const arms = {alone:"Qwen4 alone",base:"Qwen4 with base skill",augmented:"Qwen4 with augmented skill",sol:"Headless Sol"};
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
export function makeInspector(study,{node,button,get,follow}){
  const minutes=study.budgetSeconds/60;
  const dialog=document.querySelector("#drawer"),title=document.querySelector("#drawer-title"),content=document.querySelector("#content");
  const key="dan-2026/notes/"+study.plan+"/v1";
  const teachers=new Map(study.teachers.map((r,i)=>[r.run,{...r,number:String(i+1).padStart(2,"0")}]));
  const notes=new Map();
  let active=0, traces;
  const decisions=new Map();
  function records(){
    return traces??=Promise.all([get("traces"),get("incremental-traces")]).then(([first,second])=>{
      if(Object.keys(first).length!==16 || Object.keys(second).length!==16)throw Error("Incomplete comparison");
      for(const {id,commands,task} of decisions.values()){
        const data=task==="single"?first:second;
        if(!Object.hasOwn(data,id)||!Array.isArray(data[id])||data[id].length!==commands)throw Error("Missing command records");
      }
      return {...first,...second};
    }).catch(err=>{traces=undefined;throw err});
  }
  const valid = v => typeof v?.run==="string" && Number.isInteger(v?.line) && v.line>0 &&
    typeof v.note==="string" && v.note.trim().length>0 && v.note.length<=3000;
  const eventKey = (run,line) => run+"@"+line;
  // A launch ID can recur after a complete restart. Keep notes tied to the
  // command stream, including when a reader imports them on another device.
  const belongs = entry => teachers.has(entry.run)
    ? teachers.get(entry.run).events.some(e=>e.line===entry.line)
    : decisions.has(entry.run)&&entry.eventsSha256===decisions.get(entry.run).eventsSha256;
  function noteEntry(run,line,note){
    const entry={run,line,note};
    if(decisions.has(run))entry.eventsSha256=decisions.get(run).eventsSha256;
    return entry;
  }
  function restore(){
    try{
      const data=JSON.parse(localStorage.getItem(key)||"[]");
      if(!Array.isArray(data)||!data.every(valid))return;
      notes.clear();
      for(const entry of data)if(belongs(entry))notes.set(eventKey(entry.run,entry.line),noteEntry(entry.run,entry.line,entry.note));
    }catch{ /* Local storage may be disabled. Keep in-memory notes available. */ }
  }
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
    if(view==="rebuild"){
      const checks=study.markerCheck;
      if(!checks)return content.append(p("The directory check is unavailable."));
      content.append(p("The brief required a clean dbt build without existing exports. The grader removed the entire exports folder. Three projects used dbt hooks to write Parquet files into that folder and supplied a .gitkeep placeholder so Git would preserve it."),
        code('IO Error: Cannot open file "exports/ledger.parquet": No such file or directory'),
        heading("Separate check after grading"),
        p("I rebuilt all 16 invoice projects from fresh copies. This time I kept exports/.gitkeep if the agent supplied it. I removed every generated file as before. No model ran again."));
      const table=node("table",undefined,"rebuild-table");
      table.setAttribute("aria-label","Invoice projects passing under each directory policy");
      const headers=table.createTHead().insertRow();
      for(const text of ["Condition","Original","Keep .gitkeep"]){
        const h=node("th",text);h.scope="col";headers.append(h);
      }
      const body=table.createTBody();
      for(const [key,name] of Object.entries(arms)){
        const rows=checks.filter(c=>decisions.get(c.id).arm===key);
        const row=body.insertRow(),h=node("th",name);
        h.scope="row";row.append(h);
        for(const field of ["official","withMarker"])
          row.insertCell().textContent=rows.filter(c=>c[field]).length+" / "+rows.length;
      }
      content.append(table,p("Only three outcomes changed. I also rebuilt each affected project twice more. With the directory missing, each failed. With an empty directory and no placeholder, all three passed their tests, database, query and export checks."),
        heading("The three affected projects"));
      for(const item of checks.filter(row=>row.marker)){
        const run=decisions.get(item.id),line={19:184,25:124,26:127}[run.sequence];
        const control=button("",()=>trace(item.id,line,{back:()=>info("rebuild"),backLabel:"← Directory check"}),"match");
        control.append(node("strong","Build "+run.sequence+" · "+arms[run.arm]),
          node("span","Sample "+run.panel.at(-1).toUpperCase()+" · "+item.tests+" dbt tests · Inspect command "+line+" ↗"));
        content.append(control);
      }
      content.append(p("The main chart and cost estimates use the original grades. A future brief should say exactly which files and directories survive a clean build."),
        link("./rebuild.json","Directory check records ↗"),
        link(archive.replace("/tree/","/blob/")+"/grade.py#L257-L289","Original grader ↗"),jump("brief","Single-file brief"));
    }else if(view==="base"||view==="augmented"){
      const base=view==="base";
      const file=study.skills[view];
      const body=base?study.proposal.base:study.augmented;
      content.append(
        p(base?"One agent adapted the two original Taxi skills for use on other dbt projects. The agent saw the instructions alone. This file served as the control.":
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
    } else if(view==="delivery"){
      const runs=[...decisions.values()];
      content.append(p("The "+minutes+"-minute batch contains "+runs.length+" independent launches. I checked the first request of each local run against its assigned condition."));
      const local=runs.flatMap(r=>r.localRequests||[]);
      const peak=local.reduce((a,b)=>a.output>b.output?a:b);
      const example=runs.find(r=>r.localRequests?.includes(peak));
      content.append(p("In both skill conditions, the launcher added the same invocation and a blank line before the assignment."),
        code(study.prefix),jump("brief","Single-file prompt"),jump("incremental","Incremental prompt"),
        p("Codex read the project skill and included it as a separate user message. A local relay checked the name, path and complete file contents before forwarding the request to Splash."));
      for(const arm of ["base","augmented"]){
        const group=runs.filter(r=>r.arm===arm);
        const hash=study.skills[arm].sha256;
        const matched=group.filter(r=>r.activation?.sha256===hash&&r.activation.httpStatus===200).length;
        content.append(heading(arms[arm]),p(matched+" of "+group.length+" first requests matched the "+study.skills[arm].tokens+"-token file. Both skills have the same name and description."),code(hash),
          jump(arm,"Inspect SKILL.md"));
      }
      content.append(heading("No added skill"),p("In all eight runs without a project skill, Qwen4’s first request contained no skill message. All eight Sol workspaces had no project skill. I checked the launch settings for Sol. Its request bodies went directly to the hosted service."),
        heading("Reasoning effort and context"),
        p("I checked every local request before forwarding it. Splash logged xhigh with thinking enabled on all "+local.length+" Qwen4 requests. Each hosted Sol launch specified high."),
        p("I configured both models for a 500,000-token window and automatic compaction at 425,000 tokens. The largest prompt Splash logged was "+Math.max(...local.map(r=>r.input)).toLocaleString("en-GB")+" tokens. The hosted service did not expose per-request lengths."),
        p("The longest single response generated "+peak.output.toLocaleString("en-GB")+" tokens"+(peak.cancelled?" before the request was cancelled.":".")+" The log counts generated tokens even when the agent never finishes a command."),
        button("Inspect that build",()=>grade(example.id),"outline"),
        p("The byte check confirms that Qwen4 received the skill. The command traces show which steps it tried."),
        jump("protocol","Study design and limits"));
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
        p("I graded the files on disk when each agent stopped or reached the "+minutes+"-minute limit. Each run ended before grading. Agents received no grading feedback."),
        heading("1. Input integrity"),p("All supplied files must match their original SHA-256 hashes, including the brief, input data and tool wrappers."),
        heading("2. Tables, exports and query results"),p("I calculated the expected results separately in Python. The grader checks every row in the four DuckDB tables and four Parquet exports. It runs the three queries itself and checks the answers in order. Duplicates, column names and data types count. The single-file project allows any integer width. The incremental project requires integers of 64 bits or less so they survive a Parquet export."),
        p("For invoices I checked quiet-day balances, sales and refunds by market and the top three product ranks, including ties. For updates I checked market totals, rejected events by reason and quiet-day balances in each market. Money had to match to the penny."),
        p("On the initial data, 28 of 32 builds returned all three expected answers. Five of those still failed the assignment. Two lacked Parquet exports and three failed the clean rebuild."),
        link("./sql/?dataset=retail&example=check-1","Sample A · Check the £22,309.11 balance on 3 December ↗"),
        heading("3. Clean offline dbt rebuild"),p("I copied the dbt project and original inputs into a clean directory. I left out the database, caches and the entire exports directory, including any .gitkeep file. The project had 60 seconds to rebuild offline and reproduce every table and query result."),code("dbt build --profiles-dir ."),
        p("A passing build needs exit code 0, at least one model, at least two passing dbt tests and no failures. The count alone tells us little about what the tests cover."),
        heading("4. Incremental builds only"),p("After the clean build I kept the database, replaced the input with an update, repeated that update and applied corrections. Each of the four builds had its own 60-second grading limit. All four tables and three answers had to match at each step. The repeat also had to leave the data unchanged. The initial submission required four exports."),
        heading("Checking the graders"),p("For each assignment I compared the reference dbt project with the Python calculation before starting the agents. For the incremental task, I also checked that the grader rejected stale data, a missing export and an incorrect balance on a day without orders."),
        link(archive.replace("/tree/","/blob/")+"/restart/preflight.json","Reference checks for all four samples ↗"),
        jump("brief","Single-file brief"),jump("incremental","Incremental brief"),jump("protocol","Protocol and code"));
    } else if(view==="protocol"){
      const interruptions=[...study.interruptions,...follow.interruptions];
      content.append(heading("Two versions of one skill"),
        p("I compared Qwen4 with a 344-token base skill against the same model with six extra checks. Those checks add 249 tokens. The test measures the whole revision. It cannot separate the effects of wording, reviewer input or length."),
        p("Qwen4 alone and headless GPT-6.2 Sol provided two further comparisons. Both received the same assignment without the skill invocation."),
        heading("Which traces informed the skill"),
        p("The six additions came from Sol’s Taxi commands and review. We had no paired Qwen4 attempts in the extraction step. For example, the base already called for checking that exports could be read. The revision asked Qwen4 to compare every value and duplicate count as well."),
        heading("Runtime loading"),
        p("The two skill conditions used the same first line, followed by a blank line. The first request had to contain a skill message matching the assigned file byte for byte."),
        code(study.prefix.trimEnd()),heading("Skill file in the project"),code(study.mount),jump("delivery","Verify skill loading"),
        heading("Four disjoint samples"),
        p("I reserved all 25,525 lines from 1–9 December 2011. I hashed the original invoice IDs to put each of 1,015 invoices into exactly one sample. Earlier development used records through November. It informed the assignments and review process."),
        p("I removed customer IDs, descriptions and clock times, replaced invoice and product codes with aliases and grouped countries into UK and Overseas. Prices are in whole pence."),
        p("A and B contain raw invoice lines. C and D use real sales with simulated deliveries, refunds and corrections. The tasks have different inputs and grading rules. Compare the four conditions within each task."),
        heading("Run order and isolation"),
        p("I stopped an earlier run after four submissions and part of a fifth. I set that entire run aside before grading. I started all 32 builds again in fresh workspaces with the same samples, skills, time limit and run order."),
        p("Each condition ran twice on each sample. I reversed the order on the second run. Within each project each condition ran once in each position. The two projects alternated every four builds."),
        p("Each launch used fresh project, shell and Codex directories. The write sandbox still permits some reads outside the project. I checked the command records for references to hidden study files. This check can miss indirect reads. The models could reuse cached input tokens."),
        heading("Time and context"),
        p("I set both clients to 500,000 tokens with compaction at 425,000. Qwen4 ran on Splash at xhigh. The hosted Sol client requested high. Hardware, tokenizers and network latency differ."),
        p("The prompt omitted the deadline. After "+minutes+" minutes I stopped each unfinished run and kept its files. Grading began after all 32 submissions were sealed."),
        p(interruptions.length===1?"One launch ended before any model action or token use. I kept its record and resumed that slot.":
          interruptions.length?interruptions.length+" launches ended before any model action or token use. I preserved their records and resumed those slots.":"Each of the 32 reported attempts ran once."),
        heading("Frozen plan for both projects"),code(study.plan),link("./plan.json","Registration and file hashes ↗"),
        link(archive+"/restart","Code, input samples and skill files ↗"),
        link("https://learn.chatgpt.com/docs/build-skills","How Codex loads skills ↗"),
        link("https://doi.org/10.24432/C5BW33","Daqing Chen, UCI Online Retail · CC BY 4.0 ↗"),
        jump("method","Grading rules"),jump("extraction","Teacher evidence"));
    }
  }
  for(const b of document.querySelectorAll("[data-info]")) b.onclick=()=>info(b.dataset.info);
  function describe(run) {
    if(teachers.has(run))return "Sol "+teachers.get(run).number+" · Taxi";
    const r=decisions.get(run);
    if(!r)return "Unrecognized trace";
    return arms[r.arm]+" · Sample "+r.panel.at(-1).toUpperCase()+" · Run "+r.rep+" · "+minutes+" min limit";
  }
  // Only public record coordinates go into a link. Exclude notes, searches
  // and any query parameters the visitor arrived with.
  function commandURL(run,line){
    const url=new URL("./",location.href);
    if(teachers.has(run)){
      url.search=new URLSearchParams({teacher:run,line});
      url.hash="traces";
    }else{
      const r=decisions.get(run);
      const other=r.arm==="augmented"?document.querySelector("#opponent").value:r.arm;
      url.search=new URLSearchParams({pair:[r.rep,r.panel,other].join("-"),side:r.arm,line});
      url.hash="pairs";
    }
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
    }else if(url.hash==="#pairs"){
      const r=decisions.get(q.get("pair")), side=q.get("side");
      if(r&&r.arm!=="augmented"&&(side==="augmented"||side===r.arm))run=[r.rep,r.panel,side].join("-");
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
    for(const entry of data.notes){
      if(!belongs(entry))throw Error();
      const {run,line,note}=entry;
      let events=teachers.get(run)?.events;
      if(!events&&decisions.has(run))events=(await records())[run];
      const id=eventKey(run,line);
      if(incoming.has(id)||!events?.some(e=>e.line===line))throw Error();
      incoming.set(id,noteEntry(run,line,note));
    }
    let added=0;
    for(const [id,value] of incoming)if(!notes.has(id)){notes.set(id,value);added++}
    return "Added "+added+" of "+incoming.size+" notes. Existing notes stayed in place."+
      (save()?"":" Browser storage is unavailable. Download your notes before leaving.");
  }
  function notebook(message){
    open("Trace notes");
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
      }catch{status.textContent="Couldn’t match the notes to these traces. Choose a notes file exported from this study."}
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
  function requestHistory(requests){
    const section=node("details",undefined,"request-history");
    const slider=node("input"),title=node("strong"),figure=node("div",undefined,"request-plot");
    const input=node("span"),output=node("span");
    const peak=Math.max(1,...requests.map(r=>r.input+(r.output??0)));
    const longest=Math.max(...requests.map(r=>r.output??0));
    const number=n=>n.toLocaleString("en-GB");
    slider.type="range";slider.min=1;slider.max=requests.length;
    slider.value=1+requests.findIndex(r=>(r.output??0)===longest);
    slider.setAttribute("aria-label","Model request number");
    figure.setAttribute("aria-hidden","true");
    for (const r of requests) {
      const column=node("i"),prompt=node("i"),response=node("i");
      prompt.style.height=r.input*100/peak+"%";
      response.style.height=(r.output??0)*100/peak+"%";
      column.append(prompt,response);figure.append(column);
    }
    function select(){
      const n=Number(slider.value),r=requests[n-1];
      const duration=r.seconds==null?"duration unavailable":r.seconds===0?"under 1 s":"about "+r.seconds+" s";
      title.textContent="Request "+n+" of "+requests.length+" · "+duration+(r.cancelled?" · Cancelled":"");
      input.textContent=number(r.input)+" input tokens · "+number(r.cached)+" cached";
      output.textContent=r.output==null?"Output count unavailable":number(r.output)+" output tokens";
      slider.setAttribute("aria-valuetext",[title.textContent,input.textContent,output.textContent].join(", "));
      [...figure.children].forEach((col,i)=>col.classList.toggle("selected",i===n-1));
    }
    slider.oninput=select;
    select();
    const values=node("div",undefined,"request-values");values.append(input,output);
    section.append(node("summary",requests.length+" requests to Splash"),title,figure,slider,values,
      p("Move the slider to inspect each model request in order. Input includes previous messages and tool output. Splash logs times to the second and counts output even when a request is cancelled."));
    return section;
  }
  function timeouts(runs){
    open("Builds that reached 15 minutes");
    const passed=runs.filter(r=>r.pass).length;
    content.append(p("The grader used the files on disk when Codex stopped. "+passed+" of "+runs.length+" passed. Each bar shows how much of a build went to its longest request. Splash logged times in whole seconds and counted output up to cancellation."));
    for(const r of runs){
      const section=node("section",undefined,"step");
      section.append(heading("Build "+r.sequence+" · "+arms[r.arm]),
        p("Sample "+r.panel.at(-1).toUpperCase()+" · Run "+r.rep+" · "+(r.pass?"Passed":"Failed")+" · "+r.commands+" completed "+(r.commands===1?"command":"commands")));
      if(r.localRequests){
        const calls=r.localRequests,n=calls.length,last=calls.at(-1);
        const longest=calls.reduce((a,b)=>a.seconds>=b.seconds?a:b);
        const label="Longest request · "+longest.seconds.toLocaleString("en-GB")+" of "+study.budgetSeconds+" seconds";
        const track=node("div",undefined,"time-share"),fill=node("i");
        track.setAttribute("aria-hidden","true");
        fill.style.width=Math.min(100,longest.seconds/study.budgetSeconds*100)+"%";
        track.append(fill);
        section.append(node("strong",label),track,
          p("Request "+(calls.indexOf(longest)+1)+" of "+n+" generated "+longest.output.toLocaleString("en-GB")+" output tokens."+
            (last.cancelled?(longest===last?" Splash cancelled it at the cutoff.":
              " Splash cancelled the final request after "+last.seconds+" seconds and "+last.output.toLocaleString("en-GB")+" output tokens."):"")));
      }else section.append(p("Sol ran on a hosted service. Individual request times are unavailable."));
      section.append(button("Review checks and usage",()=>grade(r.id,()=>timeouts(runs)),"link"),
        button("Inspect commands",()=>trace(r.id,undefined,{back:()=>timeouts(runs),backLabel:"← Timed-out builds"}),"link"));
      content.append(section);
    }
  }
  function grade(run,back){
    const r=decisions.get(run),v=r.verdict;
    open(describe(run));
    if(back)content.append(button("← Timed-out builds",back,"link"));
    const status=ok=>ok?"Passed":"Failed";
    content.append(heading(status(v.pass)+" · "+r.elapsed.toFixed(1)+" seconds"),
      p(r.exit===124?"The agent reached the 15-minute limit. I graded the files it had left on disk.":
        "The agent finished with exit code "+r.exit+". I graded its submitted files."),
      button("Inspect commands",()=>trace(run),"outline"),jump("method","Grading rules"));
    if(study.markerCheck?.find(s=>s.id===run)?.marker)
      content.append(p("The tables and submitted files matched. The clean copy lacked the folder that the dbt export hooks required."),jump("rebuild","Directory check"));
    {
      const u=r.usage??{},list=node("ul",undefined,"check-list");
      for(const [label,value] of [["Input including cached tokens",u.input],["Cached input",u.cached],["Uncached input",r.usage?u.input-u.cached:null],["Output including reasoning",u.output],["Reported reasoning",u.reasoning],["Completed commands",r.commands]]){
        const row=node("li");
        row.append(node("span",label),node("b",value==null?"Unavailable":value.toLocaleString("en-GB")));
        list.append(row);
      }
      content.append(heading("Usage for the full run"),list,p(!r.usage?"Codex did not return token counts for this attempt. Its time, command count and grade still count.":
        u.source==="codex+splash"?
        "Codex and Splash reported the same input, cached input and output totals.":
        u.source==="splash"?"Splash counted all requests, including any it cancelled. Codex did not report a final reasoning count.":
        "Codex reported the totals for this hosted run."));
    }
    if(r.localRequests)content.append(p("Splash confirmed "+r.effort+" reasoning on all "+r.localRequests.length+" requests in the full run."),requestHistory(r.localRequests));
    else content.append(p("Codex launched headless Sol with "+r.effort+" reasoning effort."));
    content.append(heading("Runtime skill check"));
    if(r.activation){
      const a=r.activation;
      content.append(p("Codex invoked $"+a.name+" and sent "+a.tokens+" tokens in a separate skill message. The first request to Splash returned HTTP "+a.httpStatus+"."),
        p("The loaded bytes matched the project file. SHA-256 for both copies"),
        code(a.sha256),jump(r.arm,"Read the loaded SKILL.md"));
    }else{
      content.append(p(r.arm==="sol"?"The Sol workspace had no project skill. The hosted request went directly to the provider, so I could only verify the local setup.":"The first request to Splash contained the assignment and no skill message."));
    }
    if(v.error==="link"){content.append(p("The project contained a symbolic link. The grader stopped before running the build."));return}
    function inspect(label,result,step=""){
      const card=node("section",undefined,"step");
      card.append(heading(label+" · "+status(result.pass)));
      const database=result.database||result;
      if(result.exit!==undefined)card.append(p(result.exit===124?"The 60-second rebuild timed out.":"dbt finished with exit code "+result.exit+"."));
      if(result.build){
        const b=result.build;
        card.append(p(b.error?"No readable dbt test report.":b.models+" models and "+b.tests+" tests recorded. "+(b.allPassed?"All reported steps passed.":"At least one step failed.")));
      }
      if(database.error)card.append(p("Check stopped · "+database.error.replaceAll("_"," ")));
      const items=node("ul",undefined,"check-list");
      for(const [key,d] of Object.entries(database.tables||{})){
        const row=node("li");
        const error={types:"type of "+d.column,columns:"column names or order",rows:"row count",values:"row values"}[d.error]||d.error?.replaceAll("_"," ");
        const detail=d.pass?(d.rowsRead==null?"Matched":d.rowsRead.toLocaleString("en-GB")+" rows matched"):
          (error||"mismatch")+(d.firstMismatch==null?"":" · first difference at row "+(d.firstMismatch+1).toLocaleString("en-GB"));
        row.append(node("code",key),node("span",detail,d.pass?"positive":"negative"));
        items.append(row);
      }
      if(database.answers){
        const checks=checksFor(r.task,step);
        database.answers.forEach((d,i)=>{
          const row=node("li"),check=checks[i];
          const target="./sql/?"+new URLSearchParams({dataset:samples[r.panel],example:check.id});
          const label=step==="probe"?node("span",check.name):link(target,check.name+" ↗");
          const detail=d.pass?(d.rowsRead===1?"1 row matched":d.rowsRead+" rows matched"):d.error?"Couldn’t run":"Different result";
          row.append(label,node("span",detail,d.pass?"positive":"negative"));
          items.append(row);
        });
      }
      if(items.childElementCount)card.append(items);
      content.append(card);
    }
    content.append(p(v.intact?"All supplied files kept their original hashes.":"One or more supplied files changed."));
    content.append(p("The query links open the expected rows from the reference project in DuckDB. Each result here describes this agent’s build."));
    inspect("DuckDB tables and queries",v.submitted,v.stages?"initial":"");
    inspect("Parquet exports",v.exports);
    if(v.stages){
      for(const [key,name] of Object.entries({initial:"Clean initial build",update:"Update",repeat:"Repeated update",correction:"Corrections"})){
        if(v.stages[key])inspect(name,v.stages[key],key);
        else content.append(heading(name+" · Not run"));
      }
    }else inspect("Clean dbt rebuild",v.clean);
    if(v.portability){
      inspect("Second file",v.portability,"probe");
      content.append(p("The extra 18-line file checks whether the project also works on new inputs. It has no effect on the original grade."));
    }
    content.append(jump(v.stages?"incremental":"brief","Read the assignment and queries"));
  }
  async function searchBuilds(term,group="",limit=12,scroll=0){
    open("Search retail commands");
    const token=active;
    content.append(p("Loading commands from both studies…"));
    let data;
    try { data=await records() }
    catch {
      if(token===active)content.replaceChildren(p("The commands didn’t load."),button("Retry",()=>searchBuilds(term,group),"outline"));
      return;
    }
    if(token!==active)return;
    const filters=node("div",undefined,"find-command");
    const field=node("input"),select=node("select");
    field.type="search";
    field.setAttribute("aria-label","Text in a retail command");
    field.placeholder="Search command text";
    field.value=term;
    select.setAttribute("aria-label","Retail comparison group");
    for (const [value,name] of Object.entries({"":"All four groups",...arms})){
      const option=node("option",name);
      option.value=value;select.append(option);
    }
    select.value=group;
    const status=p(""),list=node("div",undefined,"matches");
    status.setAttribute("role","status");
    const more=button("Show 12 more builds",()=>{limit+=12;draw()},"outline");
    filters.append(field,select);
    content.replaceChildren(filters,p("This search includes failed commands and quoted code. It omits private text and searches only the commands, so it can miss equivalent SQL."),status,list,more);
    function draw(){
      const needle=field.value.trim().toLowerCase();
      const runs=[...decisions.values()].filter(r=>!select.value||r.arm===select.value);
      list.replaceChildren();more.hidden=true;
      if(!needle){status.textContent="Enter text to search the selected builds.";return}
      let n=0;
      for(const r of runs){
        const event=data[r.id].find(e=>e.command.toLowerCase().includes(needle)&&!e.command.startsWith("[Command withheld"));
        if(!event)continue;
        n++;
        if(n>limit)continue;
        const text=event.command;
        const pos=text.toLowerCase().indexOf(needle),end=pos+needle.length;
        const hit=button("",()=>{
          const top=dialog.scrollTop;
          trace(r.id,event.line,{term:field.value,back:()=>searchBuilds(field.value,select.value,limit,top)});
        },"match");
        const sample=node("code");
        sample.append((pos>58?"…":"")+text.slice(Math.max(0,pos-58),pos),node("mark",text.slice(pos,end)),text.slice(end,end+64)+(end+64<text.length?"…":""));
        hit.append(node("strong",describe(r.id)+" ↗"),sample,
          node("small","Line "+event.line+" · Exit "+(event.exit??"unknown")+" · Build "+(r.pass?"passed":"failed")));
        list.append(hit);
      }
      more.hidden=n<=limit;
      status.textContent=n+" of "+runs.length+" builds contain this text."+(n?" Showing the first match in each build.":"");
    }
    field.oninput=select.onchange=()=>{limit=12;draw()};
    draw();dialog.scrollTop=scroll;
  }
  async function trace(run,line,origin) {
    open(describe(run));
    const token=active;
    let events=teachers.get(run)?.events;
    if(!events){
      content.append(p("Loading recorded commands…"));
      try{
        events=(await records())[run];
      }catch{
        traces=undefined;
        if(token===active) content.replaceChildren(p("Could not load recorded commands."),button("Retry",()=>trace(run,line,origin),"outline"));
        return;
      }
    }
    if(token!==active)return;
    if(!events.length){
      content.replaceChildren(p("This build recorded no completed commands."));
      if(origin?.back)content.prepend(button(origin.backLabel||"← Search results",origin.back,"link"));
      if(decisions.has(run))content.append(button("Review all checks",()=>grade(run),"outline"));
      return;
    }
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
    if(decisions.has(run))content.append(button("Review all checks",()=>grade(run),"outline"));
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
        else notes.set(id,noteEntry(run,e.line,note.value));
        feedback.textContent=save()?(note.value.trim()?"Saved in this browser":"Note removed"):"Memory only. Download notes JSON to keep them.";
      };
      const box=node("div",undefined,"notepad");box.append(note,feedback);
      const raw=code(e.command);
      const citations=study.proposal.decisions.changes.filter(c=>c.decision==="qualify").flatMap(c=>c.evidence).filter(ref=>ref.run===run&&ref.line===e.line);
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
        for(const [block,value] of [[raw,e.command],[output,e.output]]){
          const pos=value.toLowerCase().indexOf(highlight.toLowerCase());
          if(pos>=0)block.firstChild.replaceChildren(value.slice(0,pos),node("mark",value.slice(pos,pos+highlight.length)),value.slice(pos+highlight.length));
        }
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
  return {info,trace,grade,timeouts,searchBuilds,openLinkedCommand,register:runs=>{runs.forEach(r=>decisions.set(r.id,r));restore()}};
}
