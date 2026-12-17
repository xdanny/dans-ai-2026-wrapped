import { archive, makeInspector } from "./inspect.mjs";
import { studyPlan, showResults, checkRebuild } from "./results.mjs";
import { renderProject } from "./project.mjs";
import { plan, showProposal } from "./plan.mjs";

const $ = q => document.querySelector(q);
const pounds = new Intl.NumberFormat("en-GB", {style:"currency", currency:"GBP"});
const money = pence => pounds.format(pence/100);
const show = (name, value) => $(name).textContent = value;
const node = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const button = (text, fn, cls) => {
  const b = node("button", text, cls);
  b.type="button"; b.onclick=fn;
  return b;
};
const select = (buttons, active) => buttons.forEach((b,i) => b.setAttribute("aria-pressed", i === active));
// A shared link can identify public commands and builds. Notes stay local.
function pointTo(section,params){
  history.replaceState(null,"","?"+new URLSearchParams(params)+"#"+section);
}
async function get(name, expected){
  const res = await fetch(new URL(name + ".json",import.meta.url));
  if(!res.ok) throw Error("Unavailable " + name);
  if(!expected)return res.json();
  const bytes=await res.arrayBuffer();
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  const hex=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
  if(hex!==expected)throw Error("Mismatched study file "+name);
  return JSON.parse(new TextDecoder().decode(bytes));
}


// Excerpts keep a little context on both sides of the actual cited string.
// The command inspector shows the complete published event and line number.
function excerpt(field,quote){
  const at=field.indexOf(quote);
  if(at<0)throw Error("Changed teacher citation");
  const end=at+quote.length;
  const start=Math.max(at-92,field.lastIndexOf("\n",at-1)+1);
  const newline=field.indexOf("\n",end);
  const stop=Math.min(end+92,newline===-1?field.length:newline);
  return [field.slice(start,at).trimStart(),node("mark",quote),field.slice(end,stop).trimEnd()];
}

const firstExample={"source-reconciliation":1,"dbt-coverage":2,"duckdb-results":2};
const searches={
  "lookup-coverage":"left join",
  "dbt-coverage":"run_results.json",
  "source-reconciliation":"balance_pence",
  "export-assurance":"read_parquet",
  "duckdb-results":"extract_statements",
  "aggregate-grain":"group by"
};

