// Exercise a closed, read-only copy of GitHub Pages at a non-root path.
// No HTTP server, requests to GitHub, model service, or pre-existing browser profile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, extname } from "node:path";
import { launch, root } from "./browser.mjs";
import { orchard, launchGame } from "./orchard.mjs";

const development=process.argv.includes("--development");
const skipInteractions=process.argv.includes("--layouts");
const site=development ? root : join(root,"_site");
const source=development ? JSON.parse(execFileSync(process.env.PYTHON || "python3",
  ["-B","-c","from pages.inventory import files; import json; print(json.dumps(list(files())))"],
  {cwd:root, encoding:"utf8"})).filter(name=>existsSync(join(site,name))) :
  readFileSync(join(site,"SHA256SUMS"),"utf8").trim().split("\n").map(v=>v.slice(66));
const files=new Set(source);
const prefix="https://wrapped.invalid/dans-ai-2026-wrapped/";
const pages=source.filter(path=>path.endsWith(".html")).sort();
const axe=readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"),"utf8");
const failures = [], violations = new Set();
const reportOnly=process.argv.includes("--audit-only");
function error(message){
  failures.push(message);
  console.error(message);
}
const mime={html:"text/html; charset=utf-8", js:"text/javascript",mjs:"text/javascript",
  css:"text/css",json:"application/json",sql:"text/plain",svg:"image/svg+xml",
  wasm:"application/wasm",mp4:"video/mp4",vtt:"text/vtt",webm:"video/webm",
  ogg:"audio/ogg",webp:"image/webp",jpg:"image/jpeg",png:"image/png",
  woff:"font/woff",woff2:"font/woff2",glb:"model/gltf-binary",gltf:"model/gltf+json",pdf:"application/pdf"};
