// Check the installed presentation through its real project-prefix URLs.
import assert from "node:assert/strict";

const stages = ["home","brief","board","preview","controls","retest","duration","reach","decision"];
const campaign = async page => {
  const selector=page.locator("#flight");
  await selector.waitFor();
  assert.equal(await selector.locator("option").count(),216);
  for(const n of [0,109,215]) {
    await selector.selectOption(String(n));
    await page.locator("#sample").focus();
    await page.keyboard.press("End");
    assert.ok(await page.locator("#sample").evaluate(s=>s.value===s.max && +s.value>0));
    assert.match(await page.locator("#instant").innerText(),/^\d+\.\d+ s$/);
  }
};

export async function orchard(page, prefix, files, scan, accessibility) {
  const studio=prefix+"hyperplane/studio/";
  const urls=new Set();
  async function checkLinks(){
    for(const url of await page.locator("a[href]").evaluateAll(as=>as.map(a=>a.href))){
      if(url.startsWith("https://developers.poki.com/") || url.startsWith("https://poki.com/"))continue;
      assert.ok(url.startsWith(prefix), "Unexpected destination "+url);
      const path=decodeURIComponent(new URL(url).pathname.slice(new URL(prefix).pathname.length));
      const asset=path.endsWith("/")||!path?path+"index.html":path;
      assert.ok(files.has(asset),"Missing workshop link "+asset);
      urls.add(asset);
    }
  }
  await page.setViewportSize({width:1366,height:850});
  await page.goto(studio);
  await page.waitForSelector("[data-action=watch]");
  for(const key of stages){
    if(key!=="home")await page.locator('.nav-next:visible,.actions a[href="#brief"]:visible').first().click();
    await page.waitForFunction(k=>document.body.dataset.mode===k,key);
    if(key==="preview"){
      await page.locator(".changer input").fill("24");
      assert.equal(await page.locator(".changer").evaluate(n=>n.style.getPropertyValue("--x")),"24%");
    }
    if(key==="controls"){
      await page.locator("#switchLabel").click();
      assert.match(await page.locator("#cueImage").getAttribute("src"),/\/v3\//);
    }
    if(key==="reach"){
      await page.locator("#scenario").selectOption("3");
      assert.equal(await page.locator("#projection").innerText(),"20,800,000");
    }
    await page.evaluate(()=>Promise.all(Array.from(document.images,i=>i.decode())));
    await scan(page,"Workshop "+key);
    await accessibility(page,"Workshop "+key);
    const trigger=key==="home"?"[data-action=watch]":"button.textlink[data-action]";
    await page.locator(trigger).click();
    await page.locator("dialog[open]").waitFor();
    if(key==="home"){
      const video=page.locator("video");
      await video.evaluate(v=>{v.muted=true;v.textTracks[0].mode="hidden"});
      await page.waitForFunction(()=>{
        const v=document.querySelector("video");
        return v?.currentTime>0 && v.textTracks[0].cues?.length>10;
      },null,{timeout:20000});
      assert.deepEqual(await video.evaluate(v=>[v.videoWidth,v.videoHeight,v.duration]),[1920,1080,96]);
      await video.evaluate(v=>v.currentTime=85);
      await page.waitForFunction(()=>{const v=document.querySelector("video");return v.currentTime>85.1&&!v.seeking});
      await video.evaluate(v=>v.pause());
    }
    if(key==="board")assert.equal(await page.locator("#body details").count(),6);
    if(key==="duration")await campaign(page);
    if(key==="reach"){
      await page.locator("#exposure").fill("20");
      assert.equal(await page.locator("#estimate").innerText(),"16,640,000");
    }
    await checkLinks();
    if(key!=="home")await accessibility(page,"Workshop dialog "+key);
    if(key==="decision"){
      await page.getByText("What happened on a clean installation?",{exact:true}).click();
      await page.locator("[data-action=time-second]").click();
      await campaign(page);
      await checkLinks();
    }
    await page.keyboard.press("Escape");
    await page.locator("dialog[open]").waitFor({state:"detached"});
  }
  for(const key of stages){
    await page.setViewportSize({width:390,height:844});
    await page.goto(studio+"#"+key);
    await page.waitForFunction(k=>document.body.dataset.mode===k,key);
    await page.evaluate(()=>Promise.all(Array.from(document.images,i=>i.decode())));
    await scan(page,"Workshop mobile "+key);
  }
  console.log("Workshop film, captions, nine chapters, six tickets, both 216-flight campaigns, audience assumptions and",urls.size,"destinations verified.");
}

export async function launchGame(page,prefix) {
  await page.setViewportSize({width:1120,height:700});
  await page.goto(prefix+"hyperplane/game/");
  await page.waitForFunction(()=>typeof window.flightTelemetry==="function");
  await page.keyboard.press("Enter");
  await page.waitForFunction(()=>flightTelemetry().phase==="aim");
  assert.ok(await page.locator("#space").evaluate(c=>!!c.getContext("webgl2")));
  await page.keyboard.down("Space");
  await page.waitForFunction(()=>flightTelemetry().charge>=0.999);
  await page.keyboard.up("Space");
  await page.waitForFunction(()=>flightTelemetry().phase==="flying" && flightTelemetry().speed>0);
  await page.keyboard.press("p");
  await page.waitForFunction(()=>flightTelemetry().phase==="paused");
  await page.locator("#resume").click();
  await page.waitForFunction(()=>flightTelemetry().phase==="bloom",null,{timeout:45000});
  const save=()=>page.evaluate(()=>localStorage.getItem("gravity-orchard-v1"));
  const value=await save();
  assert.ok(value);
  await page.goto(prefix+"hyperplane/studio/#reset");
  await page.getByRole("button",{name:"Clear this save"}).click();
  assert.equal(await save(),null);
  await page.getByRole("button",{name:"Restore the save"}).click();
  assert.equal(await save(),value);
  console.log("WebGL2 game reached its first blossom, paused, resumed and restored the campaign save.");
}
