// The grader evaluates the projects offline. The browser checks the records
// against the frozen analysis, then pairs builds by input file and run.
import {samples, steps} from "./sql/analyst.mjs";
export const studyPlan="fa13b28a85ab676f05a4753bc6c8a38bdadbacce17322278a81e0a790132452a";
const $ = q=>document.querySelector(q);
export const names = {alone:"Qwen4 alone",base:"Qwen4 + base skill",augmented:"Qwen4 + augmented skill",sol:"Headless Sol"};
const conditions = Object.keys(names);
const comparisons = {alone:"Qwen4 alone",base:"Base skill",sol:"Sol"};
const sampleName=id=>"Sample "+id.at(-1).toUpperCase();
const submitted = v=>v.intact===true && v.submitted?.pass===true && v.exports?.pass===true;
const maskOf = runs=>runs.reduce((m,r,i)=>r.pass ? m|(1<<i):m,0);
const insist = ok=>{if(!ok)throw Error("Incomplete or inconsistent results")};
// The grader compares every row. The browser independently checks
// the arithmetic, row counts, test outcomes and requirements per task.
function tableChecks(result,reference,queries=true){
  if(typeof result?.pass!=="boolean")return false;
  if(result.error)return !result.pass;
  if(!result.tables||Object.keys(result.tables).length!==4)return false;
  const matches=(part,n)=>{
    insist(typeof part?.pass==="boolean");
    if(part.pass&&reference)insist(part.rowsRead===n&&!part.error);
    return part.pass;
  };
  const expected=reference?.tables??result.tables;
  const tables=Object.entries(expected).map(([name,n])=>matches(result.tables[name],n));
  if(queries){
    if(result.answers?.length!==3)return false;
    tables.push(...result.answers.map((part,i)=>matches(part,reference?.queries[i])));
  }
  return result.pass===tables.every(Boolean);
}

function rebuildMatches(s,reference){
  if(s?.error)return !s.pass&&["link","changed_inputs","missing_project"].includes(s.error);
  if(!s||!tableChecks(s.database,reference)||!Number.isInteger(s.exit)||typeof s.build?.pass!=="boolean")return false;
  if(s.build.pass!==(s.build.models>0&&s.build.tests>=2&&s.build.allPassed===true))return false;
  return s.pass===(s.exit===0&&s.build.pass&&s.database.pass);
}

function gradeMatches(v,panel,incremental){
  if(v.error==="link")return v.pass===false&&!v.stages&&!v.clean;
  const ref=incremental?panel.steps.initial:panel;
  if(typeof v.intact!=="boolean"||!tableChecks(v.submitted,ref)||!tableChecks(v.exports,ref,false))return false;
  if(!incremental){
    if(v.stages||!rebuildMatches(v.clean,ref))return false;
    const pass=submitted(v)&&v.clean.pass;
    return v.pass===pass && (pass ? rebuildMatches(v.portability) : v.portability===null);
  }
  if("clean" in v||"portability" in v||!v.stages||Object.keys(v.stages).some(k=>!Object.hasOwn(steps,k)))return false;
  let interrupted=false,pass=submitted(v);
  for(const key of Object.keys(steps)){
    const s=v.stages[key];
    if(interrupted){if(s)return false;continue}
    if(!rebuildMatches(s,panel.steps[key]))return false;
    if(s.error)interrupted=true;
    pass=pass&&s.pass;
  }
  return v.pass===pass;
}

function checkTokens(r){
  const u=r.usage;
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  if(u===null){
    insist(!r.localRequests&&r.exit!==0);
    return;
  }
  insist(count(u.input)&&count(u.cached)&&count(u.output)&&u.input>=u.cached);
  insist(u.reasoning===null||(count(u.reasoning)&&u.reasoning<=u.output));
  if(r.arm==="sol"){
    insist(u.source==="codex");
    return;
  }
  insist(["codex+splash","splash"].includes(u.source));
  if(u.source==="splash")insist(u.reasoning===null);
  for(const key of ["input","cached","output"]){
    insist(r.localRequests.every(q=>count(q[key])&&q.cached<=q.input));
    insist(r.localRequests.reduce((n,q)=>n+q[key],0)===u[key]);
  }
}

export function pairsFor(left,right,round,wasm) {
  insist(left.length===4&&right.length===4&&[1,2,3].includes(round));
  const counts={win:0,loss:0,both:0,neither:0,winTwice:0,lossTwice:0};
  const items=[];
  left.forEach((g,i)=>{
    const r=right[i];
    insist(g.rep===r.rep&&g.panel===r.panel&&g.rep===i%2+1);
    insist(typeof g.pass==="boolean"&&typeof r.pass==="boolean");
    if(i>0)insist((g.panel===left[i-1].panel)===(g.rep===2));
    if(!(round&g.rep))return;
    const type=g.pass?(r.pass?"both":"win"):(r.pass?"loss":"neither");
    counts[type]++;
    if(round===3&&g.rep===2&&(type==="win"||type==="loss")&&items.at(-1).type===type)counts[type+"Twice"]++;
    items.push({g,r,type,index:i});
  });
  if(wasm){
    const bits=wasm(maskOf(left),maskOf(right),round);
    Object.values(counts).forEach((value,i)=>insist(((bits>>>(i*3))&7)===value));
  }
  return {...counts,items};
}

