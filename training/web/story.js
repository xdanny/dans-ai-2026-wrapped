"use strict";

const $ = selector => document.querySelector(selector);
const data = JSON.parse($("#payload").textContent);
const {cases, sft, loop} = data;
const escapeText = text => String(text ?? "").replace(/[&<>"']/g, char =>
  ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"})[char]);
const fmt = n => Number(n).toLocaleString("en-US");
const pct = (n, d) => (100 * n / d).toFixed(1) + "%";
const two = n => String(n).padStart(2, "0");
const dialog = $("#detail");
const link = (action, label) => `<button class="link" data-action="${action}">${label}<span aria-hidden="true">↗</span></button>`;
const jump = (href, label) => `<a class="link" href="${href}">${label}<span aria-hidden="true">↗</span></a>`;

const steps = [
  ["swimming", "Count the swimmers", "Ask a follow-up"],
  ["without", "Reverse the filter", "Ask for names"],
  ["names", "Keep the filter", "See a base reply"],
  ["pets", "Find the duplicate row", "Try a repair"],
  ["repair", "Find the missing column", "Show column roles"],
  ["roles", "Give a precise hint", "Compare SQL runs"],
  ["scores", "Compare SQL runs", "Explore Qwen4"],
  ["loop", "Repeat the middle blocks", "Score an edit"],
  ["reward", "Score a training episode", "See the test results"],
  ["paired", "Compare the solved tasks", "Start again"],
];
let current = 0;
let ownHistory = false;
let passes = 4;
let rewardState = {solved:true, edited:true, patch:true, verified:true, ops:28, budget:56, text:50, dup:0, prefix:0};

function slide(kicker, title, body, visual, actions, kind="") {
  return `<section class="scene ${kind}">
    <div class="copy">
      <p class="eyebrow">${kicker}</p><h1 id="headline">${title}</h1>
      <p class="intro">${body}</p>
      <div class="actions">${actions}</div>
    </div>
    <div class="visual">${visual}</div>
  </section>`;
}

function switcher(label, action, options, value) {
  return `<div role="group" aria-label="${label}" class="switcher">${options.map(([id,text]) =>
    `<button data-action="${action}" data-value="${id}" aria-pressed="${id === value}">${text}</button>`).join("")}</div>`;
}

function swimmer() {
  return `<svg class="swim-icon" viewBox="0 0 42 38" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="31" cy="12" r="4" fill="currentColor" stroke="none"/>
    <path d="M7 25 21 15l8 9M21 15l-7-8 9-4" stroke-width="4"/>
    <path d="M2 25q4-4 9 0t9 0 9 0 10 0M2 32q4-4 9 0t9 0 9 0 10 0"/>
  </svg>`;
}

function swimScene(turn) {
  const target = cases.swimming.turns[turn];
  const count = turn === 2 ? target.expected.rows.length : target.expected.rows[0][0];
  const positions = data.swimmers.map(([id, name, records]) => {
    const active = turn === 0 ? records > 0 : records === 0;
    const label = `Swimmer ${id}, ${name}, ${records} records${active ? ", selected" : ""}`;
    return `<div role="listitem" class="lane ${active ? 'selected' : ''}" aria-label="${escapeText(label)}" title="${escapeText(label)}">
       <span>${two(id)}</span><div class="track">${swimmer()}</div>
    </div>`;
  }).join("");
  const heading = [
    "How many swimmers <br>have a <em>record?</em>",
    "And how many <br>have <em>none?</em>",
    "What are <br><em>their names?</em>",
  ][turn];
  const body = [
    "Dan used supervised fine-tuning (SFT) to teach Qwen3.5 9B to plan before writing SQL. Here, 13 records belong to six people.",
    "The second question reverses the filter. The query now starts with all eight swimmers and removes anyone in the record table.",
    "“Their” still means swimmers with no record. The last query keeps that filter and swaps the count for a list of names.",
  ][turn];
  const result = turn === 2 ?
    `<div class="names">${target.expected.rows.map(([name]) => `<span>${escapeText(name)}</span>`).join("")}</div>` :
    `<div class="big-result"><strong>${count}</strong><span>of 8 swimmers<br>${turn === 0 ? "with a record" : "with no record"}</span></div>`;
  return slide(`SQL · Training example · Turn ${turn+1} of 3`, heading, body,
    `<figure aria-label="Result of the training SQL">${result}
       <div class="pool" role="list" aria-label="Eight swimmer IDs">${positions}</div>
       <figcaption>${["COUNT(DISTINCT swimmer_id)", "WHERE id NOT IN (SELECT swimmer_id FROM record)", "SELECT name · same filter"][turn]}</figcaption>
     </figure>`, link("inspect-sql", "Open the plan and SQL"), "swim");
}

function dog() {
  return `<svg viewBox="0 0 54 52" width="47" height="46" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linejoin="round" stroke-linecap="round">
    <path d="M15 12Q26 7 39 12L43 32C45 50 9 50 11 32Z" fill="#fcf1e4"/>
    <path d="M17 12 11 7Q5 9 3 25Q3 30 9 30ZM37 12l6-5q7 2 8 18 0 5-6 5Z" fill="currentColor"/>
    <path d="M20 24v1m14-1v1m-7 6v3m-5 1q2 3 5-1 3 4 5 1"/>
    <path d="M24 30h6l-3 3z" fill="currentColor"/>
  </svg>`;
}

function petScene() {
  const t = cases.pets.turns[1];
  const dogs = data.ownership.filter(([student]) => student === 1002);
  return slide("Base 9B · Recorded SQL · Seen dev data",
    "One student.<br>Two dogs.<br><em>One extra row.</em>",
    "Asked how many students had no cat, the model counted joined rows. Student 1002 appears twice, once for each dog.",
    `<figure aria-label="The model returned 34. There are 33 distinct students without a cat.">
      <div class="pair-figures">
        <div class="warm"><strong>${t.result.rows[0][0]}</strong><span>Rows counted</span></div>
        <span class="versus" aria-hidden="true">≠</span>
        <div><strong>${t.expected.rows[0][0]}</strong><span>Students</span></div>
      </div>
      <div class="pet-map">
        <span>Student <b>1002</b></span>
        <svg viewBox="0 0 104 102" preserveAspectRatio="none" aria-hidden="true"><path d="M0 51C55 51 35 15 104 15M0 51C55 51 35 87 104 87" stroke="currentColor" stroke-width="2" fill="none"/></svg>
        <div>${dogs.map(([,id])=>`<p>${dog()}Dog ${id}</p>`).join("")}</div>
      </div>
    </figure>`, link("inspect-sql", "Fix the count in SQLite"), "pet");
}

function repairScene(ok) {
  const item = cases.repair.variants.find(v => v.key === (ok ? "roles" : "recovery"));
  const visual = ok ?
    `<figure class="receipt"><p class="receipt-heading">France · Top customer</p>
        <div class="receipt-value"><strong>${item.result.rows[0][0]}</strong><b>${item.result.rows[0][1]}</b></div>
        <p class="code-line">country_code = 'FR'</p><p class="code-line">GROUP BY customers.name</p>
      </figure>` :
    `<figure class="receipt error"><p class="receipt-heading">SQLite · No such column</p>
      <div class="bad-key"><span>customers.</span><strong>customer_id</strong></div>
      <p class="code-line muted">The schema uses</p><p class="code-line">customers.id</p></figure>`;
  return slide(ok ? "Prompt only · Recorded diagnostic" : "Five-step adapters · Recorded diagnostic",
    ok ? "An explicit hint<br>gets <em>Alice.</em>" : "Can it fix an<br><em>empty result?</em>",
    ok ? "The prompt supplied FR, named the valid columns and told the model how to group them. That worked on this one synthetic case."
       : "A seeded query searched for “France” and returned no rows. Both small adapters tried to repair it with a column that doesn’t exist.",
    visual, link("inspect-sql", "Compare all five attempts"), "repair");
}

function bars(rows, key, denominator) {
  return `<div class="bars" aria-label="Recorded model scores">${rows.map((row,i) => {
    const n = row[key];
    return `<div class="bar-item ${i===2?"best":""}">
      <div class="bar-label"><span>${row.name}</span>${n==null ?
        '<span class="missing">No full run</span>' :
        `<span><small>${n} / ${denominator}</small><b>${pct(n,denominator)}</b></span>`}</div>
      <div class="bar-track ${n==null?"not-run":""}">${n==null?"":`<span style="width:${n/denominator*100}%"></span>`}</div>
    </div>`;
  }).join("")}</div>`;
}

function scoreScene() {
  const panel = sft.panels[ownHistory ? "generated" : "reference"];
  const rows = [...panel.rows];
  if (ownHistory) rows.push({name:"Brief → SQL"});
  return slide("Qwen3.5 9B · 680 local holdout turns",
    ownHistory ? "What if it uses<br><em>its own SQL?</em>" : "How much did<br><em>history matter?</em>",
    ownHistory ? "When earlier answers came from the model, direct SQL fell to 61 matches. The full brief run didn’t test this setting."
      : "With reference SQL for earlier turns, the brief pipeline matched 392 answers. It also restored missing schema context, so the plan alone can’t explain the difference.",
    `<figure>${switcher("Prior turns", "history", [["ref","Reference SQL"],["own","Model’s own SQL"]],ownHistory?"own":"ref")}
      ${bars(rows,"value",panel.turns)}
      <figcaption>Correct result values across 193 conversations</figcaption></figure>`,
    link("scores", "Inspect all runs") + jump("rebuild/index.html","5090 plan"), "scores");
}

function topology(t) {
  const start = 10, core = 160, end = 375;
  const stack = (offset,n,y,active) => Array.from({length:n}, (_,i) =>
    `<rect x="${offset+i*10}" y="${y}" width="6" height="43" rx="3" fill="${active?'#00755f':'#9bb2ad'}"/>`).join("");
  const count = 24 + 16*t;
  return `<svg class="topology" role="img" aria-label="12 opening blocks, 16 middle blocks repeated ${t} times, 12 final blocks. ${count} block visits." viewBox="0 0 505 144">
    <g fill="currentColor" text-anchor="middle" font-size="16"><text x="68" y="130">12 start</text><text x="239" y="130" fill="#006b57">16 × ${t} passes</text><text x="434" y="130">12 end</text></g>
    ${stack(start,12,53,false)}${stack(core,16,53,true)}${stack(end,12,53,false)}
    <path d="M132 74h17l-5-5m5 5-5 5m183-5h35l-5-5m5 5-5 5" fill="none" stroke="#4e6565" stroke-width="2"/>
    ${t===1?"":`<path d="M313 44v-8q0-18-18-18H182q-18 0-18 18v6l-6-7m6 7 6-7" fill="none" stroke="#00755f" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5"/>`}
  </svg>`;
}

function loopScene() {
  const adapted = passes === 4;
  return slide("Qwen4 · Looped Pi adapter",
    adapted ? "Four passes.<br><em>Half the speed.</em>" : "One pass.<br><em>Forty blocks.</em>",
    adapted ? "Dan trained the adapter with three passes through the middle 16 blocks. A fourth pass at inference brings the total to 88 block visits per token."
      : "The stock model visits each block once. The adapter can carry information back through the middle blocks without changing the base weights.",
    `<figure>
      ${switcher("Inference passes","passes",[[1,"Stock · T1"],[4,"Adapter · T4"]],passes)}
      ${topology(passes)}
      <div class="speed"><strong>${loop.reported_decode.tokens_per_second[passes].toFixed(1)}</strong><span>tokens / second</span></div>
      <figcaption>Reported on one RTX PRO 6000 Blackwell</figcaption>
     </figure>`,
    link("arms","See all seven settings") + jump("adapter/index.html","Adapter lab"), "loop");
}

function rewardParts(s) {
  return {
    verifier:s.solved ? 1 : 0,
    patch:s.edited && s.patch ? .02 : 0,
    verify:s.edited && s.verified ? .03 : 0,
    efficiency:s.solved ? .05*Math.max(0,1-s.ops/s.budget) : 0,
    silence:!s.edited && s.text < 20 ? -.06 : 0,
    duplicates:-.08*Math.min(1,3*Math.max(s.dup,s.prefix)/100),
  };
}
function shaped(s) {
  const {verifier,...parts} = rewardParts(s);
  return verifier + Math.max(-.14,Math.min(.10,Object.values(parts).reduce((a,b)=>a+b,0)));
}
function signed(n, decimals=3) { return (n>0?"+":"")+n.toFixed(decimals).replace("-","−"); }
function rewardFigure() {
  const raw = rewardState.solved?1:0;
  return `<figure class="reward-box">
     ${switcher("Binary verifier","solve",[[false,"Fails tests"],[true,"Passes tests"]],rewardState.solved)}
     <output id="reward-sum" aria-label="Illustrative shaped training reward">${shaped(rewardState).toFixed(3)}</output>
     <p class="muted" id="reward-split">${raw} from tests　${signed(shaped(rewardState)-raw)} from shaping</p>
     <label class="operation-label" for="ops">Operations <output id="op-num">${rewardState.ops} / ${rewardState.budget}</output></label>
     <input id="ops" type="range" min="0" max="${rewardState.budget}" value="${rewardState.ops}">
   </figure>`;
}

function rewardScene() {
  return slide("RLVR · Hypothetical training episode",
    "What earns<br><em>a reward?</em>",
    "For reinforcement learning with verifiable rewards, passing tests earns one point. Smaller adjustments reward edits and efficient solves during training only.",
    rewardFigure(), link("reward","Adjust the reward") + link("updates","8 training updates"), "reward");
}

function pairedScene() {
  const p = loop.panels.deep;
  const summary = p.summary;
  const wins = arm => p.tasks.filter(task=>disposition(task)===arm);
  const side = (arm, label) => `<div class="winning-list ${arm}">
    <strong>${summary[arm]}<small> / ${summary.valid}</small></strong><p>${label} solved</p>
    <ul>${wins(arm).map(t=>`<li><button data-action="task" data-value="${escapeText(t.id)}">${escapeText(t.repo.split("/").pop())}</button></li>`).join("")}</ul>
    </div>`;
  return slide("DeepSWE · Paired evaluation",
    "Same score.<br><em>Different fixes.</em>",
    "Each model solved three different tasks. We lost six of 113 pairs to three wrong commits and three verifier timeouts.",
    `<figure><div class="winners">${side("stock","Stock")}${side("loop","Adapter")}</div>
      <figcaption>The separate 16-task gate also tied at 6 each.</figcaption></figure>`,
    link("tasks","Explore all 153 task pairs") + jump("report.html#limits","Read the findings"), "paired");
}

function render(focus=false) {
  const views = [()=>swimScene(0),()=>swimScene(1),()=>swimScene(2),petScene,
                 ()=>repairScene(false),()=>repairScene(true),scoreScene,loopScene,rewardScene,pairedScene];
  const [id,title,next] = steps[current];
  $("#stage").innerHTML = views[current]();
  $("#stage").dataset.scene = id;
  $(".back").disabled = current === 0;
  $("#next").innerHTML = next + ' <span aria-hidden="true">→</span>';
  $("#position").innerHTML = `<span>${two(current+1)} <span class="muted">/ ${steps.length}</span></span>
    <span class="progress" aria-hidden="true"><span style="width:${(current+1)*100/steps.length}%"></span></span>
    <span class="offline">Offline replay</span>`;
  document.title = title + " · Dan’s AI 2026 wrapped";
  if (focus) {
    $("#stage").focus({preventScroll:true});
    window.scrollTo({top:0,behavior:"instant"});
  }
}

function navigate(step) {
  if (dialog.open) dialog.close();
  current = (Math.max(0,step)) % steps.length;
  if (current === 0) {
    ownHistory = false;
    passes = 4;
    resetRewards();
  }
  const hash = "#"+steps[current][0];
  if (location.hash !== hash) location.hash = hash;
  else render(true);
}

function fromHash() {
  if (location.hash === "#stage") return $("#stage").focus();
  if (dialog.open) dialog.close();
  current = Math.max(0, steps.findIndex(s=>"#"+s[0]===location.hash));
  render(true);
}

function start() {
  window.addEventListener("hashchange",fromHash);
  document.addEventListener("keydown",event=>{
    if (dialog.open && event.key === "Escape" && event.target.id === "search") {
      event.preventDefault();
      dialog.close();
      return;
    }
    if (dialog.open || event.altKey || event.metaKey || event.ctrlKey ||
        event.target.closest("input,select,textarea,summary,[contenteditable]")) return;
    if (event.key === "ArrowRight") navigate(current+1);
    else if (event.key === "ArrowLeft") navigate(current-1);
    else if (event.key === "Home") navigate(0);
    else if (event.key === "End") navigate(steps.length-1);
    else return;
    event.preventDefault();
  });
  document.addEventListener("click",event=>{
    const button = event.target.closest("button[data-action]");
    if (!button || button.disabled) return;
    const {action,value} = button.dataset;
    if (action==="next") return navigate(current+1);
    if (action==="back") return navigate(current-1);
    if (action==="jump") return navigate(+value);
    if (action==="close") return dialog.close();
    if (["history","passes","solve"].includes(action)) {
      if (action==="history") ownHistory = value === "own";
      if (action==="passes") passes = Number(value);
      if (action==="solve") rewardState.solved = value === "true";
      render();
      $(`button[data-action="${action}"][aria-pressed=true]`).focus({preventScroll:true});
      return;
    }
    inspect(action,value);
  });
  document.addEventListener("input",event=>{
    if (event.target.id==="ops") {
      rewardState.ops = Number(event.target.value);
      $("#op-num").textContent=rewardState.ops+" / "+rewardState.budget;
      $("#reward-sum").textContent=shaped(rewardState).toFixed(3);
      const raw = +rewardState.solved;
      $("#reward-split").textContent=raw+" from tests　"+signed(shaped(rewardState)-raw)+" from shaping";
    }
  });
  setupDetails();
  fromHash();
}
