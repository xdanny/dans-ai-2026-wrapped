// Check the evidence behind the three demos before preview or publication.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {studyPlan} from "../01-skill-distillation/study.mjs";
import {prepare,augment,check} from "../01-skill-distillation/skills/trace-extraction/scripts/evidence.mjs";
import {projectFiles} from "../01-skill-distillation/project.mjs";
import {supervise} from "../03-hyperplane/workflow.mjs";

const sha = data => createHash("sha256").update(data).digest("hex");
export async function verify(files) {
  function bytes(name) {
    assert.ok(files.has(name), "Missing " + name);
    return files.get(name).bytes;
  }
  const json = name => JSON.parse(bytes(name));
  const path = "01-skill-distillation/";
  const study = json(path + "study.json");
  const plan=json(path+"plan.json");
  const pin="fa13b28a85ab676f05a4753bc6c8a38bdadbacce17322278a81e0a790132452a";
  assert.equal(sha(bytes(path+"plan.json")),pin);
  assert.equal(studyPlan,pin);
  assert.equal(study.plan,pin);
  assert.equal(study.state,"pending");
  assert.equal(study.budgetSeconds,900);
  assert.equal(plan.budgetSeconds,900);
  assert.equal(plan.context,500000);
  assert.equal(plan.autoCompact,425000);
  assert.equal(plan.rebuildSeconds,60);
  assert.deepEqual(plan.arms,["alone","base","augmented","sol"]);
  assert.deepEqual(plan.primary,["augmented","base"]);
  assert.deepEqual(plan.effort,{alone:"xhigh",base:"xhigh",augmented:"xhigh",sol:"high"});
  assert.deepEqual(plan.skillTokens,{base:344,augmented:593});
  assert.equal(plan.slots.length,32);
  assert.equal(new Set(plan.slots.map(s=>s.id)).size,32);
  assert.deepEqual(study.models,plan.models);
  assert.equal(study.mount,plan.mount);
  assert.equal(study.prefix,"Invoke $dbt-duckdb.\n\n");
  assert.equal(study.prefix,plan.prefix);

  // The pending edition contains no model submissions, partial grades or live status.
  assert.deepEqual([...files.keys()].filter(k=>k.startsWith(path)&&k.endsWith(".json")).sort(),
    [path+"plan.json",path+"sql/catalog.json",path+"study.json"]);
  assert.deepEqual(Object.keys(study).sort(),[
    "budgetSeconds","cashbook","changes","models","mount","plan","prefix","proposal","quail",
    "setupUsage","single","skills","state","taxi","teacherEffort","teacherPrompt","teacherSources","teachers"
  ].sort());
  for(const [task,data] of [["single",study.single],["incremental",study.changes]]) {
    assert.equal(data.task,task);
    assert.equal(data.plan,pin);
    assert.equal(data.budgetSeconds,900);
    assert.deepEqual(data.order,plan.slots.filter(s=>s.task===task).map(s=>s.id));
    assert.deepEqual(data.prompts,plan.requestHashes[task]);
    assert.deepEqual(Object.keys(data.panels),plan.panels[task]);
    const brief="retail/restart/brief/"+task+"/";
    assert.equal(sha(data.request),plan.files[brief+"request.txt"]);
    assert.equal(sha(data.assignment),plan.files[brief+"assignment.md"]);
    assert.equal(data.questions.length,3);
    assert.equal(sha(data.questions.join("\n\n")+"\n"),plan.files[brief+"questions.sql"]);
    for(const arm of plan.arms) {
      const prefix=Object.hasOwn(plan.skillSha256,arm)?study.prefix:"";
      assert.equal(sha(prefix+data.request),data.prompts[arm]);
      for(const panel of plan.panels[task]){
        for(const rep of [1,2]) assert.ok(data.order.includes([rep,panel,arm].join("-")));
      }
    }
  }
  assert.deepEqual(Object.values(study.single.panels).map(p=>p.rows),[5626,6601]);
  assert.deepEqual(Object.values(study.changes.panels).map(p=>p.sales),[7231,5872]);
  assert.equal(study.cashbook.length,9);
  let balance=0;
  for (const [i,[date,sales,refunds,net,close]] of study.cashbook.entries()){
    assert.equal(date,"2011-12-0"+(i+1));
    assert.equal(net,sales-refunds);
    balance+=net;
    assert.equal(close,balance);
  }
  assert.ok(study.cashbook[8][3]<0);

  assert.equal(study.teachers.length, 10);
  assert.equal(study.teachers.flatMap(t => t.events).length, 146);
  assert.equal(study.teachers.flatMap(t=>t.events).filter(e=>e.exit!==0).length,16);
  assert.equal(study.teacherEffort,plan.teacherEffort);
  const {teachers}=study.setupUsage;
  assert.deepEqual(Object.keys(teachers).sort(),study.teachers.map(t=>t.run).sort());
  for(const t of study.teachers){
    const usage=teachers[t.run];
    assert.equal(usage.output,t.outputTokens);
    assert.equal(usage.source,"codex");
    assert.ok(usage.cached>=0&&usage.cached<=usage.input);
  }
  assert.deepEqual(["input","cached","output","reasoning"].map(k=>Object.values(teachers)
    .reduce((n,r)=>n+r[k],0)),[3273252,2915762,63555,14628]);
  assert.equal(plan.teacherEffort,"high");
  const views=study.teachers.map(({run,events})=>({run,events}));
  const {skills,reads}=study.teacherSources;
  assert.deepEqual(Object.keys(skills),["dbt-data-product","duckdb-analysis"]);
  assert.equal(skills["dbt-data-product"].sha256,"ffe23209f0aee1dfbb91ed540b2338c9ecf2fc24bbaedd11fd06dedc79b89696");
  assert.equal(skills["duckdb-analysis"].sha256,"7b080e4f7068e00f09c5df00bd6a7d71fe57dae798847438e4f51d55a54de5ba");
  assert.deepEqual(reads.map(r=>r.run),views.map(t=>t.run));
  for(const [name,skill] of Object.entries(skills)){
    assert.equal(sha(skill.body),skill.sha256);
    const instructions=skill.body.match(/^\d+\. .+$/gm);
    assert.equal(instructions.length,5);
    for (const [i,{run,line,matches}] of reads.entries()){
      const rec=views[i].events.find(e=>e.line===line);
      assert.equal(rec.exit,0);
      assert.ok(rec.command.includes(".codex/skills/"+name+"/SKILL.md"));
      assert.equal(matches[name].header,rec.output.includes("name: "+name));
      const present=instructions.flatMap((s,j)=>views[i].events.some(e=>e.output.includes(s))?[j+1]:[]);
      assert.deepEqual(matches[name].numberedLines,present);
      if(name==="dbt-data-product"){
        assert.ok(matches[name].header);
        assert.deepEqual(present,[]);
      }else assert.deepEqual(present,["sol-07","sol-09"].includes(run)?[1,2,3,4,5]:[]);
    }
  }
  assert.ok(Math.max(...study.teachers.map(t=>Date.parse(t.start))) <
            Math.min(...study.teachers.map(t=>Date.parse(t.finish))));
  assert.equal(new Set(study.teachers.map(t=>t.stagedSha256)).size,1);
  assert.equal(study.teachers[0].stagedSha256,"4c0ae5aa26cd022f6fc3431110353ad954388fd2f0e339273bdfc48a5f684626");
  const proposal=study.proposal;
  const packet=prepare(JSON.stringify(views),[...Object.values(skills).map(s=>s.body),proposal.base],proposal.omit);
  assert.equal(packet.digest,"c191756afe3f96219772a8b79031284b589b528e4c38d1b02e5522b79c9284e7");
  assert.equal(packet.events.length,101);
  assert.equal(packet.excluded.length,45);
  assert.equal(packet.excluded.filter(x=>x.reason==="skill read").length,22);
  assert.equal(packet.events.filter(e=>e.outcome==="failure").length,11);
  assert.equal(packet.events.some(e=>/SKILL\.md|# Acceptance rubric|^#!\/bin\/sh/m.test(e.action+"\n"+e.output)),false);
  assert.equal(sha(proposal.base),"ce4e9617da7ffd8982a27aa99754d53c93c5aaad65908b9bcf4235e2a72d3a22");
  const proposed=augment(packet,proposal.decisions,proposal.base);
  const decision=check(packet,proposal.decisions,proposed,proposal.base);
  assert.equal(decision.reviewed,9);
  assert.equal(decision.accepted,6);
  assert.equal(proposal.decisions.changes.filter(x=>x.decision==="defer").length,3);
  assert.equal(proposal.decisions.changes.flatMap(c=>c.evidence).length,28);
  assert.equal(proposal.decisions.sources.croppedOutputs,views.flatMap(r=>r.events).filter(e=>e.excerpt).length);
  assert.equal(proposal.decisions.sources.croppedOutputs,73);
  assert.equal(views.filter(r=>r.events.some(e=>/PASS (unique_grain_(hourly_zone_metrics|daily_route_metrics)|(hourly_zone_metrics|daily_route_metrics)_grain)/.test(e.output))).length,9);
  assert.equal(decision.skillSha256,"f07087c819dd6e2058800259a3d96174efd50d62c19d6094e2c55173c2808729");
  assert.equal(proposed,bytes(path+"skills/dbt-duckdb/SKILL.md").toString("utf8"));
  assert.equal(packet.digest,plan.packetSha256);
  for(const [name,body] of Object.entries({base:proposal.base,augmented:proposed})){
    assert.equal(sha(body),plan.skillSha256[name]);
    assert.deepEqual(study.skills[name],{sha256:sha(body),tokens:plan.skillTokens[name],bodyTokens:plan.bodyTokens[name]});
  }
  for(const c of proposal.decisions.changes){
    assert.ok(c.title && c.reviews.source && c.reviews.failure && c.reviews.transfer);
    assert.ok(c.evidence.length>0);
  }
  assert.deepEqual(Object.keys(proposal.files).sort(),[
    "dbt-duckdb/SKILL.md","dbt-duckdb/agents/openai.yaml","trace-extraction/SKILL.md",
    "trace-extraction/agents/openai.yaml","trace-extraction/scripts/evidence.mjs"
  ]);
  for(const [name,digest] of Object.entries(proposal.files)){
    assert.equal(sha(bytes(path+"skills/"+name)),digest);
  }
  const withCommand = re => views.filter(t=>t.events.some(e=>re.test(e.command))).length;
  assert.equal(withCommand(/extract_statements/),10);
  assert.equal(withCommand(/\bdbt\s+build\b[^\n]*?&&/),6);
  assert.equal(withCommand(/\bCASE\s+WHEN\b/i),0);
  assert.equal(withCommand(/\bCOPY\s*\(/i),0);
  assert.equal(withCommand(/reason\s+IS\s+(NOT\s+)?NULL/i),0);
  assert.equal(withCommand(/\bIS NOT TRUE\b/i),1);
  assert.equal(withCommand(/\bEXCEPT ALL\b/i),0);
  assert.ok(views.some(t=>t.events.some(e=>/Acceptance rubric/i.test(e.output))));
  assert.equal(withCommand(/\bLEFT JOIN\b/i),4);
  assert.equal(withCommand(/BASE TABLE/),9);
  assert.equal(withCommand(/file_row_number/),2);
  assert.deepEqual(study.taxi.december,{elapsedSeconds:73.0303,includingSetup:76.64266});
  for (const t of study.teachers) {
    assert.ok(t.passed && t.tests>0);
    assert.equal(t.review.audit.effort,"xhigh");
    assert.equal(t.review.audit.backend,"splash");
    assert.ok(t.events.some(e=>e.line===t.review.line));
    const {prefix,suffix,instructions,rows}=study.quail;
    const tags=rows[t.run];
    assert.deepEqual(tags.map(r=>r.exit),t.events.map(e=>e.exit));
    const projection=JSON.stringify(tags);
    assert.equal(sha(projection),t.review.projectionSha256);
    const prompt=prefix+projection+"\n\n"+instructions[Number(t.review.audit.maxOutputTokens===16384)]+suffix;
    assert.equal(sha(prompt),t.review.audit.promptSha256);
    assert.ok(t.review.recommendation.length>0);
    for (const k of ["projectionSha256","reviewSha256"]) assert.match(t.review[k],/^[a-f0-9]{64}$/);
  }
  const replay=study.taxi.replay;
  assert.equal(sha(replay.prompt),replay.promptSha256);
  assert.equal(replay.promptSha256,"605f68b971ba01bf471989006ec49bae5ec65a9b2cd3eceeeb6c95e0c9d1b018");
  assert.equal(replay.inputReceiptSha256,"48593869b34621a5e9be0ae64205240ee6b2bbcdcd6bd74dbbfcfb64c21d6e8a");
  assert.equal(replay.verifierSha256,"725664daff57fd3c141c55daf7f53c5d61e51bd270895e0357f30e4d12b1bcc8");
  assert.deepEqual(replay.skills.map(s=>s.name),["dbt-data-product","duckdb-analysis","taxi-data-product-delivery"]);
  for (const s of replay.skills) {
    assert.match(s.loaded,/^[a-f0-9]{64}$/);
    assert.equal(s.loaded,s.staged);
  }
  assert.equal(replay.files,19);
  assert.equal(replay.httpStatus,200);
  assert.equal(replay.model,plan.models.base);
  assert.equal(replay.reasoning,"xhigh");
  assert.equal(replay.accepted,Object.values(replay.checks).every(Boolean));
  if(replay.audit){
    assert.deepEqual([replay.raw,replay.acceptedRows,replay.rejectedRows],[300,295,5]);
    assert.deepEqual(Object.values(replay.tables),Array(5).fill(true));
    assert.deepEqual(Object.values(replay.queries),Array(3).fill(true));
  }

  assert.ok(replay.accepted && replay.audit);
  const catalog=json(path+"sql/catalog.json");
  assert.deepEqual(catalog.map(d=>d.id),["retail","retail-2011-12-b","deliveries","deliveries-d","taxi","taxi-august"]);
  assert.deepEqual(catalog.slice(0,4).map(d=>d.sha256),[
    "d28937b42d2e2d5da6464f90871ce9f8c93b895d92ba2eea03d33b4b379cbaba",
    "d28937b42d2e2d5da6464f90871ce9f8c93b895d92ba2eea03d33b4b379cbaba",
    "44dedb952a4fa9efd93c48e4f3c377661e67af6b9853403559f24e58ab190b66",
    "77c616a262f5f746025c8de77abe67137b36c9640db16a1ef2812f1f0acfa5e5"
  ]);
  assert.ok(catalog.every(d=>!d.pilot&&!d.submissions&&!d.projects));
  const project=new Map(projectFiles.map(f=>[f.id,f]));
  const article=bytes(path+"index.html").toString();
  assert.ok(article.includes("Grades pending"));
  assert.equal(project.size,10);
  assert.equal(project.get("lines").href,"./sql/?dataset=retail&table=lines");
  for(const [i,d] of catalog.slice(0,2).entries()){
    assert.equal(d.period,plan.panels.single[i]);
    const counts=Object.fromEntries(d.pipeline.steps.map(s=>[s.model,s.rows]));
    assert.equal(counts.classified,study.single.panels[d.period].rows);
    assert.equal(counts.classified,counts.ledger+counts.exceptions);
    assert.equal(counts.cashbook,9);
    assert.equal(counts.accounted,0);
    assert.equal(counts.balances,0);
    for(const step of d.pipeline.steps){
      assert.equal(project.get(step.model).path,step.path);
      assert.equal(project.get(step.model).href,"./sql/?dataset=retail&model="+step.model);
    }
    const ids=d.examples.filter(e=>!e.hidden).map(e=>e.id);
    assert.deepEqual(ids,["net","leaders","reconcile"]);
    for(const id of ids)assert.ok(article.includes('href="./sql/?dataset=retail&amp;example='+id+'"'));
  }
  for(const [i,d] of catalog.slice(2,4).entries()){
    assert.deepEqual(d.tables,["cashbook","ledger","exceptions","events","deliveries"]);
    assert.deepEqual(d.examples.map(e=>e.id),["refund","repeat-update","balance-reconcile"]);
    assert.ok(d.examples[0].sql.includes(["105180701","105188611"][i]));
    assert.equal(d.link,"../#deliveries");
  }
  const taxi=catalog.find(d=>d.id==="taxi");
  assert.deepEqual(Object.keys(taxi.teachers).sort(),study.teachers.map(t=>t.run).sort());
  for(const {run,review} of study.teachers){
    const model=taxi.teachers[run];
    assert.equal(sha(model.original),model.sha256);
    assert.equal(model.trace,"?teacher="+run+"&line="+review.line+"#traces");
    assert.equal(model.rows,1000);
    assert.match(model.original,/\bcase\s+when\b/i);
  }
  const august=catalog.find(d=>d.id==="taxi-august");
  const archived=["busy","routes","quarantine"];
  assert.deepEqual(august.examples.map(e=>e.id).sort(),(replay.audit?[...archived,"compare"]:archived).sort());
  if(replay.audit){
    const sql=august.examples.find(e=>e.id==="compare").sql;
    const paired=august.tables.filter(t=>t.startsWith("qwen4_"));
    assert.equal(paired.length,5);
    for (const table of paired) {
      assert.ok(august.tables.includes(table.slice(6)));
      assert.ok(sql.includes(table));
    }
    assert.equal(sql.match(/\bEXCEPT ALL\b/gi).length,10);
  }
  for (const d of catalog) {
    if (d.file) assert.equal(sha(bytes(path+"data/"+d.file)),d.sha256);
    else for (const t of d.tables) assert.equal(sha(bytes(path+"data/"+d.id+"/"+t+".parquet")),d.hashes[t]);
    if (d.rawFile) assert.equal(sha(bytes(path+"sql/"+d.rawFile.file)),d.rawFile.sha256);
  }
  const {sql,coding} = json("02-fine-tuning/results.json");
  assert.deepEqual(sql.generated.map(r=>r.turns),[33,61]);
  assert.deepEqual(sql.reference.map(r=>r.turns),[148,237,392]);
  assert.deepEqual(sql.repair,{turns:43,scores:[24,23,24]});
  assert.equal(coding.tasks.filter(t=>t.reused).length,23);
  for(const s of Object.values(coding.scores)){
    assert.equal(s.stockOnly+s.both,s.stock);
    assert.equal(s.loopOnly+s.both,s.loop);
    assert.equal(s.stockOnly+s.loopOnly+s.both+s.neither,s.valid);
  }
  assert.equal(new Set(coding.tasks.map(t=>t.id)).size,107);
  const solves = side => coding.tasks.filter(t=>t[side].reward);
  assert.equal(coding.tasks.length,107);
  assert.equal(solves("stock").length,3);
  assert.equal(solves("loop").length,3);
  assert.ok(solves("stock").every(t=>!t.loop.reward));
  const source = bytes("03-hyperplane/data.js").toString("utf8").split("export default ")[1];
  const {runs} = JSON.parse(source.trim().replace(/;$/, ""));
  assert.equal(runs.length,3);
  for (const run of runs) {
    const {tickets,builds,decision} = supervise(run);
    assert.equal(tickets.length,6);
    assert.deepEqual(builds.map(b=>b.decision.action),["revise","revise","hold"]);
    assert.deepEqual(decision.blocked,["reach"]);
    assert.equal(decision.timing.flights,216);
    for (const b of builds) for (const role of ["designer","gamer"]) {
      for (const flight of b[role].flights) bytes("03-hyperplane/media/frames/" + flight.shot);
    }
  }
  console.log("Verified teacher citations, the pending retail plan, DuckDB inputs, training scores and workflow decisions.");
}
