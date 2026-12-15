import {json,plain,root,runFolder,bundle,mapPath,title} from "./common.mjs";

const teacherFiles=new Map(),studentFiles=new Map();
export async function records(){
    const [teachers,map,ready]=await Promise.all([json(runFolder+"index.json"),json(mapPath),json(bundle+"index.json")]);
    if(teachers.runs.length!==10||teachers.runs.some((t,i)=>t.id!==map.sourceRunIds[i]))throw Error("Mismatched teacher evidence");
    const students=ready.complete?(await json(bundle+"runs.json")).runs:[];
    if(ready.complete&&students.length!==ready.planned)throw Error("Incomplete student evidence");
    const pairs=new Map();
    const seen=new Set();
    for(const run of students){
        const {id,dataset,condition,rep}=run.slot;
        if(!/^[a-z0-9-]+$/.test(id)||seen.has(id)||id!==run.run_id||run.scheduleSha256!==ready.scheduleSha256)throw Error("Invalid student receipt");
        seen.add(id);
        const key=rep+"-"+dataset;
        if(!pairs.has(key))pairs.set(key,{key,label:title(run.slot)});
        pairs.get(key)[condition]=run;
    }
    const sets=Array.from(pairs.values()).sort((a,b)=>a.trace.slot.dataset.localeCompare(b.trace.slot.dataset)||a.trace.slot.rep-b.trace.slot.rep);
    if(sets.some(set=>!set.trace||!set.standard||!set.general))throw Error("Missing match");
    return {teachers,map,students,sets};
}
export function outcome(set,group){
    const a=set.trace.attempts[0].accepted,b=set[group].attempts[0].accepted;
    return a?(b?"both":"gain"):(b?"loss":"neither");
}
export function filtered(sets,group,filter){
    if(filter==="all")return sets;
    if(filter==="timed")return sets.filter(s=>s.trace.attempts[0].timeout||s[group].attempts[0].timeout);
    return sets.filter(s=>outcome(s,group)===filter);
}
export function markers(map,id,line){
    return map.procedures.flatMap((p,index)=>p.commandAnchors.filter(a=>a.evidenceFile===id+"/attempt-1.events.jsonl"&&a.line===line)
        .map(a=>({term:a.commandContains,lesson:index+1,instruction:p.instruction})));
}
async function loadTeacher(store,run){
    if(!/^[-a-z0-9]+$/.test(run.id)||run.eventsFile!==run.id+"/attempt-1.events.jsonl"||run.verificationFile!==run.id+"/attempt-1.verification.json")throw Error("Invalid trace name");
    const prefix=run.id+"/attempt-1.workspace/";
    const files=Object.keys(store.teachers.files).filter(p=>p.startsWith(prefix)&&/^[a-zA-Z0-9_/-]+\.(sql|ya?ml)$/.test(p.slice(prefix.length)));
    const [data,check,code]=await Promise.all([
        plain(runFolder+run.eventsFile),json(runFolder+run.verificationFile),Promise.all(files.map(p=>plain(runFolder+p)))
    ]);
    const events=[];
    for(const [index,line] of data.trimEnd().split("\n").entries()){
        const event=JSON.parse(line);
        if(event.type!=="item.completed"||event.item?.type!=="command_execution")continue;
        const {id,command,aggregated_output,exit_code}=event.item;
        const labels=markers(store.map,run.id,index+1);
        for(const label of labels){
            if(!command.toLowerCase().includes(label.term.toLowerCase()))throw Error("Unresolved citation");
        }
        events.push({id,line:index+1,command,output:aggregated_output,exit:exit_code,labels,excerpt:true});
    }
    if(events.length!==run.commandCount||events[run.review.command]?.line!==run.review.line||run.passed!==check.accepted)throw Error("Inconsistent teacher record");
    return {id:run.id,review:run.review,teacher:true,attempts:[{
        number:1,events,files:Object.fromEntries(files.map((p,i)=>[p.slice(prefix.length),code[i]])),checks:check.findings,
        hashes:run.sourceHashes
    }]};
}
export async function detail(store,id){
    const t=store.teachers.runs.find(r=>r.id===id);
    if(t){
        if(!teacherFiles.has(id))teacherFiles.set(id,loadTeacher(store,t));
        return teacherFiles.get(id);
    }
    const r=store.students.find(s=>s.run_id===id);
    if(!r)throw Error("Unknown run");
    if(!studentFiles.has(id)){
        const d=await json(bundle+"traces/"+id+".json");
        if(d.id!==id||d.attempts.length!==r.attempts.length||d.attempts.some((a,i)=>a.number!==i+1||a.events.length!==r.attempts[i].commands))
            throw Error("The trace and the receipt disagree");
        if(d.review?.command!=null&&d.attempts[d.review.attempt-1]?.events[d.review.command]?.anchor!==d.review.anchor)
            throw Error("Unresolved Quail annotation");
        studentFiles.set(id,d);
    }
    return studentFiles.get(id);
}
export function describe(e){
    const text=e.command.toLowerCase();
    if(e.labels?.length){
        const phrases=["Inspect the inputs","Classify the trips","Check all trip IDs","Build and test","Verify the exports","Calculate independently","Run the queries","Recover a query","Verify the receipt"];
        if(text.includes("duckdb -readonly")&&e.exit!==0)return "Run the analyst SQL";
        return phrases[e.labels[0].lesson-1];
    }
    if(/dbt build/.test(text))return "Build and test";
    if(/dbt debug/.test(text))return "Test the connection";
    if(/dbt (compile|test|run|seed|ls|parse)/.test(text))return "Run dbt";
    if(/apply_patch|mkdir|cat >|write_text/.test(text))return "Edit the project";
    if(/extract_statements|analyst-questions.sql/.test(text))return "Check the questions";
    if(/run_results.json|target\/compiled/.test(text))return "Read dbt results";
    if(/workspace-receipt|sha256/.test(text))return "Check the input files";
    if(/copy .*to |exports\//.test(text))return "Check the exports";
    if(/\.parquet|\.csv|describe |select /.test(text))return "Inspect the data";
    if(/python/.test(text))return "Run Python";
    return "Inspect the workspace";
}
export function eventHash(entry,number){
    return entry.attempts[number-1].hashes["attempt-"+number+".events.jsonl"];
}
export async function checkedImport(raw,store,fingerprint){
    if(raw?.schema!=="distill-viewer-notes-v2"||raw.dataset?.fingerprint!==fingerprint||
       !Array.isArray(raw.notes)||raw.notes.length>2000||raw.count!==raw.notes.length)throw Error("Choose a notes export from this Taxi study.");
    const seen=new Set();
    for(const item of raw.notes){
        const safe=window.DistillNotes.sanitizeNote(item);
        if(!safe||!item.id||seen.has(safe.id)||safe.text!==item.text||safe.runId!==item.runId||!/^attempt-[12]$/.test(safe.eventKind))throw Error("This file includes an invalid note.");
        seen.add(safe.id);
        const record=await detail(store,safe.runId);
        const n=Number(safe.eventKind.slice(-1));
        const active=record.attempts[n-1];
        if(!active?.events[safe.eventIndex]||safe.eventHash!==eventHash(record,n))throw Error("A command in this file belongs to another recording.");
    }
    return raw;
}