function examples(study,inspect) {
  const changes=study.proposal.decisions.changes.filter(c=>c.decision==="qualify");
  const teachers=new Map(study.teachers.map(t=>[t.run,t]));
  const params=new URLSearchParams(location.search);
  const feed=$("#citation"),box=$("#exercise");
  const rail=$(".lessons");
  const buttons=changes.map((change,i)=>{
    const b=button("",()=>lesson(i,firstExample[change.id]||0,true));
    b.dataset.lesson=i;
    b.append(node("span",i+1),change.title);
    return b;
  });
  rail.replaceChildren(...buttons);
  let running;
  function lesson(i,source=0,remember=false){
    running?.abort();
    select(buttons,i);
    const change=changes[i],refs=change.evidence;
    const search=searches[change.id];
    $("#find-retail").onclick=()=>inspect.searchBuilds(search);
    feed.replaceChildren(...refs.map(({run,line,field},j)=>{
      const option=node("option","Sol "+run.slice(-2)+" · line "+line+" · "+(field==="output"?"output":"command")+
        (refs.some((q,k)=>k!==j&&q.run===run&&q.line===line&&q.field===field)?" ("+(j+1)+")":""));
      option.value=String(j);
      return option;
    }));
    function choose(j,link=false){
      feed.value=String(j);
      const ref=refs[j],teacher=teachers.get(ref.run);
      if(link)pointTo("traces",{rule:change.id,source:j+1});
      const event=teacher.events.find(e=>e.line===ref.line);
      const field=ref.field==="action"?event.command:event.output;
      $("#fragment").replaceChildren(...excerpt(field,ref.quote));
      show("#origin","Taxi · "+(ref.field==="action"?"Command":"Output")+" excerpt · Exit "+event.exit);
      $("#inspect").onclick=()=>inspect.trace(ref.run,ref.line,{references:[ref]});
      $("#quail").onclick=()=>inspect.trace(ref.run,teacher.review.line,{review:true});
    }
    feed.onchange=()=>choose(Number(feed.value),true);
    choose(refs[source]?source:firstExample[change.id]||0,remember);
    show("#lesson-title",change.title);
    show("#lesson-body",change.source);
    show("#skill-rule",change.rule);
    show("#counterexample",change.test);
    $("#skill-step").open=false;
    $("#challenge").onclick=()=>inspect.info("council",change.id);
    box.replaceChildren(node("p",change.challenge));
    if(change.id==="source-reconciliation"){
      const result=node("p","For example, the shop sold "+money(study.cashbook[8][1])+" on 9 December. Use the invoice lines to check how far gross sales differ from net sales.");
      result.setAttribute("role","status");
      const action=button("Recalculate net sales in DuckDB",async()=>{
        const job=running=new AbortController();
        const timer=setTimeout(()=>job.abort(),90000);
        action.disabled=true;
        result.textContent="Loading DuckDB and the invoice lines in this browser…";
        let db;
        try{
          const {createDatabase,readCatalog}=await import("./sql/database.mjs");
          const catalog=await readCatalog($("script[data-catalog]").dataset.catalog,job.signal);
          const shop=catalog.find(d=>d.id==="retail");
          job.signal.throwIfAborted();
          db=createDatabase(shop);
          job.signal.addEventListener("abort",()=>db.stop(),{once:true});
          await db.ready;
          const comparison=shop.examples.find(q=>q.id==="reconcile");
          const {rows}=await db.run(comparison.try.sql);
          const [net,gross,gap]=rows[0].map(n=>Math.round(Number(n)*100));
          const day=study.cashbook[8];
          if(net!==day[3]||gross!==day[1]||gap!==day[2])throw Error("Totals differ");
          result.textContent="The invoice lines show "+money(gross)+" in sales and "+money(gap)+" in refunds. Net sales were "+money(net)+".";
          action.hidden=true;
        }catch{
          result.textContent="DuckDB could not complete the check. Retry or open the query in the editor.";
          action.disabled=false;
        }finally{
          clearTimeout(timer);
          if(!job.signal.aborted)db?.stop();
          if(running===job)running=null;
        }
      },"outline");
      const edit=node("a","Edit the reconciliation query ↗","link");
      edit.href="./sql/?dataset=retail&example=reconcile";
      box.append(result,action,edit);
    }
  }
  const picked=changes.findIndex(c=>c.id===params.get("rule"));
  lesson(Math.max(0,picked),Number(params.get("source"))-1);
}

function cashbook(days) {
  renderProject($("#reference-project"), archive);
  const chart=$("#days"), receipt=$("#receipt");
  const peak=Math.max(...days.flatMap(day=>day.slice(1,3)));
  function choose(i) {
    const [,gross,refund,net,balance]=days[i];
    select([...chart.children],i);
    receipt.replaceChildren(node("strong","Dec "+(i+1)));
    const values=node("div",undefined,"totals");
    for(const [label,amount] of [["Sales",gross],["Refunds",refund],["Net",net]]){
      const metric = node("div");
      metric.append(node("span",label),node("b",money(amount)));
      values.append(metric);
    }
    receipt.append(values,node("p",gross||refund ? "Cumulative net balance through December "+(i+1)+" reaches "+money(balance)+"." :
      "Quiet day with zero activity. Previous balance of "+money(balance)+" carries forward."));
    $("#ask").href = "./sql/?dataset=retail&example="+(gross||refund?"net":"quiet");
  }
  days.forEach(([,gross,refund],i)=>{
    const day=button("",()=>choose(i));
    day.setAttribute("aria-label","December "+(i+1)+", sales "+money(gross)+", refunds "+money(refund));
    const graph=node("span");
    for(const n of [gross,refund]){
      const pillar=node("i");
      pillar.style.height=n?"max(2px,"+(100*n/peak)+"%)":"0px";
      graph.append(pillar);
    }
    day.append(graph,node("b",i+1));
    day.onkeydown=e=>{
      if(!["ArrowLeft","ArrowRight"].includes(e.key))return;
      const j=(i+(e.key==="ArrowLeft"?days.length-1:1))%days.length;
      chart.children[j].focus();choose(j);e.preventDefault();
    };
    chart.append(day);
  });
  choose(8);
}

