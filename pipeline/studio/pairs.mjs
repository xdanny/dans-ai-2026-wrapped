import {$,$$,el,json,root,bundle,title,link,traceLink,names,short,months,conditions,pressed} from "./common.mjs";

const symbols={gain:"+", loss:"−", both:"✓", neither:"×"};
const verdict=passed=>passed?"Pass":"Fail";
const outcome=(a,b)=>a?(b?"both":"gain"):(b?"loss":"neither");
const rules={
  accepted:"The original checker reran dbt using the database in the submitted folder. This is the registered comparison.",
  independent:"The independent audit checked the delivered data and reran dbt from an empty database. This changes the question. The registered result stays fixed."
};

function index(runs,summary){
  const byId=new Map(runs.map(r=>[r.run_id,r]));
  if(byId.size!==144||runs.length!==144)throw Error("Expected 144 distinct projects");
  const rows=[];
  for(const service of ["green","yellow"])for(const rep of [1,2]){
    for(let i=0;i<months.length;i++){
      const dataset=service+"-2025-"+String(i+1).padStart(2,"0");
      const row={dataset,rep,label:title({dataset,rep})};
      for(const arm of conditions){
        const id=[rep,dataset,arm].join("-"), run=byId.get(id), first=run?.attempts?.[0];
        if(run?.slot?.id!==id||run.slot.dataset!==dataset||run.slot.condition!==arm||run.slot.rep!==rep ||
          run.scheduleSha256!==summary.scheduleSha256||first?.attempt!==1||
          Object.keys(rules).some(rule=>typeof first[rule]!=="boolean"))throw Error("Invalid receipt");
        row[arm]=first;
      }
      rows.push(row);
    }
  }
  for(const arm of conditions) for(const key of Object.keys(rules)){
    if(rows.filter(row=>row[arm][key]).length!==summary.conditions[arm].first[key])
      throw Error("The score does not match the receipts");
  }
  return rows;
}

