// Results come from the archived experiments. Only the small example database
// executes fresh queries here. No model or external server is called.
const $ = selector => document.querySelector(selector);
const $$ = selector => Array.from(document.querySelectorAll(selector));
const el = (name, className, value) => {
  const node = document.createElement(name);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
};

let swimming;
let launched = false;
const codingLinks = ["#coding", "#coding-results", "#loop", "#fixes"];
const methods = $$(".recipes button");
const exampleFor = button => document.getElementById(button.getAttribute("aria-controls"));
const linkedMethod = () => methods.find(button => "#" + exampleFor(button).id === location.hash);
function selectMethod(chosen) {
  for (const button of chosen.closest(".recipes").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button === chosen));
    exampleFor(button).hidden = button !== chosen;
  }
}
function showCase() {
  if (location.hash === "#main" && $(".experiments [aria-current]")) return;
  const method = linkedMethod();
  const panel = method ? method.closest("article").dataset.case : codingLinks.includes(location.hash) ? "coding" : "sql";
  for (const article of $$("main article")) article.hidden = article.dataset.case !== panel;
  if (method) selectMethod(method);
  for (const link of $$(".experiments a")) {
    if (link.hash === "#" + panel) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  document.title = (panel === "coding" ? "Coding with RLVR" : "SQL fine-tuning") + " · Post-training · Dan’s AI 2026 wrapped";
  if (panel === "sql" && swimming && !launched) {
    launched = true;
    swimmerDemo(swimming);
  }
}

for (const link of $$('a[href="#sql"], a[href="#coding"]')) {
  link.addEventListener("click", event => {
    if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    if (location.hash !== link.hash) history.pushState(null, "", link.hash);
    showCase();
    if (link.closest(".continue")) $(".experiments [aria-current]").focus({ preventScroll: true });
    window.scrollTo(0, 0);
  });
}
showCase();
window.addEventListener("popstate", showCase);
window.addEventListener("hashchange", showCase);

// A pair of horizontal bars, each measured outwards from the model name.
// Keep the exact denominator visible, including when the scoring rule changes.
function makeChart(target, headers, labels) {
  const table = el("table");
  const head = table.createTHead().insertRow();
  for (const text of headers) {
    const th = el("th", "", text);
    th.scope = "col";
    head.append(th);
  }
  const body = table.createTBody();
  const cells = labels.map(([label, hint]) => {
    const row = body.insertRow();
    const category = el("th", "", label);
    if (hint) category.append(el("small", "", hint));
    category.scope = "row";
    row.append(category);
    return ["left", "right"].map(side => {
      const col = el("td", side);
      const number = el("strong"), pct = el("span", "pct");
      const track = el("div", "track"), bar = el("span");
      track.setAttribute("aria-hidden", "true");
      track.append(bar);
      col.append(number, pct, track);
      if (side === "left") row.prepend(col);
      else row.append(col);
      return (score, n) => {
        const missing = score === undefined;
        col.classList.toggle("missing", missing);
        number.textContent = missing ? "No run" : score;
        pct.textContent = missing ? "" : (100 * score / n).toFixed(1) + "%";
        track.hidden = missing;
        // Never invent a minimum bar for a tiny value or a zero.
        bar.style.width = missing ? "0" : (100 * score / n) + "%";
      };
    });
  });
  target.replaceChildren(table);
  return triples => triples.forEach(([a, b, n], i) => {
    cells[i][0](a, n);
    cells[i][1](b, n);
  });
}

function toggle(attribute, update) {
  const buttons = $$("[data-" + attribute + "]");
  function select(chosen) {
    for (const button of buttons) button.setAttribute("aria-pressed", String(chosen === button));
    update(chosen.dataset[attribute]);
  }
  for (const button of buttons) button.addEventListener("click", () => select(button));
  select(buttons.find(button => button.getAttribute("aria-pressed") === "true"));
}

// Keep all paths visible as choices, including the two separate SQL controls.
// The worked example changes in place, without changing the scores below it.
for (const button of methods) {
  button.addEventListener("click", () => {
    selectMethod(button);
    const example = exampleFor(button);
    history.replaceState(null, "", "#" + example.id);
    if (matchMedia("(max-width:900px)").matches && example.getBoundingClientRect().top > innerHeight / 2) {
      button.scrollIntoView({block:"start"});
    }
  });
}

function methodCharts({sql, coding}) {
  function bar(container, name, value, total, selected = false) {
    const row = el("li", selected ? "chosen" : "");
    const track = el("span", "rail");
    const fill = el("i");
    track.setAttribute("aria-hidden", "true");
    fill.style.width = (value / total * 100) + "%";
    track.append(fill);
    row.append(el("span", "", name), track, el("strong", "", value + " / " + total));
    container.append(row);
  }
  const names = ["Original", "Direct · 5 steps", "Repair · 5 steps"];
  sql.repair.scores.forEach((value,i) => bar($("#repair-bars"), names[i], value, sql.repair.turns, i === 2));
  const labels = {
    B0_stock_t1:"Original · 1 pass", P0_u01_t1:"Adapter · 1 pass", L_s1a_t4:"Pre-RL bridge · 4",
    LP_u01_d1_t4:"No carry · 4", LP_u01_t3:"Both · 3 passes", LP_u01_t4:"Both · 4 passes",
    LP_u01_t5:"Both · 5 passes"
  };
  for (const [key,label] of Object.entries(labels)) {
    bar($("#setting-bars"), label, coding.settings[key], coding.scores.selection.valid, key === "LP_u01_t4");
  }
  // Keep the scale fixed when switching from logged to illustrative values.
  const extent = Math.max(...coding.firstGroup.map(row => Math.abs(row.advantage)));
  const cells = coding.firstGroup.map(({tokens,reward},i) => {
    const row = $("#attempt-rows").insertRow();
    const key = el("th", "", i + 1);
    key.scope = "row";
    row.append(key, el("td","",tokens.toLocaleString("en-US")), el("td","", reward ? "Pass" : "Fail"));
    const cell = row.insertCell();
    const wrap = el("div", "advantage");
    const track = el("span", "axis");
    track.setAttribute("aria-hidden", "true");
    const fill = el("i");
    track.append(fill);
    const number = el("strong");
    wrap.append(track, number);
    cell.append(wrap);
    return advantage => {
      const side = advantage > 0 ? "+" : "−";
      row.className = advantage > 0 ? "gain" : "loss";
      fill.style.width = 50 * Math.abs(advantage) / extent + "%";
      number.textContent = side + Math.abs(advantage).toFixed(2);
    };
  });
  const mean = values => values.reduce((total,x) => total + x, 0) / values.length;
  const scores = coding.firstGroup.map(row => row.reward);
  const centered = scores.map(x => x - mean(scores));
  const sd = Math.sqrt(mean(centered.map(x => x*x)));
  toggle("reward", mode => {
    const logged = mode === "trained";
    cells.forEach((show,i) => show(logged ? coding.firstGroup[i].advantage : centered[i]/sd));
    $("#reward-context").textContent = logged
      ? "The trainer added a small bonus for a test or build after an edit and a penalty for repeated commands. An attempt that scored above its group average got a positive advantage, and training made its actions more likely."
      : "This version uses only the test results. Subtract the group average of 0.5 and divide by the standard deviation of 0.5. Both failed attempts get −1 and both passing attempts get +1.";
  });
}

function charts({sql, coding}) {
  const sqlChart = makeChart($("#sql-bars"),
    ["Reference prior SQL", "Model", "Generated prior SQL"],
    [["Base 9B"], ["Direct SQL"], ["Brief + SQL"]]);
  toggle("score", mode => {
    const pairs = sql.reference.map((r, i) => [r[mode], sql.generated[i]?.[mode], sql[mode]]);
    sqlChart(pairs);
    const [a,b,n] = pairs[1], original = pairs[0][1], brief = pairs[2][0];
    const whole = mode === "dialogs";
    const unit = whole ? " chats" : " turns";
    $("#sql-label").textContent = whole ? "Whole chats" : "Matching turns";
    $("#sql-scale").textContent = whole
      ? "Out of " + n + " chats, where every turn must match. The brief adapter has no full run with generated prior SQL."
      : "Out of " + n + " turns in 193 chats. The brief adapter has no full 680-turn run with generated prior SQL.";
    $("#sql-result").replaceChildren(
      "Direct SQL training raised Qwen from ",
      el("strong", "", original + " to " + b),
      " matching" + unit + " out of " + n + " when it used its own earlier queries as history. With CoSQL’s reference queries as history, direct SQL matched ",
      el("strong", "", a),
      unit + " and the structured brief matched ",
      el("strong", "", brief), "."
    );
  });

  const panels = ["selection", "gate", "deep"].map(key => coding.scores[key]);
  const codeChart = makeChart($("#code-bars"), ["Original", "Tasks", "With adapter"], [
    ["Selection", panels[0].valid + " tasks"],
    ["Gate set", panels[1].valid + " tasks"],
    ["DeepSWE", panels[2].valid + " tasks"]
  ]);
  toggle("wins", mode => {
    const unique = mode === "unique";
    codeChart(panels.map(r => [unique ? r.stockOnly : r.stock, unique ? r.loopOnly : r.loop, r.valid]));
    $("#coding-label").textContent = unique ? "Unique fixes" : "Tasks solved";
    $("#coding-scale").textContent = unique
      ? "Only one model passed the task tests. This excludes 7 shared wins in selection, 4 in the gate set and none on DeepSWE."
      : "A task counts as solved when its patch passes the verifier tests. Bar length shows the share solved in each set.";
  });
}

function swimmerDemo({seed, queries}) {
  let worker, request = 0, timeout;
  const buttons = $$("[data-filter]");
  function fail() {
    clearTimeout(timeout);
    worker?.terminate();
    for (const button of buttons) button.disabled = true;
    $("#runtime").textContent = "SQLite unavailable";
    $("#pool-count").textContent = "Cannot run this example";
    $("#pool-caption").textContent = "Reload the page in a browser with WebAssembly and Web Workers enabled to run the SQLite example.";
  }
  try {
    worker = new Worker(new URL("swim.js", import.meta.url));
  } catch {
    fail();
    return;
  }
  worker.onerror = fail;
  worker.onmessage = ({ data }) => {
    if (request !== data.index) return;
    clearTimeout(timeout);
    if (data.failed) { fail(); return; }
    const selected = new Set(data.matches);
    const lanes = $("#lanes");
    const count = selected.size;
    $("#runtime").textContent = "SQLite " + data.sqlite;
    $("#pool-count").textContent = count + " of " + data.rows.length + " swimmers";
    if (!lanes.children.length) {
      const max = Math.max(...data.rows.map(row => row[1]));
      for (const [name, records] of data.rows) {
        const lane = el("li");
        const check = el("i", "", "✓");
        check.setAttribute("aria-hidden", "true");
        const water = el("span", "water");
        water.setAttribute("aria-hidden", "true");
        water.style.gridTemplateColumns = "repeat(" + max + ", 1fr)";
        for (let i=0; i<records; i++) water.append(el("span"));
        lane.append(check, el("span", "swimmer", name), water, el("span", "entries", records));
        lanes.append(lane);
      }
    }
    for (const [i, [name, records]] of data.rows.entries()) {
      const found = selected.has(name);
      const lane = lanes.children[i];
      lane.classList.toggle("matched", found);
      lane.setAttribute("aria-label", name + ", " + records + " records, " + (found ? "in result" : "excluded"));
    }
    const notes = {
      without: "The reference filter keeps the same two swimmers with no record and returns their names instead of a count.",
      with: "The query still runs, but the reversed filter returns six swimmers who have records and drops both target names.",
      all: "Without the filter the query returns all eight swimmers, six more than the two target rows."
    };
    $("#pool-caption").textContent = notes[data.filter];
    $("#lanes").setAttribute("aria-busy", "false");
  };
  toggle("filter", filter => {
    const statement = queries[filter];
    $("#query").textContent = statement.replace(" WHERE", "\nWHERE").replace(" (SELECT", "\n  (SELECT");
    $("#lanes").setAttribute("aria-busy", "true");
    clearTimeout(timeout);
    timeout = setTimeout(fail, 15000);
    worker.postMessage({seed, statement, filter, index: ++request});
  });
}

// Twelve input layers, sixteen middle layers revisited on each pass, then twelve
// final layers. The copper marks are the four final-pass Pi sites plus block 31.
function graph(kind, attrs, value) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", kind);
  for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, val);
  if (value !== undefined) node.textContent = value;
  return node;
}

