// Make a printable team report from the article itself. No web server or remote requests.
import {launch,root} from "./browser.mjs";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";

const output=join(root,".local/tmp/pdfs");
const draft=process.argv.includes("--draft");
if(!draft)execFileSync(process.env.PYTHON||"python3",["-B","report/compose.py","--check"],{cwd:root});
const css=["assets/lab.css","report/report.css","quality/handout.css"]
  .map(path=>readFileSync(join(root,path),"utf8").split("@media print{")[0]).join("\n");
const browser=await launch();
try{
  const page=await browser.newPage({viewport:{width:794,height:1123},reducedMotion:"reduce"});
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("console",m=>{if(m.type()==="error")errors.push(m.text())});
  await page.route("**/*",route=>{
    if(route.request().url().startsWith(pathToFileURL(root+"/").href))return route.continue();
    errors.push("Outbound request");return route.abort();
  });
  await page.goto(pathToFileURL(join(root,"report/index.html")).href);
  await page.emulateMedia({media:"print"});
  // Preserve shared colors and the article's comparison figures, replacing the generic print rules.
  await page.locator("link[rel=stylesheet]").evaluateAll(links=>links.forEach(l=>l.remove()));
  await page.addStyleTag({content:css});
  const titles=await page.evaluate(async draft=>{
    const $=q=>document.querySelector(q);
    const node=(name,cls,value)=>{
      const e=document.createElement(name);if(cls)e.className=cls;
      if(value)e.textContent=value;return e;
    };
    const icon=(src,alt="")=>{const e=node("img");e.src=src;e.alt=alt;return e};
    const slices=(selector,...markers)=>{
      const children=[...$(selector).children].filter(n=>!n.matches(".chapter-link,.action"));
      const cut=markers.map(m=>children.findIndex(n=>n.matches(m)));
      if(cut.some((n,i)=>n<0||(i&&n<=cut[i-1])))throw Error("Check page boundaries for "+selector);
      return [0,...cut].map((n,i)=>children.slice(n,cut[i]??children.length));
    };
    const article=node("article");
    const headings=[];
    function sheet(chapter,source,items,style=""){
      const number=headings.push(chapter);
      const section=node("section","paper "+style);section.id="page-"+number;
      const header=node("header","folio");
      header.append(icon("../assets/mark.svg"),node("b","","Dan’s AI 2026 wrapped"),node("span","",number===1?"Team edition":chapter));
      const footer=node("footer","folio");
      footer.append(node("span","",source),node("b","",String(number).padStart(2,"0")+" / 08"));
      const body=node("div","content");
      body.append(...items);
      section.append(header,body,footer);article.append(section);
      return body;
    }
    const [intro,clock,handover]=slices("#taxi","#clock","#handover");
    const [sql,rlvr]=slices("#training","#rlvr");
    const [game,reach]=slices("#game","details");
    const [next]=slices("#next");
    const extra=$("#evidence details");
    if(!extra&&!draft)throw Error("Missing registered results.");
    if(extra){
      extra.remove();
      const interval=extra.querySelector("p");
      interval.classList.add("cluster");
      clock.push(interval);
      extra.querySelector("summary").textContent="What if the grading rule changed?";
    }
    const directory=$(".directory");
    [...directory.querySelectorAll("a")].forEach((a,i)=>{
      a.querySelector("i").textContent=["02","05","07"][i];
      a.setAttribute("href","#page-"+[2,5,7][i]);
    });
    const opener=node("div","open-lab");
    opener.append(node("strong","","Try the three demos on your laptop"),
      node("p","","In the project folder run python3 lab.py --open. The recorded examples work offline. The paths in each footer point to supporting material in the same folder."));
    sheet("What held up on the next run?","Dan Suman   /   December 2026",[$(".intro"),directory,opener],"cover");
    sheet("01   /   Learning a skill","pipeline/studio/   ·   pipeline/timing/",intro,"teachers");
    sheet("01   /   New data","pipeline/study/PROTOCOL.md   ·   pipeline/studio/pairs.html",clock,"test-data");
    const [story,lead,panel,annotation,appendix]=handover;
    if(!story.matches("#handover")||!panel.matches("figure")||!appendix.matches("details"))
      throw Error("The handover section has changed");
    sheet("01   /   Handover","pipeline/studio/traces.html   ·   pipeline/recheck.py",
        [story,lead,panel,...(extra?[extra]:[]),annotation],"audit");
    sheet("02   /   Supervised fine-tuning","training/report.pdf   ·   training/reproduction/",sql,"sql");
    sheet("02   /   Verifiable rewards","training/story/   ·   training/adapter/policy.html",rlvr,"rlvr");
    sheet("03   /   Design review","hyperplane/studio/   ·   hyperplane/film/hyperplane.mp4",game,"controls");
    const [interventions,title,...body]=reach;
    if(!title.matches("#reach"))throw Error("Check the game chapter");
    const chart=node("figure","reach-chart");
    chart.append(node("figcaption","","What a change in monthly exposure would mean"));
    for(const [label,width,value] of [["25% see the listing",100,"20.80M"],["20% see the listing",80,"16.64M"]]){
      const row=node("div","reach-row"), track=node("span");
      const fill=node("i");fill.style.width=width+"%";track.append(fill);
      row.append(node("span","",label),track,node("b","",value));chart.append(row);
    }
    const takeaway=node("div","after");takeaway.append(...next);
    sheet("03   /   Release decision","hyperplane/docs/REACH.md   ·   hyperplane/docs/EVIDENCE.md",
        [title,...body.slice(0,2),chart,...body.slice(2),interventions,takeaway],"projection");
    document.body.replaceChildren(article);
    document.title="Dan’s AI 2026 wrapped · Project report";
    for(const b of document.querySelectorAll(".choices"))b.remove();
    for(const block of document.querySelectorAll("[hidden]"))block.hidden=false;
    for(const d of document.querySelectorAll("details")){
      const box=node("div","disclosure");
      for(const child of [...d.children])box.append(child.matches("summary")?node("h4","",child.innerText||child.textContent):child);
      d.replaceWith(box);
    }
    for(const a of document.querySelectorAll("a[href]")){
      const href=a.getAttribute("href");
      if(href.startsWith("#page-")||href.startsWith("https://"))continue;
      a.removeAttribute("href");
      a.textContent=a.textContent.replace(/ *[↗→] *$/,"");
    }
    for(const flag of document.querySelectorAll(".flag"))flag.textContent=flag.textContent.trim();
    for(const b of document.querySelectorAll(".paper:not(.cover) .kicker"))if(!b.closest(".after"))b.remove();
    const cue=$(".controls .cue img").cloneNode(true);
    cue.className="landscape";
    $(".controls .answers").before(cue);
    for(const img of document.querySelectorAll(".cue img")){
      const crop=node("div","detail");img.replaceWith(crop);crop.append(img);
    }
    // Preserve the words of both interactive states and label them for paper readers.
    for(const [id,title] of Object.entries({
      existing:"Using the existing database",empty:"Using an empty database",
      expert:"Expert history",own:"The model’s own history",conflict:"Build 2",aligned:"Build 3"
    }))$("#"+id).prepend(node("strong","state-title",title));
    for(const el of document.querySelectorAll(".disclosure figure"))el.classList.remove("stages");
    const h=$(".rlvr h3");
    h.after(icon("../assets/passes.svg","A signal moving through the same middle layers several times"));
    await document.fonts.ready;
    await Promise.all([...document.images].map(img=>img.decode()));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    return headings;
  },draft);
  const sizes=await page.evaluate(()=>{
    const list=[];
    for(const [index,sheet] of Array.from(document.querySelectorAll(".paper")).entries()){
      const wrap=sheet.querySelector(".content"),box=wrap.getBoundingClientRect();
      let over=0;
      for(const el of wrap.querySelectorAll("h1,h2,h3,h4,p,pre,td,caption,figcaption,.score,.state")){
        if(el.scrollWidth>el.clientWidth+1)over++;
      }
      const spare=Math.floor(box.bottom-wrap.lastElementChild.getBoundingClientRect().bottom);
      list.push({sheet:index+1,spare,over});
    }
    return list;
  });
  console.log("Unused vertical pixels",sizes.map(s=>s.spare).join(", "));
  const issues=sizes.filter(s=>s.spare<0||s.over);
  if(issues.length)console.log("Layout issues",issues);
  assert.deepEqual(errors,[]);
  mkdirSync(output,{recursive:true});
  await page.pdf({path:join(output,"handout.pdf"),preferCSSPageSize:true,printBackground:true,tagged:true,outline:false});
  writeFileSync(join(output,"handout-chapters.json"),JSON.stringify(titles));
  if(!draft)assert.deepEqual(issues,[]);
} finally {await browser.close()}