function display(rows){
  const grid=$("#cells"), baseline=$("#baseline");
  const params=new URLSearchParams(location.hash.slice(1));
  baseline.value=params.get("against")==="general"?"general":"standard";
  let rule=params.get("rule")==="independent"?"independent":"accepted";
  let chosen=rows.findIndex(r=>r.dataset===params.get("dataset")&&r.rep===Number(params.get("rep")));
  const august=rows.findIndex(r=>r.dataset==="yellow-2025-08"&&r.rep===1);
  if(chosen<0)chosen=august;
  const keys=()=>({gain:"Guide only",loss:short[baseline.value]+" only",both:"Both passed",neither:"Neither passed"});
  const pair=r=>outcome(r.trace[rule],r[baseline.value][rule]);
  for(const [i,name] of months.entries()){
    const th=el("span",name,"month");th.style.setProperty("--c",i+2);
    grid.append(th);
  }
  for(const [i,name] of ["Green 1","Green 2","Yellow 1","Yellow 2"].entries()){
    const th=el("span",name,"service");th.style.setProperty("--r",i+2);
    grid.append(th);
  }
  const buttons=rows.map((r,i)=>{
    const b=el("button");b.type="button";
    b.style.setProperty("--r",Math.floor(i/12)+2);b.style.setProperty("--c",(i%12)+2);
    b.onclick=()=>select(i);
    b.addEventListener("keydown",ev=>{
      const small=matchMedia("(max-width:685px)").matches;
      const map=small?{ArrowRight:12,ArrowLeft:-12,ArrowDown:1,ArrowUp:-1}:
        {ArrowRight:1,ArrowLeft:-1,ArrowDown:12,ArrowUp:-12};
      const delta=map[ev.key];
      if(!delta)return;
      ev.preventDefault();
      const next=i+delta;
      if(!buttons[next]||(Math.abs(delta)===1&&Math.floor(next/12)!==Math.floor(i/12)))return;
      select(next);buttons[next].focus();
    });
    grid.append(b);return b;
  });
  function select(i){
    chosen=i;
    const r=rows[i], against=baseline.value;
    pressed(buttons,buttons[i]);
    buttons.forEach((b,j)=>b.tabIndex=j===i?0:-1);
    $("#selection").textContent=r.label;
    $("#details").replaceChildren(...["trace",against].map(condition=>{
      const record=r[condition], line=el("div");
      const query={dataset:r.dataset,rep:r.rep,condition,against,view:"checks"};
      line.append(link(names[condition]+" ↗",traceLink(query)),
        el("span","Original "+verdict(record.accepted)+" · Rebuild "+verdict(record.independent)));
      return line;
    }));
    const first=outcome(r.trace.accepted,r[against].accepted);
    const audit=outcome(r.trace.independent,r[against].independent);
    const resultText={
      gain:"only the guide passed",loss:"only "+(against==="standard"?"standard skills":"the checklist")+" passed",
      both:"both passed",neither:"both failed"
    };
    $("#result").textContent=first===audit?"Across both checks, "+resultText[first]+".":
        "On the original check, "+resultText[first]+". On the rebuild, "+resultText[audit]+".";
    history.replaceState(null,"","#"+new URLSearchParams({dataset:r.dataset,rep:r.rep,against,rule}));
  }
  function update(){
    const labels=keys(), arm=baseline.value;
    const totals={gain:0,loss:0,both:0,neither:0};
    for(const [i,r] of rows.entries()){
      const b=buttons[i], k=pair(r);
      totals[k]++;
      b.className=k;b.textContent=symbols[k];
      b.title=r.label+" · "+labels[k];b.setAttribute("aria-label",b.title);
    }
    const diff=totals.gain-totals.loss;
    const flip=rows.filter(r=>outcome(r.trace.accepted,r[arm].accepted)!==outcome(r.trace.independent,r[arm].independent)).length;
    $("#tally").textContent="Guide "+(totals.gain+totals.both)+"/48 · "+short[arm]+" "+(totals.loss+totals.both)+"/48";
    $("#contrast").textContent=(diff===0?"The totals tie.":Math.abs(diff)+(diff>0?" more":" fewer")+
      (Math.abs(diff)===1?" pass":" passes")+" with the guide.")+" Switching the check changes "+flip+" of the 48 pairs.";
    $("#legend").replaceChildren(...Object.entries(labels).map(([k,name])=>{
      const span=el("span"),key=el("i",symbols[k],"key "+k);
      key.setAttribute("aria-hidden","true");span.append(key,document.createTextNode(totals[k]+" "+name));return span;
    }));
    $("#how").textContent=rules[rule];
    const switches=$$("[data-rule]");pressed(switches,switches.find(b=>b.dataset.rule===rule));
    select(chosen);
  }
  $("#repeat").onclick=()=>select(chosen+(rows[chosen].rep===1?12:-12));
  $("#sample").onclick=()=>{
    baseline.value="standard";rule="accepted";chosen=august;update();
    buttons[chosen].focus();
  };
  baseline.onchange=update;
  for(const b of $$("[data-rule]"))b.onclick=()=>{rule=b.dataset.rule;update()};
  update();
  $("#status").hidden=true;$("#compare").hidden=false;
}

async function start(){
  const ready=await json(bundle+"index.json");
  if(!ready.complete){
    $("#status").textContent="This comparison opens after all 144 projects have been checked. The worked example is already available in the report.";
    return;
  }
  const [summary,receipts,execution]=await Promise.all([json(bundle+"summary.json"),json(bundle+"runs.json"),json(root+"execution.json")]);
  if(!summary.complete||!execution.complete||execution.initialWorkspaces!==144||summary.coverage.completeBlocks!==48||
    [summary,receipts,execution].some(data=>data.scheduleSha256!==ready.scheduleSha256))
    throw Error("Incomplete comparison");
  display(index(receipts.runs,summary));
}
start().catch(()=>{
  $("#status").textContent="The recorded comparison could not be verified. Open the complete edition from the local lab or GitHub Pages.";
});
