import {$,$$,el,link,table,names,short,title,duration,fmt,pressed,runFolder,bundle,skillLabels,traceLink} from "./common.mjs";
import {records,filtered,outcome,detail,describe,eventHash,checkedImport} from "./records.mjs";

let data,store,identity,sequence=0,mode="teacher",pair,selected,detailData,attemptIndex=0,view="commands",index=0,lesson=0,expanded=false,editing=null,activeFilter=false;
const mobile=matchMedia("(max-width:660px)");
const words=new Map([["parse","extract_statements"],["receipt","workspace-receipt.json"],["ids","EXCEPT"]]);
let focus=null;
function adapt(){
    const toggle=$("#toggle-filters");
    toggle.hidden=isTeacher()||!mobile.matches;
    $("#filters").hidden=isTeacher()||(!toggle.hidden&&toggle.getAttribute("aria-expanded")!=="true");
}
function match(){
    if(!focus||attemptIndex!==0)return false;
    return focus.file?view==="files"&&focus.file===$("#file").value:view==="commands"&&focus.line===current()?.line;
}
function matchLabel(){
    const node=$("#match-link");node.hidden=!match();
    if(!node.hidden)node.replaceChildren(document.createTextNode("One first submission that matched our text search. "),
        link("See all three groups ↗","./?example="+focus.key+"#uptake"));
}
const runSelect=$("#run"),against=$("#against"),filter=$("#filter"),attemptSelect=$("#attempt");
const num=x=>String(x).padStart(2,"0");
const labelOf=run=>"Sol "+num(data.teachers.runs.indexOf(run)+1);
const record=()=>mode==="teacher"?selected:pair[selected];
const attempt=()=>detailData.attempts[attemptIndex];
const current=()=>attempt().events[index];
const isTeacher=()=>mode==="teacher";
const key=()=>detailData?.id;
const savedHere=()=>store.getForEvent(key(),index).filter(n=>n.eventKind==="attempt-"+(attemptIndex+1)&&n.eventHash===eventHash(detailData,attemptIndex+1));
const isReviewed=(i=index)=>detailData.review?.attempt===attemptIndex+1&&detailData.review?.command===i;
function showError(err){
    $("#loading").hidden=false;
    $("#workspace").hidden=true;
    $("#loading").textContent="The evidence could not be matched to this selection. Return to the study and reopen the saved data.";
    console.error(err);
}
function runChoices(preferred,reset=false){
    runSelect.replaceChildren();
    if(isTeacher()){
        for(const run of data.teachers.runs)runSelect.add(new Option(labelOf(run)+" · "+run.commandCount+" commands · "+duration(run.elapsedSeconds),run.id));
        selected=data.teachers.runs.find(t=>t.id===preferred)||data.teachers.runs[0];
        runSelect.value=selected.id;
        $("#description").textContent="All ten projects passed. Explore what happened before submission, including the commands that returned errors.";
        return;
    }
    if(reset)filter.value="all";
    for(const o of filter.options){
        const base=o.dataset.original??=o.textContent;
        const n=filtered(data.sets,against.value,o.value).length;
        o.disabled=!n;o.textContent=base+" · "+n;
    }
    if(filter.selectedOptions[0].disabled)filter.value="all";
    const choices=filtered(data.sets,against.value,filter.value);
    for(const set of choices)runSelect.add(new Option(set.label,set.key));
    pair=choices.find(p=>p.key===preferred)||choices.find(p=>["loss","gain"].includes(outcome(p,against.value)))||choices[0];
    runSelect.value=pair.key;
    if(selected!==against.value)selected="trace";
}
function summary(){
    const box=$("#summary");box.replaceChildren();
    if(isTeacher())return;
    for(const group of [against.value,"trace"]){
        const r=pair[group],first=r.attempts[0],button=el("button"),line=el("span",null,"row");
        button.type="button";button.setAttribute("aria-pressed",String(group===selected));
        line.append(el("strong",names[group]),el("b",first.accepted?"Passed on first try":"First attempt failed",first.accepted?"":"warn"));
        const stats=[duration(first.elapsed_seconds),first.commands+" commands"];
        if(first.timeout)stats.push("Time limit");
        if(r.attempts.length>1)stats.push(r.accepted?"Repair passed":"Repair rejected");
        button.append(line,el("p",stats.join("  ·  ")));
        button.onclick=()=>{
            if(selected===group)return;
            selected=group;openRun().catch(showError);
        };
        box.append(button);
    }
}
async function openRun(params=null){
    const requested=++sequence;
    const r=record(),id=r.run_id||r.id;
    const result=await detail(data,id);
    if(requested!==sequence)return;
    detailData=result;
    lesson=Number(params?.get("lesson"))||0;
    attemptIndex=params?.get("attempt")==="2"&&result.attempts.length===2?1:0;
    const exact=Number(params?.get("line"));
    index=attempt().events.findIndex(e=>e.line===exact);
    if(index<0)index=Math.max(0,attempt().events.findIndex(e=>e.exit!==0));
    if(params?.get("view")&&["checks","files","commands"].includes(params.get("view")))view=params.get("view");
    const k=params?.get("marker"),file=params?.get("file");
    focus=!isTeacher()&&words.has(k)?{key:k,file,line:exact}:null;
    attemptSelect.replaceChildren();
    result.attempts.forEach((a,i)=>attemptSelect.add(new Option(i?"Repair":"First submission",String(i))));
    attemptSelect.hidden=result.attempts.length===1;
    $("#loading").hidden=true;$("#workspace").hidden=false;
    $("#open-review").hidden=result.review?.command==null;
    $("#context").textContent=isTeacher()?"These are completed shell commands from Sol, in completion order. Private session messages are omitted. Quail saw command categories, exit codes and error signals after grading. Its suggestions never counted toward a pass.":"Each project starts with identical input files for this pair. We show completed commands, selected output and the original checker’s verdict. Paths are shortened. Each Quail suggestion is a separate, fallible review after grading.";
    summary();renderAttempt(file);
}
function renderAttempt(requestedFile){
    const a=attempt(),file=$("#file");
    attemptSelect.value=String(attemptIndex);
    $("#search").value="";activeFilter=false;
    $("#writer").hidden=true;expanded=false;editing=null;
    file.replaceChildren();
    const filenames=Object.keys(a.files);
    for(const name of filenames)file.add(new Option(name,name));
    file.value=filenames.find(n=>n===requestedFile)||filenames.find(n=>n.endsWith("trip_facts.sql"))||filenames[0]||"";
    $("#show-files").hidden=!filenames.length;
    updateFile();
    if(view==="files"&&!filenames.length)view="commands";
    if(!a.events.length&&view==="commands")view="checks";
    $('#view [data-panel="commands"]').disabled=!a.events.length;
    refreshList();
    showView(view);
}
function updateFile(){
    const viewer=$("#contents"),value=attempt().files[$("#file").value]||"";
    highlight(viewer,value,match()?words.get(focus.key):"");
    const mark=viewer.querySelector("mark");
    viewer.scrollTop=0;
    if(mark)requestAnimationFrame(()=>{
        viewer.scrollTop+=mark.getBoundingClientRect().top-viewer.getBoundingClientRect().top-viewer.clientHeight/3;
    });
}
function showView(kind){
    view=kind;
    for(const b of $$("#view button")){
        const show=b.dataset.panel===view;
        $("#"+b.dataset.panel).hidden=!show;
        b.setAttribute("aria-pressed",String(show));
    }
    if(kind==="checks")renderChecks();
    route();
}
function route(){
    const params=isTeacher()?{teacher:key()}:{dataset:pair.trace.slot.dataset,rep:pair.trace.slot.rep,against:against.value,condition:selected};
    if(current())params.line=current().line;
    if(lesson)params.lesson=lesson;
    if(attemptIndex)params.attempt=attemptIndex+1;
    if(view!=="commands")params.view=view;
    if(view==="files")params.file=$("#file").value;
    if(match())params.marker=focus.key;
    matchLabel();
    history.replaceState(null,"",traceLink(params));
}
function refreshList(){
    const rail=$("#rail");rail.replaceChildren();
    $("#failures").setAttribute("aria-pressed",String(activeFilter));
    const query=$("#search").value.toLowerCase().trim();
    let matches=[];
    attempt().events.forEach((e,i)=>{
        if(activeFilter&&e.exit===0)return;
        if(query&&!(e.command+"\n"+e.output+"\n"+describe(e)).toLowerCase().includes(query))return;
        matches.push(i);
        const b=el("button",null,e.exit?"fail":"");
        b.dataset.index=i;b.title="Line "+e.line+" · "+(e.exit===null?"unknown":"exit "+e.exit);
        b.setAttribute("aria-label","Command "+(i+1)+", "+describe(e)+", "+b.title+(isReviewed(i)?", Quail note":""));
        b.append(el("span",num(i+1)),el("span",describe(e)),el("span",e.exit?"×":isReviewed(i)?"✦":"✓"));
        b.onclick=()=>{index=i;expanded=false;renderEvent()};
        rail.append(b);
    });
    $("#count").textContent=matches.length+" of "+attempt().events.length+" shown";
    $("#no-matches").hidden=!!matches.length;$("#event").hidden=!matches.length;
    if(!matches.length)return;
    if(!matches.includes(index))index=matches[0];
    renderEvent();
}
function highlight(node,text,term){
    const start=term?text.toLowerCase().indexOf(term.toLowerCase()):-1;
    if(start<0){node.textContent=text;return;}
    node.replaceChildren(document.createTextNode(text.slice(0,start)),el("mark",text.slice(start,start+term.length)),document.createTextNode(text.slice(start+term.length)));
}
function renderEvent(){
    const e=current();
    if(!e)return;
    const rail=$("#rail");
    for(const b of rail.children){
        const active=Number(b.dataset.index)===index;
        b.setAttribute("aria-pressed",String(active));
        if(active){
            const r=rail.getBoundingClientRect(),c=b.getBoundingClientRect();
            if(c.bottom>r.bottom||c.top<r.top)rail.scrollTop+=c.top-r.top-(r.height-c.height)/2;
            if(c.right>r.right||c.left<r.left)rail.scrollLeft+=c.left-r.left-(r.width-c.width)/2;
        }
    }
    editing=null;$("#writer").hidden=true;
    $("#event-marker").textContent="Command "+(index+1)+"  /  Line "+e.line+"  /  "+(e.exit===null?"Exit unknown":"Exit "+e.exit);
    $("#event-marker").classList.toggle("error",Boolean(e.exit));
    const context=$("#source"),label=e.labels?.find(l=>l.lesson===lesson)||e.labels?.[0];
    context.hidden=!label;
    if(label)context.replaceChildren(el("b",skillLabels[label.lesson-1]+". "),document.createTextNode(label.instruction));
    const term=label?.term||$("#search").value.trim()||(match()?words.get(focus.key):"");
    const body=$("#command-body"),whole=$("#whole");
    whole.hidden=e.command.length<760;
    whole.textContent=expanded?"Show excerpt":"Full command";
    let shown=e.command;
    if(!expanded&&!whole.hidden){
        const pos=Math.max(0,shown.toLowerCase().indexOf(term.toLowerCase())-230);
        const begin=Math.min(pos,Math.max(0,shown.length-680));
        shown=(begin?"…\n":"")+shown.slice(begin,begin+680)+(begin+680<shown.length?"\n…":"");
    }
    body.classList.toggle("expanded",expanded);
    highlight(body,shown,term);
    body.scrollTop=0;$("#console").scrollTop=0;
    $("#output-label").textContent=e.excerpt?"Output excerpt":"Output";
    highlight($("#console"),e.output||"No output retained for this command.",$("#search").value.trim());
    const links=$("#source-links");links.replaceChildren();
    if(isTeacher()){
        links.append(link("Source events",runFolder+selected.eventsFile),link("Verifier",runFolder+selected.verificationFile));
        if(e.labels?.length)links.append(link("Back to the guide","./#teaching"));
    }else links.append(link("Source events and checks",bundle+"traces/"+key()+".json"));
    review();personal();route();
}
function review(){
    const box=$("#comment");box.hidden=!isReviewed();box.replaceChildren();
    if(box.hidden)return;
    const r=detailData.review;
    box.append(el("span","Quail review · "+r.category,"cap"),el("p",r.recommendation));
    let note="Qwen4 saw a summary of this trace after scoring. Treat this suggestion as a hypothesis.";
    if(isTeacher()&&/for every raw trip row, exactly one rejection reason/i.test(r.recommendation)){
        note="Review correction. Only rejected trips need a reason. Valid trips must have none. This suggestion would fail a correct build.";
    }else if(isTeacher()&&current().output?.includes("usage: duckdb")&&/dbt/i.test(r.recommendation)){
        note="Review correction. The command returned a DuckDB usage error. The outside checker subsequently passed the dbt build.";
    }
    box.append(el("p",note,"fine"));
}
function replayPanel(a){
    const div=el("section",null,"replay");
    const button=el("button","Run on saved exports  →","action"),status=el("p","","status");
    button.type="button";status.setAttribute("role","status");
    const hasFiles=Object.keys(a.hashes).filter(k=>k.startsWith("exports/")).length===5;
    div.append(el("h3","Reopen the Parquet files"));
    if(!hasFiles){
        div.append(el("p","This submission did not include all five required exports. There is no complete set to run.","fine"));return div;
    }
    div.append(el("p","Load the five saved exports into a temporary DuckDB database and run all three analyst queries. This tests the exported data independently of dbt. The first click loads the browser engine.","fine"),button,status);
    button.onclick=async()=>{
        button.disabled=true;status.textContent="Verifying the files and running the fixed SQL…";
        try{
            const runner=await import("../timing/duck.mjs");
            const results=await runner.replayExports(a.hashes);
            let same=0,available=0;
            const outputs=[];
            for(const [name,q] of Object.entries(results.queries)){
                const recorded=a.submitted?.queries?.[name];
                const matches=recorded?.rows&&["columns","rows"].every(k=>JSON.stringify(recorded[k])===JSON.stringify(q[k]));
                if(recorded?.rows)available++;if(matches)same++;
                const result=el("details");
                result.append(el("summary",name.replaceAll("_"," ")+" · "+(matches?"Matches submission":recorded?.rows?"Differs from submission":"No submitted answer")),
                    table(q.columns,q.rows,"Computed from saved exports",false));
                outputs.push(result);
            }
            const n=results.counts;
            status.textContent="DuckDB "+results.engine+" · "+fmt(n.trip_facts)+" accepted trips and "+fmt(n.quarantined_trips)+" set aside. "+(available?same+" of "+available+" available answers match the submitted database.":"The submitted database had no comparable answers.");
            div.append(...outputs);
            button.hidden=true;
        }catch(error){
            status.textContent="The export check could not finish. Use the local rebuild tool to inspect these files. Saved grades are unchanged.";
            button.disabled=false;console.error(error);
        }
    };
    return div;
}
function renderChecks(){
    const section=$("#checks"),a=attempt(),r=record(),first=mode==="teacher"?r.passed:r.attempts[attemptIndex].accepted;
    section.replaceChildren(el("h3",first?"The outside checker accepted this project":"The outside checker rejected this project"));
    if(!isTeacher()){
        const receipt=r.attempts[attemptIndex];
        section.append(el("p",names[selected]+" · "+duration(receipt.elapsed_seconds)+" · "+(receipt.timeout?"Time limit reached":"Process exit "+receipt.exit_code)+" · "+(receipt.usage?.output_tokens?fmt(receipt.usage.output_tokens)+" output tokens":"Token count unavailable"),"copy"));
        if(receipt.independent!==first)section.append(el("p","The independent audit disagreed with the original decision. The study retains the original checker’s result.","notice warn"));
    }
    section.append(table(["Check","Result"],a.checks.map(f=>[f.name,el("span",f.pass?"Pass":"Fail",f.pass?"pass":"warn")]),"Outside checks"));
    if(isTeacher())return;
    const v=a.submitted;
    section.append(el("h3","Independent audit"));
    if(a.auditProblems.length){
        const issues=el("details");
        const diagnostics=el("pre",a.auditProblems.join("\n\n"));
        diagnostics.tabIndex=0;
        diagnostics.setAttribute("role","region");
        diagnostics.setAttribute("aria-label","Audit findings");
        issues.id="diagnostic-list";issues.append(el("summary","Open "+a.auditProblems.length+" audit findings"),diagnostics);
        section.append(issues);
    }
    if(v?.raw!=null&&v?.accepted!=null){
        section.append(el("p",fmt(v.raw)+" input trips · "+fmt(v.accepted)+" accepted · "+fmt(v.quarantined)+" quarantined","copy"));
        section.append(table(["Table","Expected","Database","Parquet","Equal"],Object.entries(v.tables).map(([name,t])=>[name,t.expected,t.serving,t.parquet,t.pass?"Yes":"No"]),"Submitted table comparisons"));
    }
    if(a.build)section.append(el("p","Clean rebuild · "+a.build.models+" models and "+a.build.tests+" data tests.","fine"));
    section.append(replayPanel(a));
    if(v?.queries)for(const [q,d] of Object.entries(v.queries)){
        const panel=el("details"),summary=el("summary",q.replaceAll("_"," ")+" · "+(d.pass?"Match":"Mismatch"));
        panel.append(summary);
        if(d.columns&&d.rows)panel.append(table(d.columns,d.rows,"Analyst results",false));
        if(d.expected)panel.append(el("p","Independently calculated answer","fine"),table(d.columns,d.expected,"Expected rows",false));
        section.append(panel);
    }
}
function personal(){
    const box=$("#personal"),notes=savedHere();
    box.replaceChildren();
    for(const n of notes){
        const row=el("div",null,"mine"),controls=el("div",null,"action-list"),edit=el("button","Edit","text"),remove=el("button","Delete","text");
        edit.onclick=()=>writer(n);
        remove.onclick=()=>{if(confirm("Delete this note from the browser?")){store.remove(n.id);personal()}};
        controls.append(edit,remove);
        row.append(el("span","Your note","cap"),el("p",n.text),controls);
        box.append(row);
    }
    $("#notes-open").textContent=store.count()?"My notes ("+store.count()+")":"My notes";
    $("#storage-hint").textContent=store.isPersistent()?"Only in this browser":"Storage unavailable. Export before leaving.";
}
function writer(n){
    editing=n?.id||null;
    $("#writer").hidden=false;$("#note-text").value=n?.text||"";$("#note-text").focus();
}
function openNotes(){
    const list=$("#notes-list");list.replaceChildren();$("#note-message").textContent="";
    if(!store.count())list.append(el("p","Select any command and choose Add note to start.","fine"));
    for(const n of store.getAll()){
        const row=el("div"),button=el("button",null,"text");
        const t=data.teachers.runs.find(r=>r.id===n.runId),s=data.students.find(r=>r.run_id===n.runId);
        button.textContent=(t?labelOf(t):s?title(s.slot)+" · "+short[s.slot.condition]:"Unknown recording")+" · "+(n.eventKind==="attempt-2"?"Repair · ":"")+"Command "+(n.eventIndex+1)+" ↗";
        button.disabled=!t&&!s;
        button.onclick=async()=>{
            const loaded=await detail(data,n.runId);
            const num=n.eventKind==="attempt-2"?2:1;
            const e=loaded.attempts[num-1]?.events[n.eventIndex];
            if(!e||eventHash(loaded,num)!==n.eventHash){$("#note-message").textContent="This note belongs to a different recording.";return;}
            const opts=t?{teacher:t.id}:{dataset:s.slot.dataset,rep:s.slot.rep,condition:s.slot.condition,against:s.slot.condition==="general"?"general":"standard"};
            opts.line=e.line;opts.attempt=num;
            $("#notebook").close();await choose(new URLSearchParams(opts));
        };
        row.append(button,el("p",n.text));list.append(row);
    }
    if(!$("#notebook").open)$("#notebook").showModal();
}
async function choose(params){
    mode=params.has("teacher")||!data.sets.length?"teacher":"student";
    adapt();
    $("#baseline-wrap").hidden=isTeacher();$("#filter-wrap").hidden=isTeacher();$("#description").hidden=!isTeacher();
    pressed($$("#scope button"),$("#"+mode));
    $('label[for="run"]').textContent=isTeacher()?"Teacher build":"Taxi file and repetition";
    against.value=params.get("against")==="general"?"general":"standard";
    selected=params.get("condition")===against.value?against.value:"trace";
    const chosen=isTeacher()?params.get("teacher"):params.get("rep")+"-"+params.get("dataset");
    runChoices(chosen,true);
    view="commands";
    await openRun(params);
}
async function start(){
    data=await records();
    mobile.addEventListener("change",adapt);
    $("#toggle-filters").onclick=function(){
        this.setAttribute("aria-expanded",String(this.getAttribute("aria-expanded")!=="true"));adapt();
    };
    identity={title:"Taxi transfer",version:1,model:"Sol / Qwen4",fingerprint:"taxi-dbt-"+data.teachers.sourceHashes["evidence-map.json"]};
    store=window.DistillNotes.createStore(identity.fingerprint);
    $("#teacher").disabled=false;$("#student").disabled=!data.sets.length;
    if(!data.sets.length)$("#student").title="Available after the study finishes";
    $("#teacher").onclick=()=>choose(new URLSearchParams({teacher:data.teachers.runs[0].id})).catch(showError);
    $("#student").onclick=()=>choose(new URLSearchParams()).catch(showError);
    runSelect.onchange=()=>{
        if(isTeacher())selected=data.teachers.runs.find(r=>r.id===runSelect.value);else pair=data.sets.find(p=>p.key===runSelect.value);
        openRun().catch(showError);
    };
    against.onchange=filter.onchange=()=>{runChoices(pair.key);openRun().catch(showError)};
    attemptSelect.onchange=()=>{attemptIndex=Number(attemptSelect.value);index=0;renderAttempt()};
    for(const button of $$("#view button"))button.onclick=()=>showView(button.dataset.panel);
    $("#file").onchange=()=>{updateFile();route()};
    $("#search").oninput=()=>{expanded=false;refreshList()};
    $("#failures").onclick=()=>{activeFilter=!activeFilter;refreshList()};
    $("#reset-search").onclick=()=>{activeFilter=false;$("#search").value="";refreshList()};
    $("#whole").onclick=()=>{expanded=!expanded;renderEvent()};
    $("#open-review").onclick=()=>{
        const r=detailData.review;attemptIndex=r.attempt-1;index=r.command;view="commands";renderAttempt();
    };
    $("#annotate").onclick=()=>writer(null);
    $("#cancel").onclick=()=>{$("#writer").hidden=true;editing=null};
    $("#writer").onsubmit=e=>{
        e.preventDefault();
        const text=$("#note-text").value.trim();
        if(!text)return;
        if(editing)store.update(editing,{text});
        else store.add({runId:key(),condition:isTeacher()?"teacher":selected,eventIndex:index,eventHash:eventHash(detailData,attemptIndex+1),
            eventKind:"attempt-"+(attemptIndex+1),task:isTeacher()?"synthetic":pair.key,text});
        editing=null;$("#writer").hidden=true;personal();
    };
    $("#notes-open").onclick=openNotes;
    $("#save").onclick=()=>{
        const json=JSON.stringify(store.buildExportPayload(identity),null,2);
        const url=URL.createObjectURL(new Blob([json],{type:"application/json"}));
        const a=link("Download",url);a.download="taxi-review-notes.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1200);
    };
    $("#load").onclick=()=>$("#import").click();
    $("#import").onchange=async e=>{
        try{
            const file=e.target.files[0];if(!file)return;
            if(file.size>3000000)throw Error("Use a notes file smaller than 3 MB.");
            const valid=await checkedImport(JSON.parse(await file.text()),data,identity.fingerprint);
            const existing=new Set(store.getAll().map(n=>n.id));
            const delta={notes:valid.notes.filter(n=>!existing.has(n.id))};
            const {added}=store.importPayload(delta,"merge");
            personal();openNotes();$("#note-message").textContent=added+" new notes imported.";
        }catch(error){$("#note-message").textContent="Import stopped. "+error.message}
        finally{e.target.value=""}
    };
    window.addEventListener("hashchange",()=>choose(new URLSearchParams(location.hash.slice(1))).catch(showError));
    await choose(new URLSearchParams(location.hash.slice(1)));
}
start().catch(showError);
