"use strict";
const byId=id=>document.getElementById(id);
const task=byId("task"),condition=byId("condition");
const label={base:"No skill",control:"General SQL tips",skill:"Distilled skill",reviewed:"Edited skill"};
const records=new Map();
let model="",system="",live=false,backend=false;
function text(id,str){byId(id).textContent=str}
function element(tag,value,cls){
 const node=document.createElement(tag);node.textContent=value;if(cls)node.className=cls;return node;
}
function sqlBlock(value){
 const target=byId("sql");target.replaceChildren();
 const token=/'(?:''|[^'])*'|\b(SELECT|FROM|JOIN|ON|AS|BY|WHERE|WITH|RECURSIVE|DISTINCT|UNION|ALL|COALESCE|ORDER|RANK|ROW_NUMBER|LAG|LEAD|OVER|PARTITION|GROUP|HAVING|ASC|DESC|AND|OR|WHEN|THEN|ELSE|CASE|END|LIMIT|LEFT|OUTER|CROSS|BETWEEN|COUNT|SUM|MAX|MIN|ABS|CAST|INT|NULL)\b/gi;
 let start=0;
 for(const hit of value.matchAll(token)){
  target.append(document.createTextNode(value.slice(start,hit.index)),element(hit[1]?"mark":"b",hit[0]));
  start=hit.index+hit[0].length;
 }
 target.append(document.createTextNode(value.slice(start)));target.scrollTop=0;
}
function tableFor(r){
 const holder=byId("rows");holder.replaceChildren();holder.scrollTop=0;
 const t=element("table",""),head=t.createTHead().insertRow();
 const expected=r.expected||[],actual=r.actual||[],cols=r.columns||[];
 const count=Math.max(cols.length,...actual.map(row=>row.length));
 for(let k=0;k<count;k++)head.append(element("th",cols[k]||"Extra"));
 const different=JSON.stringify(expected)!==JSON.stringify(actual);
 const body=t.createTBody();
 for(let i=0;i<Math.max(expected.length,actual.length);i++){
  const row=body.insertRow();
  for(let k=0;k<count;k++){
   const a=actual[i]?.[k], b=expected[i]?.[k], cell=row.insertCell();
   const fmt=v=>v===undefined?"—":v===null?"NULL":String(v);
   if(a!==b){cell.classList.add("different");cell.append(element("del",fmt(a))," → ",element("ins",fmt(b)));}
   else{cell.textContent=fmt(a)}
  }
 }
 holder.append(t);
 text("legend",different?"Sorted by row. Highlighted cells show actual → expected. A missing row can shift the following rows.":"Every displayed value matches the reference. Rows are sorted for comparison.");
}
function display(r,source){
 const archived=records.get(task.value+"-"+condition.value);
 const sql=r.sql??r.events.find(e=>e.kind==="answer").text;
 const which=source==="live"?"New Qwen4 answer":"Saved SQL";
 text("sqltitle",which);sqlBlock(sql);
 const stats=source==="live"?r:archived;
 text("meta",stats.tokens.output+" tokens · "+stats.seconds.toFixed(2)+" s");
 text("resulttitle",source==="saved"?"Recorded check":source==="live"?"New answer checked":"Recomputed now");
 text("outcome",r.passed?"All three datasets matched.":r.error?.startsWith("Row mismatch")?"The returned rows differ.":"SQLite could not run this answer.");
 byId("outcome").className=r.passed?"good":"bad";
 byId("checks").replaceChildren(...r.checks.map((c,i)=>element("span","Set "+(i+1)+(c.passed?" · Pass":" · Fail"),c.passed?"":"miss")));
 text("explain","Showing set "+(r.exampleIndex+1)+". "+(r.error||"The same SQL ran on three independent samples."));
 tableFor(r);
 byId("note").hidden=source==="live"||!archived.analysis;
 text("analysis",archived.analysis||"");
}
function select(){
 const row=records.get(task.value+"-"+condition.value);
 const [context,question]=row.prompt.split("\n\n");
 text("question",question?.split("\n")[0]||row.prompt);text("schema",context);
 const guide=row.events.find(e=>e.kind==="guide");
 text("guidance",system+(guide?"\n\n"+guide.text:""));
 text("status",live?"Live requests go to "+model+" on this computer.":backend?"Replay uses the local SQLite checker. See the native Splash instructions for live generation.":"Showing the recorded answers. Open the local lab to execute this SQLite appendix.");
 display(row,"saved");
 history.replaceState(null,"","#"+row.id);
}
async function run(mode){
 byId("controls").disabled=true;
 text("status",mode==="generate"?"Generating one answer on "+model+"…":"Rebuilding three databases and checking the recorded query…");
 try{
  const result=await fetch("/api/"+mode,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({task:task.value,condition:condition.value})});
  const data=await result.json();if(!result.ok)throw Error(data.error||"The check failed.");
  display(data,data.mode);
  text("status",data.mode==="live"?"New local answer · "+data.model+" · "+label[condition.value]:"Reran the saved SQL on all three databases. No model call was made.");
 }catch(e){text("status",e.message+" The previous answer is still shown.")}
 finally{byId("controls").disabled=false}
}
async function start(){
 const [data,plan,summary]=await Promise.all(["../study/runs.json","../study/plan.json","../study/summary.json"].map(async url=>{
  const resp=await fetch(url);if(!resp.ok)throw Error("Unavailable: "+url);
  if(url.endsWith("/plan.json"))backend=resp.headers.has("X-Taxi-Lab");
  return resp.json();
 }));
 const mode=backend?await (await fetch("/api/mode")).json():{qwen:false,model:data.model};
 system=plan.system;live=mode.qwen;model=mode.model;
 byId("run").hidden=!backend;
 for(const row of data.runs)if(row.condition!=="teacher")records.set(row.id,row);
 const tasks=data.runs.filter(r=>r.condition==="base").sort((a,b)=>a.task.localeCompare(b.task));
 for(const row of tasks)task.add(new Option(row.task.slice(-2)+" · "+row.family,row.task));
 const specified=records.get(location.hash.slice(1));
 task.value=specified?.task||summary.pairs["base-skill"].wins[0]||tasks[0].task;
 condition.value=specified?.condition||"base";
 byId("generate").hidden=!live;
 text("mode",live?"Local model enabled":backend?"Replay":"Saved results");
 task.onchange=condition.onchange=select;
 byId("run").onclick=()=>run("replay");byId("generate").onclick=()=>run("generate");
 byId("controls").disabled=false;select();
}
start().catch(e=>text("status","Start the local lab with python3 lab.py and open the printed URL. "+e.message));