export function indexResults(info,{scores,runs,setup},design){
  const digest = s=>typeof s==="string"&&/^[0-9a-f]{64}$/.test(s);
  const task=info.task,incremental=task==="incremental";
  insist(incremental||task==="single");
  const panels=incremental?["2011-12-c","2011-12-d"]:["2011-12-a","2011-12-b"];
  const slots=design.slots.filter(s=>s.task===task);
  insist(design.slots.length===32&&slots.length===16&&design.study==="taxi-transfer-v2");
  insist(info.plan===studyPlan&&scores.planSha256===studyPlan&&setup.planSha256===studyPlan);
  insist(design.primary.join()==="augmented,base"&&design.panels[task].join()===panels.join());
  insist(setup.context===500000&&setup.autoCompact===425000&&setup.codex==="codex-cli 0.177.4"&&setup.splash==="1.8.0");
  insist(design.rebuildSeconds===60&&design.budgetSeconds===900&&info.budgetSeconds===900&&setup.budgetSeconds===900);
  insist(!("checkpointSeconds" in setup)&&!("parentPlan" in info)&&!("fiveModels" in info));
  insist(runs.length===16&&info.order.length===16&&Object.keys(info.panels).length===2);
  insist(panels.every(k=>info.panels[k]?.rows>0&&info.panels[k].start==="2011-12-01"&&info.panels[k].end==="2011-12-09"));
  insist(design.skillTokens.base===344&&design.skillTokens.augmented===593);
  for(const arm of conditions){
    insist(setup.models[arm]===design.models[arm]&&info.prompts[arm]===design.requestHashes[task][arm]);
    if(design.skillSha256[arm]){
      insist(setup.tokens[arm]===design.skillTokens[arm]&&setup.bodyTokens[arm]===design.bodyTokens[arm]);
    }
  }
  const byID=new Map();
  for(const [i,r] of runs.entries()){
    insist(!byID.has(r.id)&&r.id===info.order[i]&&r.id===[r.rep,r.panel,r.arm].join("-"));
    insist(Object.entries(slots[i]).every(([k,n])=>r[k]===n));
    insist(r.promptSha256===info.prompts[r.arm]&&r.planSha256===studyPlan);
    for(const key of ["projectSha256","eventsSha256","activationSha256","receiptSha256"])insist(digest(r[key]));
    insist(r.effort===(r.arm==="sol"?"high":"xhigh")&&setup.effort[r.arm]===r.effort);
    if(r.arm==="sol")insist(r.localRequests===null);
    else insist(r.localRequests?.length&&r.localRequests.every((q,i,list)=>q.effort==="xhigh"&&q.input<setup.autoCompact&&
      Number.isInteger(q.seconds)&&q.seconds>=0&&q.seconds<=Math.ceil(r.elapsed)+1&&
      (q.cancelled===false||(q.cancelled===true&&i===list.length-1&&r.exit===124))));
    checkTokens(r);
    if(r.arm==="base"||r.arm==="augmented"){
      const a=r.activation;
      insist(a?.name==="dbt-duckdb"&&a.loaded===true&&a.tokens===setup.tokens[r.arm]&&a.httpStatus===200);
      insist(digest(a.sha256)&&a.sha256===design.skillSha256[r.arm]);
    }else insist(r.activation===null);
    insist(gradeMatches(r.verdict,info.panels[r.panel],incremental)&&r.verdict.pass===r.pass);
    insist(!("checkpoint" in r)&&r.elapsed<=910&&(r.exit!==124||r.elapsed>=900));
    insist(Number.isFinite(r.elapsed)&&r.elapsed>0&&Number.isInteger(r.exit)&&Number.isSafeInteger(r.commands)&&r.commands>=0);
    byID.set(r.id,r);
  }
  const arms={};
  for(const key of conditions){
    const arm=panels.flatMap(k=>[1,2].map(n=>byID.get(n+"-"+k+"-"+key)));
    const group=scores.groups[key];
    insist(arm.every(Boolean)&&group.n===4&&arm.filter(r=>r.pass).length===group.passed);
    insist(arm.every((r,i)=>i%2===0||r.position+arm[i-1].position===5));
    insist(arm.filter(r=>submitted(r.verdict)).length===group.submitted);
    if(incremental){
      for(const stage of Object.keys(steps))insist(arm.filter(r=>r.verdict.stages?.[stage]?.pass).length===group.stages[stage]);
    }else insist(arm.filter(r=>r.verdict.portability?.pass).length===group.portable);
    for(const rep of [1,2])insist(arm.filter(r=>r.rep===rep&&r.pass).length===group.byRep[rep-1]);
    insist(arm.filter((r,i)=>i%2===0&&r.pass!==arm[i+1].pass).length===group.flips);
    insist(arm.filter((r,i)=>i%2===0&&r.pass&&arm[i+1].pass).length===group.twice);
    insist(arm.filter(r=>r.exit===124).length===group.timeouts);
    insist(arm.filter(r=>r.exit===0&&r.pass).length===group.normalPasses);
    insist(arm.reduce((n,r)=>n+r.commands,0)===group.commands);
    insist(workload(arm).elapsed===group.medianSeconds);
    arms[key]=arm;
  }
  for(const key of Object.keys(comparisons)){
    const expected=scores.augmentedVersus[key];
    const p=pairsFor(arms.augmented,arms[key],3);
    insist(expected.n===4&&expected.wins===p.win&&expected.losses===p.loss);
    insist(expected.both===p.both&&expected.neither===p.neither&&expected.deltaPp===25*(p.win-p.loss));
  }
  return arms;
}