function loopDemo(speed) {
  const plot = $("#circuit-path");
  toggle("depth", choice => {
    const n = Number(choice);
    const lineY = i => n === 1 ? 84 : 38 + i * 32;
    const start = lineY(0), last = lineY(n - 1);
    const group = graph("g", {});
    let visit = 0;
    function drawRow(x, y, size, mode, pi) {
      for (let i = 0; i < size; i++) {
        const accent = pi && (mode === "middle" ? i % 4 === 3 : i === 3);
        const block = graph("rect", {
          x:x + 10 * i, y:y-8, rx:1.75, width:7, height:16,
          class:accent ? "active-layer" : mode
        });
        block.style.animationDelay = visit++ * 15 + "ms";
        group.append(block);
      }
    }
    function arrow(from, to, y) {
      group.append(graph("path", {
        d:"M"+from+" "+y+" H"+to+" m-5 -4 5 4 -5 4", class:"flow"
      }));
    }
    for (const [x, text] of [[66, "12 in"], [240, "16 middle"], [414, "12 out"]]) {
      group.append(graph("text", {x,y:14,"text-anchor":"middle"}, text));
    }
    drawRow(8,start,12,"outer",false);
    arrow(130,152,start);
    for (let i = 0; i < n; i++) {
      const y = lineY(i);
      if (i) {
        group.append(graph("path", {
          d:"M324 "+(y-32)+" q15 0 15 8 t-15 8 H156 q-15 0 -15 8 t15 8 m-5 -4 5 4 -5 4", class:"flow carry"
        }));
      }
      drawRow(162,y,16,"middle",n > 1 && i === n - 1);
    }
    arrow(326,348,last);
    drawRow(355,last,12,"outer",n > 1);
    plot.replaceChildren(group);
    $("#circuit-title").textContent = "Qwen4 reads 12 input layers, visits 16 middle layers " + (n === 1 ? "once" : "four times") + ", then reads 12 output layers.";
    $("#visits").textContent = 12 + n * 16 + 12;
    $("#speed").textContent = speed[choice].toFixed(1);
    $("#loop-legend").textContent = n === 1
      ? "Base Qwen4-35B-A3B passes through each of its 40 layers once."
      : "Orange marks the tool-use adapter on four layers of the last pass and one layer after the loop.";
  });
}