const requested=new Set();
async function serve(route){
  const request=route.request(), url=new URL(request.url());
  if(url.protocol==="blob:" || url.protocol==="data:")return route.continue();
  if(!url.href.startsWith(prefix)||request.method()!=="GET") {
    error("Unwanted request: "+request.method()+" "+url.origin+url.pathname);
    return route.abort();
  }
  let name=decodeURIComponent(url.pathname.slice(new URL(prefix).pathname.length));
  if(!name||name.endsWith("/"))name+="index.html";
  if(!files.has(name)){
    error("Unlisted asset: "+name);
    return route.fulfill({status:404,body:"Not included"});
  }
  requested.add(name);
  const path=join(site,name);
  const contentType=mime[extname(name).slice(1)] || "application/octet-stream";
  const range=request.headers().range?.match(/^bytes=(\d+)-(\d*)$/);
  if(range){
    const len=statSync(path).size, start=Number(range[1]);
    const stop=Math.min(len-1,Number(range[2]||(len-1)));
    if(start>stop)return route.fulfill({status:416});
    return route.fulfill({contentType,status:206,
      headers:{"Accept-Ranges":"bytes","Content-Range":"bytes "+start+"-"+stop+"/"+len},
      body:readFileSync(path).subarray(start,stop+1)});
  }
  return route.fulfill({path,contentType,headers:{"X-Content-Type-Options":"nosniff"}});
}
const browser=await launch({args:["--enable-unsafe-swiftshader"]});
const ctx=await browser.newContext({reducedMotion:"reduce",serviceWorkers:"block",acceptDownloads:true});
await ctx.route("**/*",serve);
ctx.on("page",p=>{
  p.setDefaultTimeout(10000);
  p.on("pageerror",err=>error(p.url().slice(prefix.length)+" · "+err.message.slice(0,200)));
  p.on("console",msg=>{
    if(msg.type()==="error")error(p.url().slice(prefix.length)+" · "+msg.text().slice(0,200));
  });
});
async function scan(page,label){
  const issues=await page.evaluate(()=>{
    const problems=[];
    if(!document.title.trim() || !document.querySelector("h1,h2,canvas"))problems.push("missing document identity");
    if(document.documentElement.scrollWidth>innerWidth+1)
      problems.push("width "+document.documentElement.scrollWidth+" > "+innerWidth);
    const broken=[...document.images].filter(el=>el.loading!=="lazy"&&(!el.complete||!el.naturalWidth));
    if(broken.length)problems.push(broken.length+" broken images");
    if(!document.body.innerText.trim()&&!document.querySelector("canvas"))problems.push("blank");
    return problems;
  });
  for (const bad of issues)error(label+" · "+bad);
}
async function accessibility(page,label){
  await page.evaluate(axe);
  const items=await page.evaluate(async()=>{
    const result=await window.axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa"]},resultTypes:["violations"]});
    return result.violations.map(v=>[v.id,v.impact,v.nodes.length,
      [...new Set(v.nodes.slice(0,3).map(n=>n.target.join(" ")))].join(", "),v.nodes[0].failureSummary?.slice(0,180)]);
  });
  for(const [id,level,count,selectors,summary] of items){
    const key=[label,id,level,count,selectors,summary].join(" · ");
    if(!violations.has(key))console.error("Accessibility",key);
    violations.add(key);
  }
}
async function checkPages(){
  for (const link of pages){
    const page=await ctx.newPage();
    try{
      for (const size of [[1366,850],[390,844],[320,640]]){
        const [width,height]=size;
        await page.setViewportSize({width,height});
        if(width===1366||width===390)await page.goto(prefix+link,{waitUntil:"load"});
        await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))});
        if(link==="pipeline/studio/index.html")await page.waitForSelector("#procedure:enabled");
        if(link==="pipeline/studio/traces.html")await page.waitForSelector("#workspace:not([hidden])");
        await scan(page,link+" "+width);
        if(width!==320)await accessibility(page,link+" "+width);
      }
      console.log("Checked",link);
    }catch(err){
      error(link+" · "+err.message.slice(0,350));
    }finally{await page.close()}
  }
}
async function retryEvidence(page){
  const record=path=>JSON.parse(readFileSync(join(site,"hyperplane-proof",path),"utf8"));
  const second=record("evidence/v2/gamer.json"),third=record("evidence/v3/gamer.json");
  const trial=second.trials[1],retry=third.trials[1];
  assert.equal(trial.outcome,"miss");
  assert.equal(trial.controls.angle,17);
  assert.equal(trial.recovery,undefined);
  assert.equal(second.verdict,"revise");
  assert.equal(third.verdict,"approve");
  const diag=record("diagnostics.json").reset;
  assert.equal(diag.sha256,second.sha256);
  assert.equal(diag.frames[1].notice,"Aim right → to 7° · Full charge");
  const extra=record("supplemental.json").retry;
  assert.equal(extra.sha256,third.sha256);
  assert.deepEqual(extra.frames.map(f=>[f.phase,f.angle]),[["miss",17],["aim",17],["aim",7],["bloom",7]]);
  const frames=[
    ["miss","evidence/v2/"+trial.frames.at(-1).path],
    ["reset","reset-retry.jpg"],
    ["advice","evidence/v3/"+retry.recovery.path],
    ["bloom","supplemental/retry-result.jpg"]
  ];
  await page.goto(prefix+"workshop/");
  for(const [width,height] of [[1366,850],[390,844],[320,640]]){
    await page.setViewportSize({width,height});
    for(const [id,path] of frames){
      assert.equal(await page.locator("figure:visible").getAttribute("id"),id);
      assert.equal(await page.locator("figure:visible img").getAttribute("src"),"../hyperplane-proof/"+path);
      await scan(page,"retry demo "+id+" · "+width);
      await page.locator("button.forward").click();
    }
  }
  await page.setViewportSize({width:1366,height:850});
  await page.locator("button.forward").press("ArrowLeft");
  assert.equal(await page.locator("figure:visible").getAttribute("id"),"bloom");
  await page.locator("button.back").click();
  await page.reload();
  assert.equal(await page.locator("figure:visible").getAttribute("id"),"advice");
  await page.locator(".steps a").first().click();
  assert(await page.locator("button.back").isDisabled());
  console.log("Matched four frames to the separate fresh-pitch game and retry records.");
}
async function pilot(page){
  await page.goto(prefix+"pipeline/timing/");
  await page.waitForSelector("#run:enabled");
  for (const id of ["quarantine_reasons","busiest_pickup_hours","slowest_daily_routes"]){
    await page.locator('#questions [data-id="'+id+'"]').click();
    await page.locator("#run").click();
    await page.waitForSelector("#run:enabled",{timeout:30000});
    assert.match(await page.locator("#status").innerText(),/rows match the recorded answer/);
  }
  assert.equal(await page.locator(".event-rail button").count(),27);
  console.log("Pilot database matched all three analyst answers using browser DuckDB.");
}
async function report(page){
  await page.goto(prefix+"report/");
  for(const [id,fragment] of [["empty","taxi_zones"],["existing","3,898"],["own","176"],["expert","392"],["aligned","left arrow agree"],["conflict","right arrow is lit"]]){
    await page.locator('[aria-controls="'+id+'"]').click();
    const shown=page.locator("#"+id);
    assert.ok(await shown.isVisible());
    assert.ok((await shown.innerText()).includes(fragment));
  }
  await page.goto(prefix+"training/rebuild/");
  const boxes=page.locator('input[type="checkbox"]');
  assert.equal(await boxes.count(),6);
  await boxes.first().check();await page.reload();
  assert.ok(await boxes.first().isChecked());
  await page.locator("#reset").click();assert.ok(!await boxes.first().isChecked());
  await page.goto(prefix+"pipeline/lesson/#predict");
  await page.locator("#btn-reveal-all").click();
  assert.equal(await page.locator(".trip-verdict:visible").count(),4);
  console.log("Verified report choices, lesson and persistent recovery checklist.");
}
async function teachers(page){
  await page.goto(prefix+"pipeline/studio/#teaching");
  await page.waitForSelector("#procedure:enabled");
  await page.locator("#parallel summary").click();
  assert.equal(await page.locator("#overlap a").count(),10);
  const stats=await page.evaluate(async()=>{
    const {records,detail}=await import("./records.mjs");
    const inputs=await records();
    let events=0,labels=0;
    for(const run of inputs.teachers.runs){
      const loaded=await detail(inputs,run.id);
      for(const event of loaded.attempts[0].events){events++;labels+=event.labels.length;}
    }
    return [events,labels];
  });
  assert.deepEqual(stats,[60,27]);
  console.log("Opened all 60 teacher commands and matched all 27 citations.");
}
async function students(page){
  const base=prefix+"pipeline/studio/";
  if(!files.has("pipeline/study/execution.json") && development)return;
  await pairedChecks(page,base);
  await page.goto(base);
  await page.waitForSelector("#uptake:not([hidden])");
  const actual=await page.evaluate(async()=>{
    const {records,detail}=await import("./records.mjs");
    const all=await records();
    const result={projects:all.students.length,sets:all.sets.length,attempts:0,commands:0,anchored:0};
    for(let i=0;i<all.students.length;i+=6){
      const batch=all.students.slice(i,i+6);
      for(const row of await Promise.all(batch.map(r=>detail(all,r.run_id)))){
        for(const a of row.attempts) {
          result.attempts++;
          result.commands+=a.events.length;
        }
        if(row.review?.command!=null)result.anchored++;
      }
    }
    return result;
  });
  const saved=JSON.parse(readFileSync(join(site,"pipeline/study/results/summary.json"),"utf8"));
  const commands=Object.values(saved.conditions).reduce((total,arm)=>total+arm.final.commands,0);
  assert.deepEqual(actual,{projects:144,sets:48,attempts:saved.coverage.attempts,commands,anchored:144});
  console.log("The viewer opened all 144 student projects,",commands,"commands and 144 Quail annotations.");
  for(const key of ["parse","ids","receipt"]){
    await page.locator('#examples button[data-rule='+key+']').click();
    const url=await page.locator('.pattern-line a').last().getAttribute('href');
    const read=await ctx.newPage();
    try{
      await read.goto(base+url);
      const mark=read.locator(key==='ids'?'#contents mark':'#command-body mark');
      await mark.waitFor();await read.reload();await mark.waitFor();
    } finally {await read.close()}
  }
  await page.goto(base+"traces.html#dataset=yellow-2025-08&rep=1&condition=standard&line=64");
  await page.waitForSelector("#workspace:not([hidden])");
  assert.match(await page.locator("#command-body").innerText(),/create or replace table taxi_zones/i);
  await page.locator('#view [data-panel=checks]').click();
  await page.locator("#diagnostic-list summary").click();
  assert.match(await page.locator("#diagnostic-list").innerText(),/taxi_zones/);
  await page.goto(base+"traces.html#dataset=yellow-2025-10&rep=1&condition=standard&attempt=2&view=checks");
  await page.waitForSelector("#workspace:not([hidden])");
  await page.waitForFunction(()=>document.querySelector("#attempt").value==="1");
  await page.locator(".replay button").click();
  await page.waitForFunction(()=>/DuckDB v|could not/.test(document.querySelector(".replay .status")?.textContent),null,{timeout:30000});
  assert.match(await page.locator(".replay .status").innerText(),/3 of 3/);
  await page.locator('#view [data-panel=files]').click();
  assert.ok((await page.locator("#contents").innerText()).length>40);
  await page.locator('#view [data-panel=commands]').click();
  await page.locator("#annotate").click();
  await page.locator("#note-text").fill("<b>test</b>");
  await page.locator("#writer button[type=submit]").click();
  await page.reload();await page.waitForSelector('.mine');
  assert.equal(await page.locator('.mine p').innerText(),"<b>test</b>");
  await page.locator("#notes-open").click();
  const got=page.waitForEvent('download');await page.locator('#save').click();
  const file=await (await got).path();
  await page.evaluate(()=>localStorage.clear());await page.reload();
  await page.waitForSelector('#workspace:not([hidden])');
  await page.locator('#notes-open').click();await page.locator('#import').setInputFiles(file);
  await page.waitForSelector("#note-message:text('1 new notes imported.')");
  await page.locator("#notes-list button").click();await page.waitForSelector('.mine');
  console.log("Matched student work, rebuilt three queries from Parquets and round-tripped a note.");
}
async function pairedChecks(page,base) {
  const {runs}=JSON.parse(readFileSync(join(site,"pipeline/study/results/runs.json"),"utf8"));
  const source=new Map(runs.map(r=>[r.run_id,r.attempts[0]]));
  await page.goto(base+"pairs.html");
  await page.waitForSelector("#compare:visible");
  const cells=page.locator("#cells button");
  assert.equal(await cells.count(),48);
  assert.match(await page.locator("#selection").innerText(),/Yellow .* Aug 2025 .* Run 1/);
  assert.match(await page.locator("#result").innerText(),/only the guide passed/);
  assert.match(await page.locator("#details a").last().getAttribute("href"),/condition=standard.*view=checks/);
  for (const against of ["standard","general"]) {
    await page.locator("#baseline").selectOption(against);
    for (const rule of ["accepted","independent"]) {
      await page.locator('[data-rule="'+rule+'"]').click();
      const expected=[];
      for (const service of ["green","yellow"])for(const rep of [1,2])for(let n=1;n<=12;n++){
        const key=rep+"-"+service+"-2025-"+String(n).padStart(2,"0")+"-";
        const a=source.get(key+"trace")[rule],b=source.get(key+against)[rule];
        expected.push(a&&b?"both":a?"gain":b?"loss":"neither");
      }
      assert.deepEqual(await cells.evaluateAll(nodes=>nodes.map(n=>n.className)),expected);
    }
  }
  await page.locator("#repeat").click();
  await page.reload();await page.waitForSelector("#compare:visible");
  assert.match(await page.locator("#selection").innerText(),/Run 2/);
  assert.equal(await page.locator("#baseline").inputValue(),"general");
  assert.equal(await page.locator('[data-rule="independent"]').getAttribute("aria-pressed"),"true");
  await page.locator("#sample").click();
  await page.keyboard.press("ArrowRight");
  assert.match(await page.locator("#selection").innerText(),/Sep 2025/);
  await page.setViewportSize({width:390,height:844});await page.keyboard.press("ArrowDown");
  assert.match(await page.locator("#selection").innerText(),/Oct 2025/);
  await page.setViewportSize({width:1366,height:850});
  console.log("Matched each of 192 comparison squares to its two first-attempt receipts.");
}
try{
  if(!process.argv.includes("--interactions"))await checkPages();
  if(!skipInteractions){
    const checks=process.argv.includes("--game")?[]:[pilot,report,teachers,students];
    if(files.has("hyperplane/studio/index.html"))checks.push(orchard,launchGame);
    if(files.has("workshop/index.html"))checks.push(retryEvidence);
    for(const check of checks){
      const page=await ctx.newPage();
      try{await check(page,prefix,files,scan,accessibility)}catch(err){error(check.name+" · "+err.message.slice(0,450))}
      finally{await page.close()}
    }
  }
  console.log(pages.length,"pages listed,",requested.size,"distinct assets requested,",
    failures.length,"errors,",violations.size,"accessibility findings.");
  if(failures.length||(!reportOnly&&violations.size))process.exitCode=1;
} finally {await browser.close()}
