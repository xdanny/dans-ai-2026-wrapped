import { archive, makeInspector } from "./inspect.mjs";

import { renderProject } from "./project.mjs";
import { plan } from "./plan.mjs";

export const studyPlan = "fa13b28a85ab676f05a4753bc6c8a38bdadbacce17322278a81e0a790132452a";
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
          const [{createDatabase},response]=await Promise.all([
            import("./sql/database.mjs"),
            fetch(new URL("./sql/catalog.json",import.meta.url),{signal:job.signal})
          ]);
          const shop=(await response.json()).find(d=>d.id==="retail");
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

function runtime(study,inspect) {
  const selectArm=$("#condition"),record=$("#launch-record");
  function paint() {
    const arm=selectArm.value, file=study.skills[arm], hosted=arm==="sol";
    const effort=hosted?"high":"xhigh";
    const model=node("p",(hosted?"Hosted Sol":"Qwen4 on Splash")+" · "+effort+" · 500,000 tokens","configuration");
    const prompt=node("pre");prompt.setAttribute("aria-label","Start of the single-file prompt");
    if(file)prompt.append(node("mark",study.prefix));
    prompt.append(study.request.split(". Use ")[0]+". …");
    const path=node("p",file?study.mount:"No project skill","path");
    const verdict=node("p");
    if(file){
      const link=button("Read the "+arm+" SKILL.md · "+file.tokens+" tokens ↗",()=>inspect.info(arm),"link");
      record.replaceChildren(model,prompt,path,link);
      verdict.append(node("code","SHA-256 "+file.sha256));
    }else{
      record.replaceChildren(model,prompt,path);
      verdict.textContent=hosted
        ? "The launcher checks the Sol settings and the absence of a project skill. The hosted request goes directly to the provider."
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
  // Retired links reused build IDs. Never point one at another submission.
  const link=new URL(location.href);
  if(link.searchParams.getAll("budget").some(value=>value!=="15") ||
    link.searchParams.getAll("plan").some(value=>value!==studyPlan)){
    history.replaceState(null,"",location.pathname);
    $("#retired").hidden=false;
  }
  const [shared,design]=await Promise.all([get("study"),get("plan",studyPlan)]);
  if(shared.state!=="pending" || shared.single?.task!=="single" || shared.changes?.task!=="incremental")
    throw Error("Unexpected study phase");
  const {base,decisions}=shared.proposal;
  const changes=decisions.changes.filter(c=>c.decision==="qualify");
  if(shared.plan!==studyPlan||decisions.digest!==design.packetSha256||changes.length!==6||
     decisions.changes.length!==9)throw Error("Inconsistent inputs");
  const augmented=base+"\n"+changes.map(c=>"- "+c.rule+"\n").join("");
  const study={...shared,...shared.single,augmented};
  const inspect=makeInspector(study,{node,button,follow:shared.changes});
  examples(study,inspect);
  plan(study,inspect,{node,button});
  cashbook(study.cashbook);
  runtime(study,inspect);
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
if(typeof document!=="undefined") start().catch(e=>{
  $("#verified").hidden=true;
  const field=$("#load-status");
  field.hidden=false;
  field.textContent="The study plan and Taxi traces could not be verified. Reload the page to retry.";
  console.error(e);
});
