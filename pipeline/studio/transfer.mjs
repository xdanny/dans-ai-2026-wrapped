// Post-hoc checks of visible traces, separate from the registered outcome.
import {$,$$,el,json,bundle,traceLink,title,link,conditions,names,pressed} from "./common.mjs";

const specs={
    parse:{
        name:"Run the frozen SQL",
        question:"Did Qwen4 use the Python parser?",
        lesson:7,
        explanation:"We looked for a command that mentioned both analyst-questions.sql and .extract_statements( and exited with code 0. This was the workaround Sol found after the command-line error."
    },
    ids:{
        name:"Preserve every trip ID",
        question:"Did the project check for lost and duplicate IDs?",
        lesson:2,
        explanation:"We looked for a SQL file in a tests folder that mentioned trip_id, UNION ALL and at least two EXCEPT ALL operations. That combination can reveal a missing trip even if another trip was duplicated."
    },
    receipt:{
        name:"Check file digests",
        question:"Did the command mention the input receipt and SHA-256?",
        lesson:8,
        explanation:"We looked for a command that named workspace-receipt.json and a SHA-256 function or utility and exited with code 0. A digest lets the agent check whether a file changed."
    }
};

export async function examples(ready,receipts){
    const matches=await json(bundle+"markers.json");
    if(matches.scheduleSha256!==ready.scheduleSha256||matches.exploratory!==true||matches.attempt!==1)
        throw Error("Unexpected text-match source");
    const runs=new Map(receipts.runs.map(r=>[r.run_id,r]));
    const out=$("#uptake"),tabs=$$("#examples button");
    for(const c of conditions){
        if(matches.groups[c].n!==receipts.runs.filter(r=>r.slot.condition===c).length)
            throw Error("Incomplete comparison of commands");
    }
    function render(b){
        pressed(tabs,b);
        const key=b.dataset.rule,spec=specs[key];
        $("#pattern-title").textContent=spec.question;
        $("#pattern-rule").textContent=spec.explanation;
        const list=$("#pattern-list");
        list.replaceChildren();
        for(const c of conditions){
            const g=matches.groups[c],hits=g[key];
            const line=el("div",null,"pattern-line");
            const count=el("strong",hits.length+" / "+g.n);
            line.append(el("span",names[c]),count);
            if(hits.length){
                const first=hits[0],slot=runs.get(first.id).slot;
                const target=m=>{
                    const r=runs.get(m.id).slot;
                    return traceLink({dataset:r.dataset,rep:r.rep,condition:c,against:c==="general"?"general":"standard",
                        marker:key,...(m.file?{view:"files",file:m.file}:{line:m.line})});
                };
                const a=link("Open first match ↗",target(first),"text");
                a.setAttribute("aria-label",names[c]+", "+title(slot)+". Open the first "+(first.file?"SQL file":"command")+" matched.");
                line.append(a);
            }else line.append(el("span","No match","fine"));
            list.append(line);
        }
        $("#backtrack").onclick=()=>{
            const s=$("#procedure");s.value=String(spec.lesson);s.dispatchEvent(new Event("change"));
            s.focus({preventScroll:true});s.scrollIntoView({block:"center"});
        };
    }
    for(const button of tabs)button.onclick=()=>render(button);
    const chosen=new URLSearchParams(location.search).get("example");
    render(tabs.find(b=>b.dataset.rule===chosen)||tabs[0]);
    out.hidden=false;
}

export function timeline(index){
    const jobs=index.runs.map((r,i)=>({name:"Sol "+String(i+1).padStart(2,"0"),id:r.id,
        start:Date.parse(r.startedAt),end:Date.parse(r.finishedAt)}));
    const begin=Math.min(...jobs.map(r=>r.start)),end=Math.max(...jobs.map(r=>r.end));
    const overlap=Math.min(...jobs.map(r=>r.end))-Math.max(...jobs.map(r=>r.start));
    if(!(overlap>0))throw Error("Missing overlap evidence");
    $("#overlap-title").textContent="All ten builds overlapped for "+(overlap/1000).toFixed(1)+" seconds";
    const range=x=>100*x/(end-begin)+"%";
    const target=$("#overlap");
    for(const r of jobs){
        const row=link("",traceLink({teacher:r.id})),bar=el("span",null,"period"),fill=el("span");
        const seconds=((r.end-r.start)/1000).toFixed(1);
        fill.style.marginLeft=range(r.start-begin);
        fill.style.width=range(r.end-r.start);
        bar.append(fill);
        row.append(el("span",r.name),bar,el("span",seconds+" s"));
        row.setAttribute("aria-label",r.name+" started "+((r.start-begin)/1000).toFixed(1)+" seconds after the first launch. Open this "+seconds+" second run.");
        target.append(row);
    }
    $("#clock-range").textContent="One line per headless Codex process. The span from first launch to last completion was "+((end-begin)/1000).toFixed(1)+" seconds, including the surrounding checks. Overlap describes the recorded job windows. Each row opens the commands.";
}