// This sensitivity check changes one copy rule. It has no path back to a
// registered verdict, the paired counts, the cost model or the retail traces.
export function checkRebuild(data,runs,resultHash){
  insist(data.planSha256===studyPlan&&data.resultsSha256===resultHash);
  insist(data.runs.length===16&&runs.length===16);
  const changes=[];
  for(const [i,row] of data.runs.entries()){
    const r=runs[i],v=r.verdict;
    insist(row.id===r.id&&row.projectSha256===r.projectSha256&&row.sequence===r.sequence);
    insist(row.official===r.pass&&row.initialFiles===submitted(v));
    insist(row.withMarker===(row.initialFiles&&row.exit===0&&row.models>0&&row.tests>=2&&row.allPassed&&row.tablesAndQueries));
    if(!row.marker){
      insist(row.isolation===undefined&&row.official===row.withMarker);
      continue;
    }
    insist(!row.official&&row.withMarker&&!v.clean.pass&&v.clean.exit===1&&row.isolation.length===2);
    for(const [i,check] of row.isolation.entries()){
      const present=i===1;
      insist(check.emptyDirectory===present&&check.testCount===row.tests&&check.exit===(present?0:1));
      insist(check.allPassed===present&&check.tables===present&&check.exports===present);
    }
    changes.push(row.sequence);
  }
  insist(changes.join(",")==="19,25,26");
  return data.runs;
}

function reason(r){
  const v=r.verdict;
  const clues=[];
  if(v.error==="link")return "The project contained a symbolic link.";
  if(!v.intact)clues.push("An original file changed");
  if(v.submitted?.pass&&!r.pass)clues.push("The initial tables and three query answers matched");
  if(v.stages){
    if(r.pass)return "The submitted files and all four dbt builds passed.";
    const key=Object.keys(steps).find(k=>!v.stages[k]?.pass);
    if(key){
      const check=v.stages[key];
      const mismatch=Object.entries(check?.database?.tables||{}).filter(([,t])=>!t.pass).map(([name])=>name);
      const why=check?.error?check.error.replaceAll("_"," "):check?.exit===124?"dbt ran out of time":
        check?.exit!==0?"dbt returned an error":check.build.error?"the dbt test report was missing or unreadable":
        !check.build.pass?"dbt tests failed or were missing":check.database.error?check.database.error.replaceAll("_"," "):
        mismatch.length?"the check failed for "+mismatch.join(", "):"the database differed";
      clues.push("At the "+steps[key].toLowerCase()+" step, "+why);
    }
  }
  for(const [label,o] of [["database",v.submitted],["export",v.exports]]){
    if(!o||o.pass)continue;
    if(label==="export"&&Object.values(o.tables||{}).filter(t=>t.error==="missing_export").length===4){
      clues.push("All four required Parquet exports were missing");
      continue;
    }
    const tables=Object.keys(o.tables||{}).filter(k=>!o.tables[k].pass);
    const bad=Object.keys(o.answers||{}).filter(i=>!o.answers[i].pass).map(i=>+i+1);
    if(o.error)clues.push(o.error.replaceAll("_"," "));
    if(tables.length)clues.push(label+" check failed for "+tables.join(", "));
    if(bad.length)clues.push((bad.length===1?"query ":"queries ")+new Intl.ListFormat("en").format(bad.map(String))+" failed");
    if(!o.error&&!tables.length&&!bad.length)clues.push(label+" check failed");
  }
  const c=v.clean;
  if(c&&!c.pass)clues.push(c.error==="missing_project"?"The dbt project files were incomplete":
    c.error?c.error.replaceAll("_"," "):c.exit===124?"The clean rebuild timed out":
    c.exit!==0?"The clean dbt build failed":
    c.build?.error?"The dbt test report was missing or unreadable":
    c.build?.tests<2?"The clean build ran "+c.build.tests+" of the two required tests":
    !c.build?.pass?"The dbt tests failed":c.database?.error?c.database.error.replaceAll("_"," "):"The rebuilt answers differed");
  if(r.pass)return "The tables, exports and offline rebuild passed. The separate 18-line check "+(v.portability.pass?"passed.":"failed.");
  if(!clues.length)return "The project failed a required check. Open the grade for details.";
  return clues.map(text=>text[0].toUpperCase()+text.slice(1)+".").join(" ");
}