function runtime(study,inspect,runs) {
  const selectArm=$("#condition"),record=$("#launch-record");
  function paint() {
    const arm=selectArm.value, file=study.skills[arm], hosted=arm==="sol";
    const group=runs?.filter(r=>r.arm===arm);
    const effort=group?.[0]?.effort ?? (hosted?"high":"xhigh");
    const model=node("p",(hosted?"Hosted Sol":"Qwen4 on Splash")+" · "+effort+" · 500,000 tokens","configuration");
    const prompt=node("pre");prompt.setAttribute("aria-label","Start of the single-file prompt");
    if(file)prompt.append(node("mark",study.prefix));
    prompt.append(study.request.split(". Use ")[0]+". …");
    const path=node("p",file?study.mount:"No project skill","path");
    const verdict=node("p");
    if(file){
      const link=button("Read the "+arm+" SKILL.md · "+file.tokens+" tokens ↗",()=>inspect.info(arm),"link");
      record.replaceChildren(model,prompt,path,link);
      if(group){
        const n=group.filter(r=>r.activation?.sha256===file.sha256 && r.activation.httpStatus===200).length;
        verdict.textContent=n+" of "+group.length+" first requests matched the file and returned HTTP 200.";
      }
      verdict.append(node("code","SHA-256 "+file.sha256));
    }else{
      record.replaceChildren(model,prompt,path);
      verdict.textContent=hosted
        ? "I verified the launch settings and the absence of a project skill. The hosted request went directly to the provider."
        : group?group.filter(r=>!r.activation).length+" of "+group.length+" first requests contained no skill message."
          : "The launcher rejects any skill message in this condition.";
    }
    record.append(verdict);
  }
  selectArm.onchange=paint;
  paint();
}

function taxiExample(replay,inspect){
  const seconds=Math.round(replay.elapsed);
  const elapsed=Math.floor(seconds/60)+" min "+seconds%60+" s";
  $("#replay").replaceChildren(node("h3","Replaying the Taxi task with Qwen4"),
    node("p","I repeated the original prompt, inputs and three skills on Splash. Each skill matched the bytes in the first request. Qwen4 took "+elapsed+" at xhigh. An independent build passed "+replay.dbtTestsPassed+" dbt tests. All five tables and three query answers matched."),
    button("Inspect the prompt and verification record ↗",()=>inspect.info("replay"),"link"));
  const link=node("a","Query the original and replayed tables ↗","link");
  link.href="./sql/?dataset=taxi-august&example=compare";
  $("#replay").append(link);
}