function issueBoard(tasks) {
  const grid = $("#issue-grid");
  const winner = row => row.stock.reward ? "original" : row.loop.reward ? "adapted" : "";
  const buttons = [];
  let active;
  function show(index) {
    if (active !== undefined) {
      buttons[active].tabIndex = -1;
      buttons[active].setAttribute("aria-pressed","false");
    }
    active = index;
    buttons[index].setAttribute("aria-pressed","true");
    buttons[index].tabIndex = 0;
    const row = tasks[index];
    $("#task-name").textContent = row.repo;
    $("#task-number").textContent = (index + 1) + " / " + tasks.length;
    $("#task-id").textContent = row.id;
    const table = $("#task-usage tbody");
    table.replaceChildren();
    for (const [label,key] of [["Model calls","turns"],["Tool operations","primitive_ops"],["Output tokens","output_tokens"]]) {
      const tr = table.insertRow();
      const h = el("th", "", label);
      h.scope = "row";
      tr.append(h);
      for (const trial of [row.stock,row.loop]) tr.insertCell().textContent = trial[key].toLocaleString("en-GB");
    }
    function verdict(trial) {
      const stop = {turn_cap:"model or tool call limit", token_cap:"output or context token limit", timeout:"timeout"}[trial.classification];
      return (trial.reward ? "passed" : "failed") + (stop ? " (" + stop + ")" : "");
    }
    $("#task-result").textContent = "Original " + verdict(row.stock) + ". Adapter " + verdict(row.loop) + "." + (row.reused ? " The original result came from an earlier run." : "");
  }
  for (const [i, row] of tasks.entries()) {
    const state = winner(row);
    const button = el("button", state);
    button.type = "button";
    button.setAttribute("aria-label","Task " + (i + 1) + ", " + row.repo + ", " + (state === "original" ? "original only" : state === "adapted" ? "adapter only" : "both failed"));
    button.setAttribute("aria-pressed","false");
    button.tabIndex = -1;
    button.addEventListener("click", () => show(i));
    button.addEventListener("keydown", event => {
      const cols = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
      const delta = {ArrowLeft:-1, ArrowRight:1, ArrowUp:-cols, ArrowDown:cols, Home:-i, End:tasks.length-1-i}[event.key];
      if (typeof delta !== "number") return;
      event.preventDefault();
      const next = Math.max(0, Math.min(tasks.length - 1, i + delta));
      show(next);
      buttons[next].focus();
    });
    grid.append(button);
    buttons.push(button);
  }
  const wins = tasks.map((row, i) => winner(row) ? i : null).filter(i => i !== null);
  $("#next-fix").addEventListener("click", () => show(wins.find(i => i > active) ?? wins[0]));
  show(wins[0]);
}

async function start() {
  const response = await fetch(new URL("results.json", import.meta.url));
  if (!response.ok) throw new Error("Missing experiment data");
  const data = await response.json();
  methodCharts(data);
  charts(data);
  loopDemo(data.coding.speed);
  issueBoard(data.coding.tasks);
  swimming = data.swimming;
  showCase();
  const anchor = location.hash;
  if (linkedMethod() || ["#sql-results", "#coding-results", "#loop", "#fixes", "#swimmers"].includes(anchor)) {
    // Let the browser restore the previous scroll position and load the fonts
    // before aligning a deep link with the freshly drawn charts.
    if (document.readyState !== "complete") {
      await new Promise(resolve => window.addEventListener("load", resolve, {once:true}));
    }
    await document.fonts.ready;
    requestAnimationFrame(() => {
      if (location.hash === anchor) {
        const element = document.getElementById(anchor.slice(1));
        if (linkedMethod() && matchMedia("(min-width:901px)").matches) window.scrollTo(0,0);
        else element.scrollIntoView();
      }
    });
  }
}
start().catch(() => {
  const status = $("#load-status");
  status.textContent = "The results file didn’t load. Reload this page to load the charts and queries.";
  status.hidden = false;
});