async function counter(){
  try{
    const response=await fetch(new URL("compare.wasm",import.meta.url));
    if(response.ok)return (await WebAssembly.instantiate(await response.arrayBuffer())).instance.exports.compare;
  }catch{ /* The same counts are available in JavaScript. */ }
  return null;
}

// Subtract cached input per build before taking the median. The medians
// of the component counts need not come from the same two builds.
export function workload(runs){
  const median=values=>{
    if(values.some(v=>v==null))return null;
    values.sort((a,b)=>a-b);
    const n=values.length;
    return (values[(n-1)>>1]+values[n>>1])/2;
  };
  insist(runs.length===1||runs.length===4);
  const metrics={
    elapsed:r=>r.elapsed,output:r=>r.usage?.output,
    uncached:r=>r.usage?r.usage.input-r.usage.cached:null,
    input:r=>r.usage?.input,cached:r=>r.usage?.cached,
    reasoning:r=>r.usage?.reasoning,commands:r=>r.commands
  };
  return Object.fromEntries(Object.entries(metrics).map(([field,get])=>[field,median(runs.map(get))]));
}

function showUsage(studies,minutes,summaryTable,updateCost,{inspect,button}){
  const sample=$("#sample"),against=$("#against");
  $("#usage-title").textContent="Time and tokens · "+minutes+" min limit";
  const number=new Intl.NumberFormat("en-GB",{maximumFractionDigits:1});
  const format=(v,delta=false)=>{
    if(v==null)return "—";
    if(Math.abs(v)<0.05)return "0";
    return (v<0?"−":delta&&v>0?"+":"")+number.format(Math.abs(v));
  };
  function draw(){
    const aggregate=["all","second"].includes(sample.value);
    const study=studies[sample.value==="second"||Number(sample.value)>=4?1:0];
    const arms=study.arms;
    const subset=key=>aggregate?arms[key]:[arms[key][Number(sample.value)%4]];
    const values=Object.fromEntries(conditions.map(key=>[key,workload(subset(key))]));
    const baseline=against.value;
    const compare=(key,metric)=>{
      const current=values[key][metric],reference=values[baseline]?.[metric];
      if(!baseline)return format(current);
      if(current==null||reference==null)return "—";
      return format(current-reference,true);
    };
    summaryTable($("#costs"),["Seconds","Output tokens","Uncached input"],(_,runs)=>
      ["elapsed","output","uncached"].map(field=>compare(runs[0].arm,field)));
    summaryTable($("#token-counts"),["All input","Cached input","Reasoning","Commands"],(_,runs)=>
      ["input","cached","reasoning","commands"].map(field=>format(values[runs[0].arm][field])));
    const focus=aggregate?"Each median includes all four attempts, including failures and timeouts.":
      "Each row shows one attempt on the same file and run number.";
    const delta=baseline?" Differences are relative to "+(aggregate?"the median for ":"")+names[baseline]+". A minus sign means less time or fewer tokens.":
      " Uncached input excludes tokens the runtime reused.";
    const selected=conditions.flatMap(subset), measured=selected.filter(r=>r.usage?.source==="codex+splash").length;
    const missing=subset("sol").filter(r=>!r.usage).length;
    const coverage=missing?" A dash means Sol’s token counts were unavailable for "+missing+" of "+subset("sol").length+" attempts.":"";
    $("#cost-note").textContent=study.name+". "+focus+delta+coverage+" Time includes tool calls.";
    const timedOut=selected.filter(r=>r.exit===124).sort((a,b)=>a.sequence-b.sequence);
    if(timedOut.length){
      const label=timedOut.length===1?"Inspect the timed-out build":"Inspect the "+timedOut.length+" timed-out builds";
      const link=button(label,()=>inspect.timeouts(timedOut),"inline-link");
      link.setAttribute("aria-haspopup","dialog");
      $("#cost-note").append(" ",link);
    }
    updateCost(study);
    const fallback=selected.filter(r=>r.usage?.source==="splash").length;
    $("#token-source").textContent="This table shows absolute counts. "+
      (missing?"Codex omitted token counts for "+missing+" of "+subset("sol").length+" Sol attempts. ":"Codex reported Sol’s usage. ")+
      (measured?"Codex and Splash agreed on the input, cached input and output totals for "+measured+" Qwen4 "+(measured===1?"build. ":"builds. "):"")+
      (fallback?"For "+fallback+" local "+(fallback===1?"build":"builds")+", I summed the Splash requests, including cancelled requests. Codex had no final reasoning count. ":"")+
      (selected.some(r=>r.usage?.reasoning==null)?"A dash marks an unavailable count or a median with missing data.":"");
    $("#costs table").setAttribute("aria-label",minutes+"-minute batch · "+sample.selectedOptions[0].textContent+" · "+against.selectedOptions[0].textContent);
    for (const [i,row] of Array.from($("#costs tbody").rows).entries()){
      if(conditions[i]===baseline)row.classList.add("reference");
    }
  }
  sample.onchange=against.onchange=draw;
  draw();
  $("#usage").hidden=false;
}

