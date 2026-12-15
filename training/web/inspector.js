let activeQuery, workerInstance, workerTimer, engineCode, requestID = 0;
let taskPanel = "deep", selectedTask = "", filter = "all", selectedMetric = "value";
const inspector = $("#body");
const titles = {reference:"Reference history", generated:"Model’s own SQL", proxy:"Seen development",
                recovery:"Recovery · 43 turns", context:"Context · 43 turns"};
const labels = {selection:"Selection · 24", gate:"Gate · 16", deep:"DeepSWE · 113"};
const outcomes = {all:"All pairs",changes:"Different solves",stock:"Stock only",loop:"Adapter only",
                  both:"Both solved",neither:"Neither solved",missing:"Excluded"};
const description = {
  swimming:"Training target from CoSQL. Its short plan and SQL were supervision labels.",
  pets:"Recorded base Qwen3.5 9B on a previously seen development dialogue. Each prompt used reference SQL for earlier turns.",
  repair:"Recorded responses on a synthetic, seeded failure. The first two use five-step adapters. The other three change only the prompt.",
};

function openPanel(title, html, cls="") {
  stopWorker();
  const already = dialog.open;
  const previous = already && document.activeElement?.id;
  $("#dialog-title").textContent=title;
  dialog.className=cls;
  inspector.innerHTML=html;
  if (!already) dialog.showModal();
  else if (previous && document.getElementById(previous)) {
    document.getElementById(previous).focus({preventScroll:true});
  }
  inspector.scrollTop=0;
}
function selectControl(id,label,choices,value) {
  return `<label class="picker">${label}<select id="${id}">${Object.entries(choices).map(([k,name])=>
    `<option value="${escapeText(k)}" ${String(value)===k?"selected":""}>${escapeText(name)}</option>`).join("")}</select></label>`;
}
function table(headers, rows, label) {
  return `<div class="scroll" tabindex="0" role="region" aria-label="${escapeText(label)}"><table aria-label="${escapeText(label)}">
    <thead><tr>${headers.map(x=>`<th scope="col">${escapeText(x)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(row=>`<tr>${row.map(x=>`<td>${escapeText(x===null?"NULL":x)}</td>`).join("")}</tr>`).join("")}</tbody>
    </table></div>`;
}
function resultHTML(result, label="Query result") {
  if (result.error) return `<p class="fault">${escapeText(result.error)}</p>`;
  if (!result.rows.length) return '<p class="muted">0 rows</p>';
  return table(result.columns,result.rows,label);
}
const disclosure = (title,details) => `<details><summary>${title}</summary>${details}</details>`;
const pre = text => `<pre>${escapeText(text)}</pre>`;

function showSQL(id, turnIndex, variant=0) {
  const c=cases[id], t=c.turns[turnIndex], v=c.variants?.[variant];
  const prediction=v||t;
  const statement=prediction.generated || t.reference;
  const result=prediction.result || t.expected;
  const isTarget=id==="swimming", repair=id==="repair";
  const caption=isTarget?"Training label":repair? v.label+" · "+v.method : "Recorded base 9B";
  let plan="", extra="";
  if (isTarget) {
    const original=t.target.split("\nSQL:\n")[0];
    const key=turnIndex === 0 ? "metrics_or_measures:" : "filters:";
    const field=original.split("\n").find(line=>line.startsWith(key));
    plan = `<details class="brief"><summary>Training plan · QUERY_BRIEF</summary>${pre(original)}</details>
      <p class="plan-field"><code>${escapeText(field)}</code></p>`;
    extra = disclosure("Earlier turns and original schema",pre(c.context) + c.turns.slice(0,turnIndex).map(
        row=>pre(row.question+"\n"+row.reference)).join(""));
  } else if (repair) {
    extra=disclosure("Seeded failure and visible prompt",
        pre(c.prompts[v.prompt].map(m=>m.role.toUpperCase()+"\n"+m.content).join("\n\n"))) +
      disclosure("Published record",pre(v.run+".json\n"+v.field+"[0].generated_sql")+
        '<p><a href="report.html#repair">Read the experimental limits</a></p>');
  } else {
    extra=disclosure("What the model saw",pre("Write only the SQLite query that answers the question.\n\n"+c.context)+
      c.turns.slice(0,turnIndex).map(r=>pre(r.question+"\n"+r.reference)).join("")+pre(t.question)) +
      disclosure("Why the count changed",`<p>Student 1001 owns the only cat. A left join produces two non-cat rows for student 1002. On these rows, counting unique students removes one duplicate. Using EXCEPT also handles a student who owns both a cat and a dog.</p>
        ${table(["Student","Pet","Type"],data.ownership,"Pets and owners")}`);
  }
  const options=repair
    ? selectControl("variant","Recorded attempt",Object.fromEntries(c.variants.map((row,i)=>[i,row.label+" · "+row.method])),variant)
    : selectControl("turn","Conversation",Object.fromEntries(c.turns.map((row,i)=>[i,(i+1)+" · "+row.question])),turnIndex);
  const suggest=id==="pets" && turnIndex===1 ?
    '<button class="link" data-action="distinct">Try DISTINCT</button>' : "";
  const summary=result.value===undefined?"Re-executed label":result.value?
    (result.strict?"Values and column labels match":"Values match · labels differ"):"Value mismatch";
  activeQuery={id,turnIndex,variant,statement,reference:t.reference,database:c.database};
  openPanel(c.title,`<p class="muted">${description[id]}</p>
    <div class="form-row">${options}</div>
    ${repair?`<p><b>Customer request</b>　Show revenue for France.</p><p class="muted">${escapeText(t.question)}</p>`:""}
    ${plan}
    <label class="editor-title" for="edit-sql">${caption}</label>
    <textarea id="edit-sql" rows="${Math.min(7,Math.max(3,Math.ceil(statement.length/65)+1))}" spellcheck="false" autocapitalize="off">${escapeText(statement)}</textarea>
    <div class="editor-actions">
      <button class="primary" data-action="execute" id="execute">Run SQLite</button>
      ${suggest}
      ${!isTarget?'<button class="link" data-action="reference">Use reference</button>':""}
      <button class="link" data-action="restore">Reset</button>
    </div>
    <div class="results" role="status" id="query-output">
      <h3>Saved SQLite result <span>${summary}</span></h3>${resultHTML(result)}
    </div>
    <p class="small muted">Run a single SELECT on a fresh copy of the demo tables. Editing SQL never calls a model.</p>
    ${extra}
    ${disclosure("Tables available in the editor",pre(data.seeds[c.database]))}
    ${!isTarget?disclosure("Reference answer",pre(t.reference)+resultHTML(t.expected,"Reference answer")):""}
    ${disclosure("Run the local model",pre(`python3 -B demo.py live-sql ${id} --arm ${isTarget?"brief":"base"}${repair?" --prompt "+(v.key==="direct"?"recovery":v.key):""}`)+
     '<p>This command needs a running local model server. Add <code>--html "$HOME/sql-run.html"</code> to save a new presentation of the response. See <a href="LIVE.md">the runner guide</a>.</p>')}
  `,"sql-dialog");
}

function stopWorker() {
  requestID++;
  if (workerInstance) workerInstance.terminate();
  clearTimeout(workerTimer);
  workerInstance=null;
}
async function runSQLite() {
  stopWorker();
  const request = requestID;
  const sql=$("#edit-sql").value, seed=data.seeds[activeQuery.database];
  const label=$("#query-output"), run=$("#execute");
  label.innerHTML='<p>Running SQLite locally…</p>';
  run.disabled=true;
  const finish = result => {
    if (request!==requestID) return;
    stopWorker();
    run.disabled=false;
    label.innerHTML=`<h3>Local SQLite result <span>${result.error?"Query failed":fmt(result.rows.length)+" row"+(result.rows.length===1?"":"s")}</span></h3>${resultHTML(result)}`;
    if (label.getBoundingClientRect().bottom > inspector.getBoundingClientRect().bottom) {
      label.scrollIntoView({block:"nearest"});
    }
  };
  try {
    if (!engineCode) {
      const gzipBytes = Uint8Array.from(atob($("#engine").textContent),c=>c.charCodeAt(0));
      const stream = new Blob([gzipBytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      engineCode=await new Response(stream).text();
    }
    if (request!==requestID) return;
    const url=URL.createObjectURL(new Blob([engineCode,"\n",$("#worker").textContent],{type:"text/javascript"}));
    try {workerInstance=new Worker(url);}
    finally {URL.revokeObjectURL(url);}
    workerInstance.onmessage = event => finish(event.data);
    workerInstance.onerror = () => finish({error:"SQLite could not start in this browser. Use demo.py query or reset to the recorded result."});
    workerTimer=setTimeout(()=>finish({error:"This query exceeded the two-second demo limit."}),2000);
    workerInstance.postMessage({seed,sql});
  } catch {
    finish({error:"This browser cannot run the local editor. Try a current browser or use demo.py query."});
  }
}

function showScores(key) {
  const panel=sft.panels[key];
  const notes={
    reference:"Earlier turns supplied reference SQL. The current target stayed hidden. The older direct inputs lacked schema context. Row matching alone cannot isolate the effect of the brief.",
    generated:"The models carried their own previous SQL into each follow-up. There is no comparable 680-turn brief rollout in this release.",
    proxy:"The first 100 development dialogues were already used in development. These scores are a diagnostic.",
    recovery:"A bounded 12-dialogue slice with the model’s own SQL and 31 later turns. The recovery adapter tied base. Both five-step adapters are separate from the full training runs.",
    context:"A separate 12-dialogue test of schema alone versus added semantic context. The same 43 row identities were used across these conditions. The extra context hurt the brief adapter.",
  };
  const names={value:"Correct values",strict:"Values + labels",syntax:"Parsed SQL",whole:"Whole conversation"};
  const n=selectedMetric==="whole"?panel.dialogs:panel.turns;
  const rows=panel.rows.map(row=>[row.name,...Object.keys(names).map(k=>
     row[k]===undefined?"—":row[k]+" / "+(k==="whole"?panel.dialogs:panel.turns)),row.ms?Math.round(row.ms)+" ms":"—"]);
  const graph=panel.rows.map(row=>[row.name,row[selectedMetric]]);
  openPanel("SQL experiments",`
    <div class="form-row">${selectControl("score-split","Run",titles,key)}
      ${selectControl("metric","Measure",names,selectedMetric)}</div>
    <p>${notes[key]}</p>
    <div class="inspect-chart">${graph.map(([name,value])=>`<div><span>${name}</span>
      <span class="bar-track"><span style="width:${value===undefined?0:100*value/n}%"></span></span>
      <b class="nums">${value===undefined?"—":pct(value,n)}</b></div>`).join("")}</div>
    ${table(["Run","Values","Strict","Parsed","Whole","Mean latency"],rows,"Published SQL counts")}
    <p class="small muted">A dash means the source did not report this field. The whole-conversation measure requires every scored turn to match. The published rates determine these integer counts.</p>
    <p>${jump("report.html#sql","Read the score definitions")}　${jump("rebuild/index.html","5090 reconstruction plan")}</p>`);
}


function showArms() {
  const arms={
    B0_stock_t1:"Stock", P0_u01_t1:"Pi only", L_s1a_t4:"Bridge before RL",
    LP_u01_d1_t4:"Cross-pass state blocked", LP_u01_t3:"Joint · training depth",
    LP_u01_t4:"Joint · selected", LP_u01_t5:"Joint · five passes",
  };
  const rows=Object.entries(loop.freeze.ext24_ablation_scoreboard).map(([id,d])=>{
    const t=Number(id.slice(-1));
    return [arms[id],t,24+t*16,d.solves+" / "+d.n,d.mean_turns,fmt(d.mean_out_tokens)];
  });
  openPanel("Which setting moved on?",`<p>The team compared seven settings on 24 development tasks. The first joint update scored highest at four passes and was frozen before the two evaluation runs.</p>
    ${table(["Setting","Passes","Block visits","Solved","Turns¹","Tokens¹"],rows,"Selection scoreboard")}
    <p class="small muted">¹ Per-task means. This is the published selection scoreboard. A Pi-only and a T3 transport error were recorded as zero. The public T3 file has a T4-looking model alias. The selected T4 has its own file and alias.</p>
    ${disclosure("What the adapter changes",`<p>The frozen base has 40 blocks. Learned bridges pass information between visits to blocks 12–27. Rank-32 Pi updates act on the final visit to blocks 15, 19, 23 and 27, and once on block 31. The unified checkpoint has ${fmt(data.models.release.parameters.joint)} parameters.</p>`)}
    <p>${jump("adapter/index.html","Inspect the T4 sidecar")}　${jump("report.html#loop","Read the architecture notes")}</p>`);
}

function showUpdates() {
  const rows=loop.updates.map(u=>[u.iteration,u.step,u.completed_groups,u.groups,u.solves+" / "+u.attempts,
    u.mean_kl.toFixed(5),u.dev8===null?"—":u.dev8+" / 8"]);
  openPanel("Eight training updates",`
    <p>Each update took two optimizer steps at three passes. Of 41 completed rollout groups, the trainer selected 29 groups of four attempts. Those 116 attempts produced 77 solves.</p>
    ${table(["Update","Step","Groups","Used","Selected solves","Mean KL","Dev 8"],rows,"Training updates")}
    <p class="small muted">The selected groups shaped the updates. They cannot estimate held-out accuracy. KL measures drift from a reference distribution. Dev 8 is a recurring development check. Dashes reflect missing fields in the iteration history.</p>
    ${disclosure("Why update two was repeated",`<p>An earlier update produced mean KL of about 0.491. The team discarded it, tightened clipping and changed several settings. The retained replay recorded 0.00882. That comparison cannot attribute the drop to one setting.</p>`)}
    <p>${jump("report.html#training","Read the training notes")}</p>`);
}
function resetRewards() {
  rewardState={solved:true,edited:true,patch:true,verified:true,ops:28,budget:56,text:50,dup:0,prefix:0};
}
function rewardDetail() {
  const parts=rewardParts(rewardState);
  const names={verifier:"Verifier",patch:"Nonempty edit",verify:"Verified after edit",efficiency:"Solved efficiency",
               silence:"No edit and little text",duplicates:"Repeated commands"};
  return `<output id="detail-total">${shaped(rewardState).toFixed(3)}</output>
    <dl>${Object.entries(parts).map(([k,v])=>`<div><dt>${names[k]}</dt><dd>${signed(v)}</dd></div>`).join("")}</dl>`;
}
function showReward() {
  const flags={solved:"Tests pass",edited:"Made an edit",patch:"Nonempty patch",verified:"Verified after editing"};
  const ranges={ops:"Operations",text:"Tool turns with text",dup:"Duplicate commands",prefix:"Repeated prefixes"};
  openPanel("Build a training reward",`
    <p>This calculator uses hypothetical behavior. The evaluation files expose the binary verdict, without all the inputs needed to recover an episode’s shaped reward.</p>
    <div class="reward-detail">
      <div>
        ${Object.entries(flags).map(([k,v])=>`<label class="flag"><input type="checkbox" data-reward="${k}" ${rewardState[k]?"checked":""}>${v}</label>`).join("")}
        ${Object.entries(ranges).map(([k,v])=>`<label class="range">${v}
          <output id="out-${k}">${rewardState[k]}${k==="ops"?" / 56":"%"}</output>
          <input type="range" min="0" max="${k==="ops"?56:100}" value="${rewardState[k]}" data-reward="${k}">
          </label>`).join("")}
      </div>
      <div class="breakdown" id="breakdown" aria-live="polite">${rewardDetail()}</div>
    </div>
    <p class="small muted">This illustration uses the code’s fallback budget of 56 operations. The text ratio counts nonfinal tool turns. The later test panels allowed 64 operations. Shaping stays between −0.14 and +0.10.</p>
    <div class="actions"><button class="link" data-action="reset-reward">Reset example</button>${jump("report.html#reward","See the formula")}</div>`);
}


function disposition(task) {
  const a=task.stock, b=task.loop;
  if ([a,b].some(r=>r.classification==="transport_error" || r.reward===null)) return "missing";
  return ["neither","loop","stock","both"][2*a.reward+b.reward];
}
function showTasks() {
  const panel=loop.panels[taskPanel], s=panel.summary;
  const bound=s.excluded?
    "A complete 113-task difference is unknown. Assigning the missing verdicts either way permits "+signed(s.attainable_pp[0],2)+" to "+signed(s.attainable_pp[1],2)+" points.":"";
  openPanel("Paired code tasks",`<div class="form-row">
     ${selectControl("task-panel","Run",labels,taskPanel)}
     ${selectControl("task-filter","Show",outcomes,filter)}
     </div>
     <p><b>Stock ${s.stock} / ${s.valid}　 Adapter ${s.loop} / ${s.valid}</b></p>
     <p class="muted small">${s.both} shared · ${s.stockOnly} stock only · ${s.loopOnly} adapter only · ${s.neither} neither · ${s.excluded} excluded</p>
     <label class="picker">Find a task<input type="search" id="search" placeholder="Repository or task name" autocomplete="off"></label>
     <div id="task-picker"></div><div id="task-detail"></div>
     ${disclosure("Paired uncertainty",`<p>Adapter minus stock ${signed(s.difference_pp,2)} percentage points. The 95% repository-family bootstrap interval spans ${signed(s.ci95_pp[0],2)} to ${signed(s.ci95_pp[1],2)} points. Two-sided McNemar p = ${s.mcnemar_p}. ${bound}</p>`)}
     ${jump("report.html#pairs","Read the pairing rules")}`);
  taskPicker();
}


function taskPicker() {
  const search=$("#search").value.trim().toLowerCase();
  const matches=loop.panels[taskPanel].tasks.filter(t=>{
    const key=disposition(t);
    return (filter==="all" || filter===key || (filter==="changes" && ["stock","loop"].includes(key))) &&
           (t.id+" "+t.repo+" "+t.language).toLowerCase().includes(search);
  });
  if (!matches.length) {
    $("#task-picker").innerHTML='<p role="status">No matching tasks. Change the filter or search.</p>';
    $("#task-detail").innerHTML="";
    return;
  }
  if (!matches.some(t=>t.id===selectedTask)) selectedTask=(matches.find(t=>["stock","loop"].includes(disposition(t)))||matches[0]).id;
  $("#task-picker").innerHTML=selectControl("task",matches.length+(matches.length===1?" task":" tasks"),
    Object.fromEntries(matches.map(t=>[t.id,t.id+" · "+outcomes[disposition(t)]])),selectedTask);
  taskDetails();
}
function taskDetails() {
  const t=loop.panels[taskPanel].tasks.find(row=>row.id===selectedTask);
  const fill=x=>x==null?"—":fmt(x);
  const rows=["stock","loop"].map((arm,i)=>{
    const r=t[arm];
    return [i?"Adapter":"Stock", (r.reward===null || r.classification==="transport_error")?"Unknown":r.reward?"Pass":"Fail",
      r.classification.replaceAll("_"," "),fill(r.turns),fill(r.primitive_ops),fill(r.output_tokens),
      r.patch===null?"—":r.patch?"Yes":"No"];
  });
  $("#task-detail").innerHTML=`<h3>${escapeText(t.repo)} <span>Recorded language · ${escapeText(t.language)}</span></h3>
    ${table(["Model","Verifier","Stop label","Turns","Ops","Tokens","Patch"],rows,"Two attempts for this task")}
    <p class="small muted">${disposition(t)==="missing"?
      "A transport failure excludes this task on both sides. A missing verdict is unknown.":
      "The verifier determines a solve. A turn or token limit can still leave a passing patch."}
      ${t.earlier_panel?"This task was also on an earlier stock diagnostic panel.":""}</p>`;
}
function showChapters() {
  openPanel("Chapters", `<ol class="chapters">${steps.map(([id,text],i)=>
    `<li><button data-action="jump" data-value="${i}" ${i===current?'aria-current="step"':""}>
      <span>${two(i+1)}</span>${text}<span aria-hidden="true">→</span></button></li>`).join("")}</ol>
    <p class="muted small">Use ← and → to move through the story. Escape closes details.</p>
    <p>${jump("story/index.html","Try the two grading decisions")} · ${jump("report.html","Full report and sources")}</p>`,"chapters-dialog");
}
function inspect(action,value) {
  switch(action) {
    case "chapters": return showChapters();
    case "inspect-sql":
      if (current<3) return showSQL("swimming",current);
      if (current===3) return showSQL("pets",1);
      return showSQL("repair",0,current===5?4:0);
    case "execute": return runSQLite();
    case "reference": $("#edit-sql").value=activeQuery.reference;return runSQLite();
    case "distinct":
      $("#edit-sql").value=activeQuery.statement.replace(/count\s*\(\s*\*\s*\)/i,"COUNT(DISTINCT T1.stuid)");
      return runSQLite();
    case "restore": return showSQL(activeQuery.id,activeQuery.turnIndex,activeQuery.variant);
    case "scores":selectedMetric="value";return showScores(ownHistory?"generated":"reference");
    case "arms":return showArms();
    case "updates":return showUpdates();
    case "reward":return showReward();
    case "reset-reward":resetRewards();return showReward();
    case "task":
    case "tasks":taskPanel="deep";filter="all";selectedTask=value||"";return showTasks();
  }
}
function setupDetails() {
  dialog.addEventListener("close",()=>{
    stopWorker();
    if (current===8 && $(".reward-box")) {
      $(".reward-box").outerHTML=rewardFigure();
    }
  });
  dialog.addEventListener("click",event=>{if(event.target===dialog)dialog.close();});
  inspector.addEventListener("change",e=>{
    const {id,value}=e.target;
    if (id==="variant") showSQL("repair",0,Number(value));
    if (id==="turn") showSQL(activeQuery.id,Number(value));
    if (id==="score-split") showScores(value);
    if (id==="metric") {selectedMetric=value;showScores($("#score-split").value);}
    if (id==="task-panel") {taskPanel=value;filter="all";selectedTask="";showTasks();}
    if (id==="task-filter") {filter=value;taskPicker();}
    if (id==="task") {selectedTask=value;taskDetails();}
  });
  inspector.addEventListener("input",e=>{
    if (e.target.id==="search") taskPicker();
    if (e.target.id==="edit-sql") {
      stopWorker();
      $("#execute").disabled=false;
      $("#query-output").innerHTML='<p class="muted">Edited SQL. Run the query to see new rows.</p>';
    }
    const key=e.target.dataset.reward;
    if (!key) return;
    if (e.target.type==="checkbox") rewardState[key]=e.target.checked;
    else {
      rewardState[key]=+e.target.value;
      $("#out-"+key).textContent=e.target.value+(key==="ops"?" / 56":"%");
    }
    $("#breakdown").innerHTML=rewardDetail();
  });
}
