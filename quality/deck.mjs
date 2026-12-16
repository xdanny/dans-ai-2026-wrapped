// Check the editable presentation with no server. Materialize the PDF only on request.
import {launch,root} from "./browser.mjs";
import {existsSync,mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";

const output=join(root,".local/tmp/pdfs");
const draft=process.argv.includes("--draft"), print=process.argv.includes("--print");
const uri=pathToFileURL(join(root,"guide/deck.html")).href;
const browser=await launch();
try{
  const errors=[];
  const ctx=await browser.newContext({viewport:{width:1440,height:874}});
  await ctx.route("**/*",route=>{
    if(route.request().url().startsWith("file://"))return route.continue();
    errors.push("Outbound request");
    return route.abort();
  });
  const page=await ctx.newPage();page.setDefaultTimeout(5000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("console",m=>{if(m.type()==="error")errors.push(m.text())});
  await page.goto(uri);
  await page.waitForSelector("#deck.presenting");
  const parts=await page.locator("article").evaluateAll(els=>els.map(a=>({
    id:a.id,title:a.dataset.chapter,link:a.dataset.demo,
    heading:a.querySelector("h1,h2").textContent,notes:a.querySelector("aside").textContent
  })));
  assert.equal(parts.length,16);assert.equal(new Set(parts.map(p=>p.id)).size,parts.length);
  for(const s of parts){
    assert.ok(s.title && s.heading && s.notes.length>55 && s.link.startsWith("../"),s.id);
    if(!draft){
      const path=join(root,"guide",s.link.split(/[?#]/)[0]);
      assert.ok(existsSync(path),s.link);
    }
  }
  await page.keyboard.press("ArrowRight");assert.equal(new URL(page.url()).hash,"#wait");
  await page.keyboard.press("n");assert.equal(await page.locator("#prompt").isVisible(),true);
  await page.keyboard.press("Escape");assert.equal(await page.locator("#prompt").isVisible(),false);
  await page.keyboard.press("g");await page.locator("#contents li button").nth(7).click();
  assert.equal(new URL(page.url()).hash,"#there");
  await page.reload();await page.waitForSelector("#there");
  assert.equal(await page.locator("#demo").getAttribute("href"),parts[7].link);
  await page.keyboard.press("End");assert.equal(await page.locator("#next").isDisabled(),true);
  await page.keyboard.press("Home");assert.equal(await page.locator("#prev").isDisabled(),true);
  for(const [width,height] of [[1440,874],[1280,720],[1024,768],[844,390],[390,844],[320,640]]){
    await page.setViewportSize({width,height});
    await page.keyboard.press("Home");
    for(const [n,s] of parts.entries()){
      if(n>0)await page.keyboard.press("ArrowRight");
      await page.waitForSelector("#"+s.id);
      const issues=await page.evaluate(()=>{
        const article=document.querySelector("article:not([hidden])");
        const bounds=article.getBoundingClientRect();
        const body=article.querySelector(".body");
        const top=article.querySelector("header").getBoundingClientRect().bottom;
        const bottom=article.querySelector("footer").getBoundingClientRect().top;
        const warnings=[];
        if(document.documentElement.scrollWidth>innerWidth+1)warnings.push("horizontal overflow");
        if([...document.images].some(i=>!i.complete||!i.naturalWidth))warnings.push("image load");
        if(innerWidth>=640||innerWidth>innerHeight){
          if(document.documentElement.scrollHeight>innerHeight+1)warnings.push("vertical overflow");
          if(body.scrollHeight>body.clientHeight+1)warnings.push("crowded slide");
        }
        for(const el of article.querySelectorAll("h1,h2,h3,p,pre,td,figcaption,.ledger span,table,svg")){
          const box=el.getBoundingClientRect();
          if(box.top<top-1||box.bottom>bottom+1||box.left<bounds.left-1||box.right>bounds.right+1||el.scrollWidth>el.clientWidth+1){
            warnings.push("overlap "+el.tagName+" "+el.textContent.trim().slice(0,35));
          }
        }
        return warnings;
      });
      if(issues.length)errors.push([width,s.id,issues]);
    }
    console.log("Inspected",parts.length,"slides at",width,"×",height);
  }
  if(print){
    mkdirSync(output,{recursive:true});
    await page.setViewportSize({width:1440,height:874});
    await page.emulateMedia({media:"print"});
    await page.evaluate(async()=>{ await document.fonts.ready; await Promise.all([...document.images].map(i=>i.decode())) });
    await page.pdf({path:join(output,"deck.pdf"),printBackground:true,preferCSSPageSize:true,
                    tagged:true,displayHeaderFooter:false});
    writeFileSync(join(output,"chapters.json"),JSON.stringify(parts.map(p=>p.title)));
  }
  if(!draft){
    assert.equal(JSON.parse(readFileSync(join(root,"pipeline/study/results/index.json"))).complete,true);
    assert.ok(!(await page.locator("#outcome").textContent()).includes("study is running"));
  }
  if(errors.length){console.error(errors);process.exitCode=1}
  else console.log("Slide keyboard, navigation, responsive layout and offline checks passed.");
} finally{await browser.close()}