// Pool all four attempts for each condition. Charge the base preparation to
// either skilled version, and teacher and review work only to the revision.
export function estimate(arms,setup,rates){
  const cost=u=>((u.input-u.cached)*rates.uncached+u.cached*rates.cached+u.output*rates.output)/1e6;
  const sum=(rows,value)=>rows.reduce((n,r)=>n+value(r),0);
  const extra=rates.review+(rates.reuse?0:sum(Object.values(setup.teachers),cost));
  const fixed=rates.prep+extra;
  const local=key=>sum(arms[key],r=>r.elapsed)*rates.hour/3600;
  const passes=key=>arms[key].filter(r=>r.pass).length;
  function perPass(key,charge){
    return passes(key)?(local(key)+charge*arms[key].length/rates.uses)/passes(key):null;
  }
  const sol=passes("sol")&&arms.sol.every(r=>r.usage)
    ?sum(arms.sol,r=>cost(r.usage))/passes("sol"):null;
  // Strict saving, measured in attempts. An exact tie still needs one more
  // attempt. Ignore roundoff around integer ratios such as 0.6 / 0.2.
  const margin=sol===null?0:(sol*passes("augmented")-local("augmented"))/arms.augmented.length;
  const ratio=margin>0?fixed/margin:null;
  const near=ratio===null?null:Math.round(ratio);
  const whole=ratio===null?null:Math.abs(ratio-near)<=4*Number.EPSILON*ratio?near:Math.floor(ratio);
  return {
    fixed,alone:perPass("alone",0),base:perPass("base",rates.prep),
    augmented:perPass("augmented",fixed),sol,
    firstSaving:whole===null?null:whole+1
  };
}

function economics(setup,node){
  let arms;
  const form=$("#rates"),result=$("#estimate");
  const count=n=>n.toLocaleString("en-GB");
  const teachers=Object.values(setup.teachers);
  const total=key=>count(teachers.reduce((n,r)=>n+r[key],0));
  const minutes=group=>{
    const n=group.filter(r=>r.pass).length;
    return n?(group.reduce((sum,r)=>sum+r.elapsed,0)/60/n).toFixed(1)+" min":"no passes";
  };
  $("#setup-usage").textContent="The ten Sol teachers used "+total("input")+" input tokens ("+total("cached")+" cached) and "+total("output")+" output tokens. Enter the cost of preparing the base skill and the additional cost of extracting and reviewing the six changes.";
  const money=n=>n.toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:5});
  function draw(){
    const rates={reuse:form.elements.reuse.checked};
    for (const key of ["uncached","cached","output","hour","uses","prep","review"]) {
      const field=form.elements[key];
      if(!field.validity.valid||(key==="uses"&&!Number.isSafeInteger(field.valueAsNumber))){
        result.textContent="Enter a rate for each field and a whole number of builds. Values stay in this tab.";
        return;
      }
      rates[key]=field.valueAsNumber;
    }
    const {fixed,alone,base,augmented,sol,firstSaving}=estimate(arms,setup,rates);
    if([fixed,alone,base,augmented,sol].some(n=>n!=null&&!Number.isFinite(n))){
      result.textContent="Use smaller values for the rates.";
      return;
    }
    const fmt=n=>n==null?"No passes":money(n);
    const list=node("dl");
    for(const [label,cost] of [["Augmented skill setup",fixed],["Qwen4 alone per pass",alone],["Qwen4 + base per pass",base],["Qwen4 + augmented per pass",augmented],["Sol per pass",sol]]){
      const missing=label==="Sol per pass"&&arms.sol.some(r=>!r.usage);
      list.append(node("dt",label),node("dd",missing?(arms.sol.some(r=>r.pass)?"Missing usage":"No passes, missing usage"):fmt(cost)));
    }
    result.replaceChildren(list);
    if(augmented==null)return;
    const compare=(value,other)=>{
      if(value==null)return;
      const gap=augmented-value;
      const summary=money(augmented)===money(value)?"costs the same per pass as "+other+" at the displayed precision.":
        "costs "+(Math.abs(gap)<0.00001?"under 0.00001":money(Math.abs(gap)))+(gap<0?" less":" more")+" per pass than "+other+".";
      result.append(node("small","Qwen4 with the augmented skill "+summary));
    };
    compare(alone,"Qwen4 alone");
    compare(base,"Qwen4 with the base skill");
    compare(sol,"Sol");
    if(sol!=null&&fixed>0&&(firstSaving===null||Number.isSafeInteger(firstSaving))){
      result.append(node("small",firstSaving===null
        ?"Mac time alone costs at least as much per pass as Sol at these rates."
        :"At these rates, the augmented skill first costs less per pass than Sol after "+count(firstSaving)+(firstSaving===1?" attempt.":" attempts.")));
    }
  }
  form.onsubmit=event=>event.preventDefault();
  form.oninput=draw;
  form.onreset=()=>requestAnimationFrame(draw);
  return study=>{
    arms=study.arms;
    $("#cost-study").textContent=" · "+study.name;
    $("#cost-evidence").textContent=study.name+" · Counting all four attempts, Qwen4 used "+minutes(arms.alone)+
      " of Mac time per pass alone, "+minutes(arms.base)+" with the base skill and "+minutes(arms.augmented)+
      " with the augmented skill. Savings against Sol depend on your rates and how often you reuse the skill.";
    draw();
  };
}