async function start(){
  // The registration is shared by the interrupted cohort and the full restart.
  // Bind this edition to the complete set of approved reports and trace excerpts.
  const snapshot=$("script[data-study]").dataset.study;
  if(!snapshot)throw Error("Missing study checksum");
  const [shared,design]=await Promise.all([get("study",snapshot),get("plan",studyPlan)]);
  // Do not redirect a retired build link to a different attempt on the grid.
  const q=new URLSearchParams(location.search);
  const target=design.slots.find(s=>s.id===q.get("pair")&&s.arm!=="augmented");
  const invalidPair=(q.has("pair")||q.has("side"))&&(!target||q.has("teacher")||
    (q.has("side")&&!["augmented",target.arm].includes(q.get("side"))));
  if(invalidPair||q.has("round")||q.has("build")||
    ["pair","side","line","teacher","budget","plan"].some(k=>q.getAll(k).length>1)||
    (q.has("budget")&&q.get("budget")!=="15")||(q.has("plan")&&q.get("plan")!==studyPlan)){
    history.replaceState(null,"",location.pathname);
    $("#retired").hidden=false;
  }
  const evidence=name=>{
    const expected=shared.evidenceSha256?.[name];
    if(!expected)throw Error("Missing fingerprint for "+name);
    return get(name,expected);
  };
  const [results,delivery]=await Promise.all([evidence("results"),evidence("incremental")]);
  if(results.study.tracesSha256!==shared.evidenceSha256.traces||
    delivery.study.tracesSha256!==shared.evidenceSha256["incremental-traces"])throw Error("Trace data mismatch");
  const {base,decisions}=shared.proposal;
  const changes=decisions.changes.filter(c=>c.decision==="qualify");
  if(shared.plan!==studyPlan||decisions.digest!==design.packetSha256||changes.length!==6||
     decisions.changes.length!==9||results.study.task!=="single"||delivery.study.task!=="incremental")throw Error("Inconsistent inputs");
  const augmented=base+"\n"+changes.map(c=>"- "+c.rule+"\n").join("");
  const study={...shared,...results.study,augmented};
  const inspect=makeInspector(study,{node,button,get:evidence,follow:delivery.study});
  const runs=await showResults(study,inspect,{node,button,pointTo,results,delivery,design});
  const rebuildHash=$("script[data-rebuild]")?.dataset.rebuild;
  if(rebuildHash){
    try{
      const data=await get("rebuild",rebuildHash);
      study.markerCheck=checkRebuild(data,results.runs,shared.evidenceSha256.results);
      $("#all-timeouts").onclick=()=>inspect.timeouts(runs.filter(r=>r.exit===124).sort((a,b)=>a.sequence-b.sequence));
      $("#clean-note").hidden=false;
    }catch{
      $("#clean-note").replaceChildren("The separate directory check could not be verified. The chart uses the original grades.");
      $("#clean-note").hidden=false;
    }
  }
  examples(study,inspect);
  plan(study,inspect,{node,button});
  cashbook(study.cashbook);
  runtime(study,inspect,runs);
  taxiExample(study.taxi.replay,inspect);
  $("#verified").hidden=false;
  $("#load-status").hidden=true;
  function followLink(){
    const target=document.getElementById(location.hash.slice(1));
    if(!target)return;
    for(let d=target.closest("details");d;d=d.parentElement?.closest("details"))d.open=true;
    target.scrollIntoView();
  }
  addEventListener("hashchange",()=>{
    followLink();
    if(location.hash==="#notes"&&!$("#drawer").open)inspect.openLinkedCommand();
  });
  document.addEventListener("click",event=>{
    const anchor=event.target.closest('a[href^="#"]');
    if(anchor&&anchor.hash===location.hash){
      event.preventDefault();
      followLink();
    }
  });
  followLink();
  inspect.openLinkedCommand();
}
// A missing proposal should never hide the completed experiment.
if(typeof document!=="undefined"){
  const proposal=$("script[data-proposal]")?.dataset.proposal;
  if(proposal)get("follow-up",proposal).then(spec=>showProposal(spec,node)).catch(()=>{
    $("#proposal-download").hidden=true;
    const box=$("#scenario");
    box.replaceChildren(node("p","The draft schedule could not be verified."));
    box.hidden=false;
  });
}
if(typeof document!=="undefined") start().catch(e=>{
  $("#verified").hidden=true;
  const field=$("#load-status");
  field.hidden=false;
  field.textContent="The 15-minute build records could not be verified. Reload the page to retry.";
  console.error(e);
});
