"use strict";
(() => {
  const $ = q => document.querySelector(q);
  const articles=[...document.querySelectorAll("article")];
  const pad=x=>String(x).padStart(2,"0");
  const controls=$("#controls"), jump=$("#contents"), prompt=$("#prompt");
  const fromUrl=()=>Math.max(0,articles.findIndex(a=>a.id===location.hash.slice(1)));
  let current=fromUrl();
  function show(n){
    current=Math.min(articles.length-1,Math.max(0,n));
    const a=articles[current];
    for(const [i,t] of articles.entries())t.hidden=i!==current;
    $("#prev").disabled=current===0;$("#next").disabled=current===articles.length-1;
    $("#counter").textContent=pad(current+1)+" / "+pad(articles.length);
    $("#counter").setAttribute("aria-label","Slide "+(current+1)+" of "+articles.length+". Jump to a slide");
    $("#announcer").textContent="Slide "+(current+1)+". "+a.querySelector("h1,h2").textContent;
    $("#demo").setAttribute("href",a.dataset.demo);
    $("#demo").textContent=a.dataset.label+" ↗";
    $("#prompt p").textContent=a.querySelector("aside").textContent;
    for(const [i,b] of [...jump.querySelectorAll("li button")].entries())b.setAttribute("aria-current",String(i===current));
    if(location.hash!=="#"+a.id)history.replaceState(null,"","#"+a.id);
    document.documentElement.scrollTop=0;
  }
  function notes(open){
    prompt.hidden=!open;$("#notes").setAttribute("aria-expanded",String(open));
  }
  function contents(){
    if(jump.open)return jump.close();
    jump.showModal();jump.querySelector('button[aria-current="true"]').focus();
  }
  async function full(){
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else if(document.fullscreenEnabled)await document.documentElement.requestFullscreen();
    }catch{ $("#full").hidden=true; }
  }
  for(const [i,a] of articles.entries()){
    const n=document.createElement("b");n.textContent=pad(i+1)+" / "+pad(articles.length);
    a.querySelector("footer").append(n);
    const li=document.createElement("li"), button=document.createElement("button");
    button.textContent=a.dataset.chapter;button.onclick=()=>{jump.close();show(i)};
    li.append(button);jump.querySelector("ol").append(li);
    a.setAttribute("aria-label","Slide "+(i+1)+" · "+a.dataset.chapter);
  }
  $("#prev").onclick=()=>show(current-1);
  $("#next").onclick=()=>show(current+1);
  $("#counter").onclick=contents;
  $("#notes").onclick=()=>notes(prompt.hidden);
  $("#full").onclick=full;$("#full").hidden=!document.fullscreenEnabled;
  $("#prompt button").onclick=()=>{notes(false);$("#notes").focus()};
  $("#contents>div button").onclick=()=>jump.close();
  addEventListener("hashchange",()=>show(fromUrl()));
  addEventListener("keydown",ev=>{
    if(ev.metaKey||ev.altKey||ev.ctrlKey||ev.defaultPrevented||jump.open)return;
    const k=ev.key.toLowerCase();
    if(k===" "&&ev.target.closest("button,a"))return;
    if(["arrowright","pagedown"," "].includes(k))show(current+1);
    else if(["arrowleft","pageup"].includes(k))show(current-1);
    else if(k==="home")show(0);
    else if(k==="end")show(articles.length-1);
    else if(k==="g")contents();
    else if(k==="f")full();
    else if(k==="n")notes(prompt.hidden);
    else if(k==="escape")notes(false);
    else if(k==="d")$("#demo").click();
    else return;
    ev.preventDefault();
  });
  let touch=null;
  $("#deck").addEventListener("touchstart",ev=>{touch=ev.touches.length===1?ev.touches[0]:null},{passive:true});
  $("#deck").addEventListener("touchend",ev=>{
    if(!touch||ev.changedTouches.length!==1)return;
    const dx=ev.changedTouches[0].clientX-touch.clientX,dy=ev.changedTouches[0].clientY-touch.clientY;
    if(Math.abs(dx)>65&&Math.abs(dx)>Math.abs(dy)*1.8)show(current+(dx<0?1:-1));
    touch=null;
  },{passive:true});
  $("#deck").classList.add("presenting");controls.hidden=false;show(current);
})();