export async function showResults(study,inspect,{node,button,pointTo,results,delivery,design}) {
  const rust=await counter();
  const {scores}=results;
  const arms=indexResults(study,results,design);
  const extra=delivery.study;
  const nextArms=indexResults(extra,delivery,design);
  const studies=[
    {name:"Single file",data:study,scores,arms},
    {name:"Incremental",data:extra,scores:delivery.scores,arms:nextArms}
  ];
  const runs=[...results.runs,...delivery.runs];
  insist(new Set(runs.map(r=>r.id)).size===32);
  const minutes=study.budgetSeconds/60;
  const hash=async text=>{
    const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
  };
  for(const [arm,body] of [["base",study.proposal.base],["augmented",study.augmented]]){
    insist(study.skills[arm].sha256===design.skillSha256[arm]&&study.skills[arm].tokens===design.skillTokens[arm]);
    insist(await hash(body)===design.skillSha256[arm]);
  }
  for(const {data,arms} of studies){
    const assigned=await hash(data.request),invoked=await hash(study.prefix+data.request);
    for(const r of Object.values(arms).flat()){
      insist(r.promptSha256===(r.activation?invoked:assigned));
      insist(r.arm==="sol"?r.localRequests===null:r.localRequests?.length>0);
    }
  }
  const opponent=$("#opponent"), grid=$("#grid");
  $("#chart-label").textContent="Passing projects by assignment";
  $("#pairs h3").textContent="Matched attempts · "+minutes+" min limit";
  inspect.register(runs);
  const delivered=runs.filter(r=>r.activation?.loaded).length;
  const proof=$("#delivery");
  proof.textContent="Verify "+delivered+" runtime skill loads ↗";
  proof.hidden=false;
  $("#find-retail").hidden=false;
  $("#pairs").hidden=false;

  function summaryTable(root,heads,columns,study=studies[0]){
    const table=node("table"), head=table.createTHead().insertRow();
    for(const title of ["Condition",...heads]){
      const cell=node("th",title);cell.scope="col";head.append(cell);
    }
    const body=table.createTBody();
    for(const [key,name] of Object.entries(names)){
      const row=body.insertRow(), label=node("th",name);
      label.scope="row";row.append(label);
      columns(study.scores.groups[key],study.arms[key]).forEach((value,i)=>{
        const cell=row.insertCell();
        cell.dataset.column=heads[i];
        cell.textContent=value;
      });
    }
    root.replaceChildren(table);
  }
  showUsage(studies,minutes,summaryTable,economics(study.setupUsage,node),{inspect,button});
  summaryTable($("#stages"),["Submitted",...Object.values(steps),"All checks"],s=>[
    s.submitted,...Object.keys(steps).map(k=>s.stages[k]),s.passed
  ].map(n=>n+" / 4"),studies[1]);
  summaryTable($("#portability"),["Passed","Failed","Skipped"],s=>[
    s.portable+" / 4",(s.passed-s.portable)+" / 4",(4-s.passed)+" / 4"
  ]);
  for(const [i,s] of studies.entries()){
    summaryTable($(i?"#timing-changes":"#timing"),["Passed twice","Timeouts","Passed at timeout","Commands","Median time"],(g,rows)=>[
      g.twice+" / 2",g.timeouts+" / 4",g.timeouts?rows.filter(r=>r.exit===124&&r.pass).length+" / "+g.timeouts:"—",g.commands.toLocaleString("en-GB"),g.medianSeconds.toFixed(1)+" s"
    ],s);
  }

  function buildPanel(r){
    const section=node("section");
    const line=node("div",undefined,"heading");
    const status=button("",()=>inspect.grade(r.id),"grade-button");
    const grade=r.pass?"Passed":"Failed";
    status.append(node("strong",grade,r.pass?"positive":"negative"));
    status.setAttribute("aria-label",grade+" · Inspect checks for "+names[r.arm]);
    status.setAttribute("aria-haspopup","dialog");
    line.append(node("b",names[r.arm]),status);
    section.append(line);
    if(r.activation){
      const loaded=node("div",undefined,"activation");
      loaded.append(node("code","$"+r.activation.name)," loaded · "+r.activation.tokens+" tokens · ",node("span","SHA-256 matched"));
      loaded.title="SHA-256 "+r.activation.sha256;
      section.append(loaded);
    }
    const meta=node("div",undefined,"meta");
    const time=r.elapsed.toFixed(1)+" s"+(r.exit===124?" · Timed out":r.exit!==0?" · Exit "+r.exit:"");
    const trace=button(r.commands+(r.commands===1?" command":" commands")+" ↗",()=>inspect.trace(r.id),"link");
    trace.setAttribute("aria-haspopup","dialog");
    trace.setAttribute("aria-label",trace.textContent+" · "+names[r.arm]);
    meta.append(node("span",time),trace);
    const models=study.browserModels?.[r.id];
    if(models?.length){
      const link=node("a","Run SQL ↗","link submitted-query");
      const table=models.includes("cashbook")?"cashbook":models[0];
      const pair=[r.rep,r.panel,opponent.value].join("-");
      link.href="./sql/?"+new URLSearchParams({dataset:samples[r.panel],model:table,pair,side:r.arm,build:r.id});
      link.setAttribute("aria-label","Run "+names[r.arm]+"’s submitted "+table+" query in DuckDB");
      meta.append(link);
    }
    section.append(node("p",reason(r)),meta);
    return section;
  }

  const params=new URLSearchParams(location.search);
  const linked=runs.find(r=>r.id===params.get("pair")&&r.arm!=="augmented");
  opponent.value=linked?.arm||"base";
  const all=Object.fromEntries(conditions.map(key=>[key,[...arms[key],...nextArms[key]]]));
  let choice=linked?all[linked.arm].indexOf(linked):0;
  let active=linked&&params.get("side")==="augmented"?"augmented":opponent.value;

  function select(index,arm,remember=true){
    choice=index;active=arm;
    if(arm!=="augmented")opponent.value=arm;
    const other=opponent.value;
    const selectedStudy=studies[index<4?0:1];
    const {arms,data}=selectedStudy;
    const cmp=pairsFor(arms.augmented,arms[other],3,rust);
    const {g,r}=cmp.items[index%4];
    if(remember)pointTo("pairs",arm==="augmented"?{pair:r.id,side:arm}:{pair:r.id});
    for(const cell of grid.querySelectorAll("button")){
      const sameRow=Number(cell.dataset.index)===index;
      const selected=sameRow&&cell.dataset.arm===arm;
      cell.toggleAttribute("data-paired",sameRow&&[other,"augmented"].includes(cell.dataset.arm));
      cell.setAttribute("aria-pressed",selected);
      cell.tabIndex=selected?0:-1;
    }
    const match=cmp.both+cmp.neither;
    $("#pair-story").textContent=selectedStudy.name+" · The two conditions agreed on "+match+" of "+cmp.items.length+" matching runs. Each pair uses the same input and attempt number.";
    const labels={win:"Augmented only",loss:comparisons[other]+" only",both:"Both passed",neither:"Both failed"};
    $("#key").replaceChildren(...Object.entries(labels).map(([k,s])=>{
      const entry=node("span");
      entry.append(node("b",cmp[k],k),node("span",s));
      return entry;
    }));
    const repeat=$("#repeat-pattern");
    {
      const changed=cmp.items.filter((p,i)=>i%2===0&&p.type!==cmp.items[i+1].type).length;
      repeat.textContent=changed===0?"Both conditions repeated their first result on each sample.":changed===2?"At least one grade changed on each sample.":"The results changed on one of the two samples.";
      if(cmp.winTwice||cmp.lossTwice){
        for(const [i,pair] of cmp.items.entries()){
          if(i%2!==0||pair.type!==cmp.items[i+1].type||!["win","loss"].includes(pair.type))continue;
          const augmented="Qwen4 with the augmented skill";
          const [winner,loser]=pair.type==="win"?[augmented,names[other]]:[names[other],augmented];
          repeat.append(" On "+sampleName(pair.g.panel)+", "+winner+" passed both times and "+loser+" failed both times.");
        }
      }
    }
    const {rows}=data.panels[g.panel];
    const heading=sampleName(g.panel)+" · Run "+g.rep+" · 1–9 Dec 2011";
    const info=node("small",rows.toLocaleString("en-GB")+(index<4?" invoice lines":" rows in the first delivery"));
    const params={dataset:samples[g.panel]};
    if(index<4)Object.assign(params,{pair:r.id,side:arm});
    const query=node("a",index<4?"Query this file in DuckDB ↗":"Query the reference deliveries ↗","file-query");
    query.href="./sql/?"+new URLSearchParams(params);
    info.append(query);
    $("#pair-view").replaceChildren(node("h4",heading),info,buildPanel(g),buildPanel(r));
  }

  function overview(){
    const table=node("table"),head=table.createTHead().insertRow(),body=table.createTBody();
    table.setAttribute("aria-labelledby","chart-label");
    for(const text of ["Condition",...studies.map(s=>s.name)]){
      const th=node("th",text);
      th.scope="col";head.append(th);
    }
    for(const [key,title] of Object.entries(names)){
      const row=body.insertRow(),label=node("th",title);
      row.className=key;
      label.scope="row";row.append(label);
      for(const [i,study] of studies.entries()){
        const {passed,n}=study.scores.groups[key];
        const cell=row.insertCell();
        const link=node("a",undefined,"result-plot");
        const id=study.arms[key==="augmented"?"base":key][0].id;
        link.href="?"+new URLSearchParams({pair:id,side:key})+"#pairs";
        link.setAttribute("aria-label",study.name+" · "+title+" · "+passed+" of "+n+" passed. Inspect attempts.");
        link.onclick=e=>{
          if(e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return;
          e.preventDefault();
          $("#records").open=true;
          if(key==="augmented")opponent.value="base";
          select(i*4,key);
          grid.querySelector('[aria-pressed="true"]').focus({preventScroll:true});
          $("#pairs").scrollIntoView();
        };
        const track=node("span",undefined,"track");
        track.setAttribute("aria-hidden","true");
        for(let j=0;j<n;j++)track.append(node("i",undefined,j<passed?"filled":""));
        link.append(node("strong",passed+" / "+n),track);
        cell.append(link);
      }
    }
    $("#totals").replaceChildren(table);
    const totals=arm=>studies.map(s=>s.scores.groups[arm].passed);
    const description=arm=>{
      const [invoices,updates]=totals(arm);
      return invoices===updates?invoices+" of 4 on each project":
        invoices+" of 4 invoice builds and "+updates+" of 4 incremental builds";
    };
    $("#skill-finding").textContent="With the base skill, Qwen4 passed "+description("base")+
      ". With the six extra checks, it passed "+description("augmented")+".";
    const same=totals("alone").every((score,i)=>score===totals("augmented")[i]);
    const both=arm=>studies.reduce((n,s)=>n+s.scores.groups[arm].twice,0);
    $("#repeat-finding").textContent=(same?"Qwen4 passed just as often without a skill. ":
      "Qwen4 alone passed "+description("alone")+". ")+
      "Sol passed both attempts on "+both("sol")+" of 4 samples. Qwen4 with the augmented skill did so on "+both("augmented")+" of 4.";
    $("#takeaway").textContent="Each column covers two samples from one shop, with two attempts per sample. Select a count to compare the builds.";
  }

  function draw(){
    const table=node("table"),head=table.createTHead().insertRow(),body=table.createTBody();
    table.setAttribute("aria-label","Retail build grades by file, run and condition");
    for(const title of ["File and run",...Object.values(names)]){
      const th=node("th",title);th.scope="col";head.append(th);
    }
    for(const i of all.augmented.keys()){
      const run=all.augmented[i],selectedStudy=studies[i<4?0:1];
      if(i%4===0){
        const title=node("th",selectedStudy.name,"group-name");
        title.colSpan=5;
        body.insertRow().append(title);
      }
      const row=body.insertRow(), title=node("th",sampleName(run.panel));
      title.scope="row";title.append(node("span","Run "+run.rep));row.append(title);
      for(const arm of conditions){
        const r=all[arm][i],grade=r.pass?"Pass":"Fail";
        const b=button(grade,()=>select(i,arm),r.pass?"pass":"fail");
        b.dataset.index=i;b.dataset.arm=arm;b.dataset.id=r.id;
        b.setAttribute("aria-controls","pair-view");
        b.setAttribute("aria-label",grade+" · "+names[arm]+" · "+selectedStudy.name+" · "+sampleName(run.panel)+" · Run "+run.rep);
        row.insertCell().append(b);
      }
    }
    grid.replaceChildren(table);
    const buttons=[...grid.querySelectorAll("button")];
    grid.onkeydown=e=>{
      const direction={ArrowLeft:-1,ArrowRight:1,ArrowUp:-4,ArrowDown:4}[e.key];
      if(!direction||e.altKey||e.ctrlKey||e.metaKey)return;
      e.preventDefault();
      const from=buttons.indexOf(e.target),to=from+direction;
      if(Math.abs(direction)===1&&Math.floor(from/4)!==Math.floor(to/4))return;
      if(buttons[to]){buttons[to].click();buttons[to].focus()}
    };
    select(choice,active,false);
  }
  opponent.onchange=()=>select(choice,opponent.value);
  overview();
  draw();
  return runs;
}
