import {examples,timeline} from "./transfer.mjs";
import {$,$$,el,json,plain,names,short,colors,conditions,months,pct,fmt,sign,duration,table,link,pressed,tokens,root,bundle,runFolder,mapPath,skillLabels,stepIndex,traceLink} from "./common.mjs";

function rateRow(group,metrics){
    const container=el("div",null,"rate "+group),label=el("div",names[group],"rate-label");
    label.append(el("strong",metrics.accepted+" / "+metrics.n+" · "+pct(metrics.pct)));
    const track=el("div",null,"track"),value=el("span");
    track.setAttribute("aria-hidden","true");value.style.width=metrics.pct+"%";
    track.append(value);container.append(label,track);
    return container;
}
function renderDurations(summary,runs){
    const xMax=Math.max(300,Math.ceil(Math.max(...conditions.map(g=>summary.conditions[g].first.seconds.max))/60)*60);
    const panel=$("#duration");
    for(const group of conditions){
        const m=summary.conditions[group].first;
        const wrap=el("div",null,"dist");
        const label=el("div",names[group],"dist-label");label.append(el("strong",duration(m.seconds.median)+" median"));
        const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
        svg.setAttribute("viewBox","0 0 640 64");svg.setAttribute("preserveAspectRatio","none");
        svg.setAttribute("aria-label",m.n+" first attempts. Range "+duration(m.seconds.min)+" to "+duration(m.seconds.max)+".");
        svg.setAttribute("role","img");
        const x=s=>s/xMax*640;
        function shape(tag,attrs,title){
            const n=document.createElementNS(svg.namespaceURI,tag);
            for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
            if(title){const tip=document.createElementNS(svg.namespaceURI,"title");tip.textContent=title;n.append(tip)}
            svg.append(n);
        }
        const values=runs.filter(r=>r.slot.condition===group).sort((a,b)=>a.attempts[0].elapsed_seconds-b.attempts[0].elapsed_seconds);
        const lanes=Array(7).fill(-100);
        for(const r of values){
            const seconds=r.attempts[0].elapsed_seconds,index=lanes.indexOf(Math.min(...lanes));
            lanes[index]=x(seconds);
            shape("circle",{cx:x(seconds),cy:5+index*6.4,r:3.1,fill:colors[group],opacity:0.72},r.run_id+" · "+seconds.toFixed(1)+" s");
        }
        shape("line",{x1:x(m.seconds.p25),x2:x(m.seconds.p75),y1:56,y2:56,stroke:colors[group],"stroke-width":5,"stroke-linecap":"round"});
        shape("line",{x1:x(m.seconds.median),x2:x(m.seconds.median),y1:48,y2:64,stroke:"#122d27","stroke-width":3});
        wrap.append(label,svg);panel.append(wrap);
    }
    const axis=el("div",null,"axis");
    for(let i=0;i<6;i++)axis.append(el("span",(i*xMax/5)+"s"));
    panel.append(axis);
    const headers=["First attempt","Median","Middle half","Commands","Output tokens"];
    const rows=conditions.map(g=>{
        const m=summary.conditions[g].first,s=m.seconds;
        return [short[g],s.median.toFixed(1)+" s",s.p25.toFixed(1)+" – "+s.p75.toFixed(1)+" s",
            fmt(m.commands),fmt(m.tokens.output)+" ("+m.tokens.reported+"/"+m.n+")"];
    });
    $("#times").replaceChildren(table(headers,rows,"Resource use by condition"),el("p","Command counts and output tokens are totals. The denominator in parentheses shows how many attempts reported usage. Missing token counts are excluded.","fine"));
    $("#time-note").textContent="The timer includes the agent’s tool use and excludes model loading and external checks. The local server could reuse prompt prefixes. Use the times to plan a demo, not to predict performance on another machine.";
    $("#timings").hidden=false;
}
function firstDifferent(runs,baseline){
    const byId=new Map(runs.map(r=>[r.run_id,r]));
    const all=runs.filter(r=>r.slot.condition==="trace");
    return (all.find(r=>r.attempts[0].accepted!==byId.get([r.slot.rep,r.slot.dataset,baseline].join("-")).attempts[0].accepted)||all[0]).slot;
}
function showPair(group,summary,runs){
    const details=summary.comparisons["trace-"+group],p=details.first,u=p.uncertainty;
    const counts=[[p.gains,"Only the guide passed"],[p.losses,"Only the comparison passed"],[p.ties,"Same outcome"]];
    $("#pairs").replaceChildren(...counts.map(([n,label])=>{
        const span=el("span");span.append(el("b",n),document.createTextNode(label));return span;
    }));
    const baseline=group==="standard"?"standard skills alone":"the general checklist";
    $("#paired").textContent="Compared with "+baseline+", the change was "+sign(p.deltaPp)+" percentage points across "+p.pairs+" matched pairs. Both projects passed in "+p.bothAccepted+" pairs. Both failed in "+p.bothRejected+".";
    const crosses=u.ci95Pp[0]<=0&&u.ci95Pp[1]>=0;
    $("#interval").textContent="The 95% interval across months runs from "+sign(u.ci95Pp[0])+" to "+sign(u.ci95Pp[1])+" percentage points. The month sign-flip test gives p = "+u.signFlipP.toFixed(3)+". "+(crosses?"The interval includes zero, so the data leave room for no change.":"The two checks make different assumptions. With only twelve months, the size of the benefit remains uncertain.");
    const slot=firstDifferent(runs,group);
    $("#investigate").href=traceLink({dataset:slot.dataset,rep:slot.rep,against:group,condition:"trace"});
    const monthly=p.months.map((m,i)=>{
        const example=link(months[i]+" 2025",traceLink({dataset:"green-"+m.month,rep:1,against:group,condition:"trace"}));
        return [example,m.pairs,sign(m.deltaPp)+" pp"];
    });
    const breakdown=Object.entries({...p.byService,"Run 1":p.byRep[1],"Run 2":p.byRep[2]}).map(([k,v])=>[k,v.gains,v.losses,v.ties,sign(v.deltaPp)+" pp"]);
    $("#month-table").replaceChildren(table(["Group","Gains","Losses","Ties","Change"],breakdown,"Service and repetition"),table(["Month","Pairs","Change"],monthly,"Month-by-month effect"),
        el("p","A gain means only the project with the learned skill passed. A loss means only the other project passed. The two-sided sign-flip p-value was "+u.signFlipP.toFixed(4)+" ("+fmt(u.extremeAssignments)+" of "+fmt(u.signAssignments)+" sign choices). The unit pp means percentage points.","fine"));
}
function diagnostics(summary,execution){
    const basic=conditions.map(k=>{
        const {first,repair,final}=summary.conditions[k];
        return [short[k],first.accepted+"/"+first.n,repair.n?repair.accepted+"/"+repair.n:"No repairs",final.accepted+"/"+final.n,first.timeouts];
    });
    const secondary=conditions.map(k=>{
        const {first,stability}=summary.conditions[k];
        return [short[k],first.normalAccepted+"/"+first.n,first.timeoutAccepted,first.independent+"/"+first.n,stability.first.changedInputs.length+"/"+stability.first.pairs];
    });
    const d=summary.diagnostics;
    const count=(n,label)=>n+" "+label+(n===1?"":"s");
    const flags=Object.values(execution.flags);
    const warnings=flags.filter(list=>list.includes("metadataFallback")).length;
    const other=flags.filter(list=>list.some(v=>v!=="metadataFallback")).length;
    $("#diagnostics").replaceChildren(
        el("p","Each rejected project received at most 120 extra seconds in the same workspace with the verifier’s findings. Only failed first attempts could enter this round.","fine"),
        table(["Skills","First","Repair only","Final","First timeouts"],basic,"Outcomes after repair"),
        el("p","A timeout can leave a complete, valid product. Normal passes count only accepted submissions with a clean exit. A flip means the first-attempt verdict changed on the second fresh run of the same file.","fine"),
        table(["Skills","Normal passes","Timeout passes","Audit passes","Flips"],secondary,"First attempt checks"),
        el("p","Across "+summary.coverage.attempts+" attempts including repairs, the two checks disagreed on "+count(d.auditDisagreements.length,"attempt")+". The input receipt changed on "+count(d.receiptChanges.length,"attempt")+". The original checker determined the score.","fine"),
        el("p","The second check compared the submitted files with the raw trips and repeated the comparison after a clean dbt build. It also checked that tests ran and all three analyst answers matched in order.","fine"),
        el("p",execution.codex+" recorded "+count(warnings,"warning")+" about fallback model metadata. This concerns Codex’s model settings. The weights and Splash endpoint stayed fixed. We recorded "+count(execution.interruptions,"interruption")+" and "+count(other,"other flagged attempt")+".","fine"),
        link("Inspect the launch and input checks ↗",root+"execution.json","text"));
}
async function results(){
    const status=await json(bundle+"index.json");
    if(!status.complete){
        $("#progress").textContent="The study is running on the Mac. We’ll show scores after all 144 fresh projects finish. You can already explore the ten teacher traces and the separate timed pilot.";
        return;
    }
    const [summary,receipts,execution]=await Promise.all([json(bundle+"summary.json"),json(bundle+"runs.json"),json(root+"execution.json")]);
    if(!execution.complete||execution.scheduleSha256!==summary.scheduleSha256||!summary.complete||summary.scheduleSha256!==receipts.scheduleSha256||receipts.runs.length!==summary.coverage.planned||summary.coverage.completeBlocks!==48)throw Error("Incomplete comparison");
    const c=summary.conditions,control=summary.comparisons["trace-general"].first;
    const gap=key=>{
        const n=c.trace.first.accepted-c[key].first.accepted;
        if(!n)return "tied with";
        return Math.abs(n)+(Math.abs(n)===1?" pass":" passes")+(n>0?" ahead of":" behind");
    };
    $("#answer").textContent="Sol’s guide finished "+gap("standard")+" standard skills and "+gap("general")+" the general checklist.";
    const lead=[1,2].map(n=>control.byRep[n].gains-control.byRep[n].losses);
    if(lead[0]*lead[1]<0){
        $("#reading").textContent=(lead[0]>0?"The guide":"The checklist")+" led by "+Math.abs(lead[0])+" on the first run. "+(lead[1]>0?"The guide":"The checklist")+" led by "+Math.abs(lead[1])+" on the second. We can’t tell yet whether learning from traces helps more than a checklist.";
        $("#reading").hidden=false;
    }
    $("#rate-bars").replaceChildren(...conditions.map(g=>rateRow(g,c[g].first)));
    const switches=$$("#comparison button");
    for(const b of switches)b.onclick=()=>{pressed(switches,b);showPair(b.dataset.condition,summary,receipts.runs)};
    showPair("standard",summary,receipts.runs);
    diagnostics(summary,execution);
    renderDurations(summary,receipts.runs);
    try{await examples(status,receipts)}
    catch(err){console.error(err)}
    $("#progress").hidden=true;$("#outcomes").hidden=false;$("#data-links").hidden=false;
}
async function teach(){
    const [map,index,trace,general]=await Promise.all([json(mapPath),json(runFolder+"index.json"),plain(root+"interventions/trace/SKILL.md"),plain(root+"interventions/general/SKILL.md")]);
    timeline(index);
    const selection=$("#procedure"),buttons=$$("#guidance button");
    const steps={trace,general};
    selection.replaceChildren();
    map.procedures.forEach((p,i)=>selection.add(new Option(String(i+1).padStart(2,"0")+"   "+skillLabels[i],String(i))));
    let skill="trace";
    function guide(){
        const step=stepIndex[Number(selection.value)];
        $("#skill-lines").replaceChildren();
        const lines=steps[skill].trim().split(/\n\n/).slice(2);
        for(const line of lines){
            const para=el("p");
            if(skill==="trace"&&line.startsWith(step+"."))para.className="current";
            tokens(para,line);
            $("#skill-lines").append(para);
        }
    }
    function update(){
        const id=Number(selection.value),lesson=map.procedures[id];
        const quote=el("blockquote");
        quote.append(el("span","Evidence map · Guide step "+stepIndex[id],"cap"),el("p",lesson.instruction));
        $("#example").replaceChildren(quote);
        const list=$("#citations");
        list.replaceChildren();
        lesson.commandAnchors.forEach((a,i)=>{
            const pos=index.runs.findIndex(r=>r.eventsFile===a.evidenceFile);
            if(pos<0)throw new Error("Unknown teacher citation");
            const teacher=index.runs[pos];
            const row=link("",traceLink({teacher:teacher.id,line:a.line,lesson:id+1,source:i+1}));
            row.append(el("span","Sol "+String(pos+1).padStart(2,"0")+" · line "+a.line,"source-link"),
                el("span",a.commandContains,"anchor"),el("span",(a.exitCode?"Exit "+a.exitCode:"Exit 0")+"  ↗","state"+(a.exitCode?" warn":"")));
            list.append(row);
        });
        guide();
    }
    for(const b of buttons)b.onclick=()=>{skill=b.dataset.skill;pressed(buttons,b);guide()};
    selection.value="7";selection.disabled=false;selection.onchange=update;update();
}
await Promise.all([
    results().catch(err=>{$("#progress").textContent="The saved results could not be verified. No scores are displayed.";console.error(err)}),
    teach().catch(err=>{$("#example").textContent="The recorded teacher evidence could not be opened.";console.error(err)})
]);
const hash=location.hash.slice(1);
if(hash&&document.getElementById(hash))document.getElementById(hash).scrollIntoView();
