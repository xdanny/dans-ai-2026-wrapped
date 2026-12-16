"use strict";
// Without JavaScript each state stays fully readable, including in printed copies.
for(const panel of document.querySelectorAll("[data-toggle]")){
  const choices = panel.querySelector(".choices");
  const controls = [...choices.querySelectorAll("button[aria-controls]")];
  const states = controls.map(button => document.getElementById(button.getAttribute("aria-controls")));
  if(!states.every(node=>node && panel.contains(node)))continue;
  const choose = active => controls.forEach((button,index)=>{
    const selected = index===active;
    button.setAttribute("aria-pressed",String(selected));
    states[index].hidden=!selected;
  });
  controls.forEach((button,index)=>button.addEventListener("click",()=>choose(index)));
  choices.hidden=false;
  choose(0);
}
