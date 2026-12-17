import {createDatabase, readCatalog} from "./database.mjs";
import {checksFor, steps as deliverySteps} from "./analyst.mjs";
import {render} from "./results.mjs";

const $ = selector => document.querySelector(selector);
const editor = $("#sql");
const source = $("#highlight");
const tables = $("#tables");
const dbt = $("#dbt");
const run = $("#run");
const PILOT_PLAN = "fa13b28a85ab676f05a4753bc6c8a38bdadbacce17322278a81e0a790132452a";
const PILOT_BUDGET = 900;
const samples = new Map([["retail","2011-12-a"], ["retail-2011-12-b","2011-12-b"]]);
const deliveries = new Set(["deliveries", "deliveries-d"]);
const taxis = new Set(["taxi", "taxi-august"]);
const arms = {alone:"Qwen4 alone", base:"Qwen4 + base skill", augmented:"Qwen4 + augmented skill", sol:"Headless Sol"};
const submittedModels = new Set(["ledger", "exceptions", "cashbook", "product_leaders"]);
const routeKeys = ["dataset", "build", "pair", "side", "model", "example", "table", "schema", "budget", "plan"];
const encoder = new TextEncoder();
const privateText = /[\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]|:\/\/|@[\w-]+\.|(?:^|[\s'"`(])(?:~?\/[a-z_]|[a-z]:[\\/]|\\\\)|(?:\.\.|\.local|\.git|\.codex)\/|\/users\/|\/home\/|\/tmp\/|\/private\/|\/var\/|localhost|127\.0\.0\.1|<script|-----BEGIN|\b(?:api[_-]?key|password|passwd|secret|access[_-]?token|bearer|authorization|env_var|getenv)\b|\b(?:sk-[\w-]{12,}|gh[pousr]_[\w-]+|github_pat_|AKIA[A-Z0-9]{16}|xox[baprs]-|[a-z0-9+/=_-]{52,})/i;
const params = new URLSearchParams(location.search);
const drafts = new Map();
const lastModel = new Map(), lastQuery = new Map();
const draftKey = () => dataset.id + "/" + (example.id ?? example.table ?? (example.build || "reference") + "/" + example.model);
const defaultScope = $("#scope").textContent;
const count = n => n.toLocaleString("en-US");
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
if (mac) $("#shortcut").textContent = "⌘ + Enter";
let catalog, dataset, example, database;
let sequence = 0, pending = false, deadline, lastSQL, editedResult, selectedStatement;
let loadingData = false, resultNote;

function el(tag, text, style) {
  const item = document.createElement(tag);
  item.textContent = text;
  if (style) item.className = style;
  return item;
}

function route(panel = {}) {
  const url = new URL(location.href);
  url.search = "";
  url.searchParams.set("dataset", dataset.id);
  if (example.model) url.searchParams.set("model", example.model);
  else if (example.table) url.searchParams.set("table", example.table);
  else url.searchParams.set("example", example.id);
  if (example.build) url.searchParams.set("build", example.build);
  if (dataset.verifiedPilot && dataset.comparison) {
    for (const [k, v] of Object.entries(dataset.comparison)) url.searchParams.set(k, v);
  }
  if (panel.schema) url.searchParams.set("schema", panel.schema);
  if (url.href !== location.href) history.replaceState(null, "", url);
}

function showStatus(title, detail, loading, error = "") {
  for (const id of ["#grid", "#chart", ".switch", ".answer-bottom", "#stale", "#takeaway", "#verdict"]) {
    $(id).hidden = true;
  }
  $("#notice").hidden = false;
  $(".loader").hidden = !loading;
  $("#notice-title").textContent = title;
  $("#notice-detail").textContent = detail;
  $("#problem").hidden = !error;
  $("#problem").textContent = error;
  $("#announce").textContent = title + " " + detail;
  $("#answer").setAttribute("aria-busy", String(loading));
}

function showError(error, setup) {
  let message = error.message || String(error);
  if (setup) {
    showStatus("The tables didn’t open.", "Check your connection to the site, then select Run query to try again.", false, message);
    return;
  }
  if (/file system operations are disabled|access to .* disabled|external access|extension by running/i.test(message)) {
    showStatus("Only the included tables are available.", "Select Tables to see their names. External files and new extensions are disabled.", false);
    return;
  }
  // SQL is wrapped in a subquery one line after an outer SELECT. Renumber
  // DuckDB's diagnostic so it points at the text in the editor.
  message = message.replace(/LINE (\d+):/g, (_, n) => "Line " + Math.max(1, Number(n) - 1) + ":");
  showStatus("Check your query.", "Edit the SQL and select Run query, or select Reset.", false, message.slice(0, 900));
}

function invalidate() {
  clearTimeout(deadline);
  sequence++;
  database?.stop();
  database = undefined;
  loadingData = false;
  $("#schema").disabled = true;
}

function updateButtons() {
  $("#reset").disabled = editor.value === example.sql && lastSQL === editor.value && !selectedStatement;
  $("#check").disabled = pending || !editor.value.trim();
  run.disabled = !pending && !editor.value.trim();
  const picked = editor.value.slice(editor.selectionStart, editor.selectionEnd).trim();
  const subset = picked && picked !== editor.value.trim();
  $("#run span").textContent = pending ? "Stop" : subset ? "Run selection" : "Run query";
}

function controls(running) {
  pending = running;
  updateButtons();
  run.classList.toggle("running", running);
  $("#shortcut").textContent = running ? "Esc" : mac ? "⌘ + Enter" : "Ctrl + Enter";
  $("#answer").setAttribute("aria-busy", String(running));
}

function cancel(expired = false, opening = false) {
  invalidate();
  controls(false);
  if (expired && opening) showStatus("Loading took too long.", "Select Run query to reload DuckDB and the tables.", false);
  else if (expired) showStatus("Stopped after 15 seconds.", "Filter the input or return fewer rows, then select Run query.", false);
  else showStatus("Query stopped.", "Your SQL is still in the editor. Edit it and select Run query when ready.", false);
}

function announceStale() {
  const dirty = lastSQL !== editor.value;
  if (dirty) $("#verdict").hidden = true;
  $("#takeaway").hidden = dirty || !resultNote || selectedStatement;
  $("#stale").hidden = !(dirty || editedResult || selectedStatement);
  $("#stale").textContent = dirty ? "Run to update" : selectedStatement ? "Selection" : "Edited SQL";
}

function verdict({actual, expected, missing, extra}) {
  const report = $("#verdict");
  const passed = !missing && !extra;
  report.classList.toggle("differs", !passed);
  let title, detail;
  if (example.test) {
    title = passed ? "No failing rows" : count(actual) + (actual === 1 ? " failing row" : " failing rows");
    detail = "Expected 0";
  } else {
    title = passed ? count(expected) + " rows match" : count(actual) + (actual === 1 ? " row" : " rows") + " returned, " + count(expected) + " expected";
    detail = count(missing) + " missing · " + count(extra) + " extra";
  }
  report.replaceChildren(el("strong", title), el("span", detail));
  report.hidden = false;
  $("#announce").textContent += " " + title + ". " + detail + ".";
}

async function execute(manual = false, openSchema, check = false) {
  // An example change during the initial download shares the same worker.
  if (pending && !loadingData) invalidate();
  clearTimeout(deadline);
  const id = ++sequence;
  const {selectionStart, selectionEnd, value} = editor;
  const selection = manual && !check ? value.slice(selectionStart, selectionEnd).trim() : "";
  const sql = selection || value;
  const filename = (example.build || dataset.id) + "-" + (example.id ?? example.table ?? example.model);
  lastSQL = undefined;
  const opening = !database || loadingData;
  loadingData = opening;
  const message = opening
    ? ["Opening DuckDB…", "The first query loads a 33 MB WebAssembly engine. Your SQL stays in this browser."]
    : ["Running SQL…", "Press Escape to stop."];
  showStatus(...message, true);
  controls(true);
  if (manual && window.matchMedia("(max-width: 860px)").matches) {
    $("#answer").scrollIntoView({block:"start"});
  }
  let loading = true;
  try {
    deadline = setTimeout(() => cancel(true, true), 90000);
    database ??= createDatabase(dataset);
    const meta = await database.ready;
    if (sequence !== id) return;
    if (opening) prepareSchema(meta);
    loadingData = false;
    if (openSchema) showSchema(openSchema);
    loading = false;
    clearTimeout(deadline);
    deadline = setTimeout(() => cancel(true), 15000);
    const started = performance.now();
    const answer = await database.run(sql, check ? example.model : undefined);
    if (sequence !== id) return;
    const time = Math.max(1, Math.round(performance.now() - started)) + " ms";
    lastSQL = value;
    selectedStatement = !!selection && selection !== value.trim();
    editedResult = sql !== example.sql;
    const active = example.try?.sql === sql ? {...example, ...example.try} : example;
    // Custom SQL may reuse demo column names with entirely new meanings.
    // Only the exact preset can supply a narrative or pick a default plot.
    const preset = sql === active.sql ? active : null;
    if (example.test && (check || preset)) answer.emptyText = "The test returned no rows.";
    render(answer, preset, filename, time);
    if (answer.check) verdict(answer.check);
    resultNote = preset?.note;
    $("#note").textContent = resultNote ?? "";
    announceStale();
  } catch (error) {
    if (sequence !== id) return;
    if (loading || error.name !== "Error" || /DuckDB stopped|out of memory|memory access out of bounds/i.test(error.message)) {
      database?.stop();
      database = undefined;
      loadingData = false;
      $("#schema").disabled = true;
    }
    showError(error, loading);
  } finally {
    if (sequence === id) {
      clearTimeout(deadline);
      controls(false);
    }
  }
}

function showSchema(target) {
  if ($("#schema").disabled) return;
  const group = [...tables.querySelectorAll("details")];
  const row = group.find(d => d.dataset.name === (target ?? tables.dataset.current)) ?? group.find(d => d.open) ?? group[0];
  tables.dataset.current = row.dataset.name;
  row.open = true;
  route({schema:row.dataset.name});
  tables.showModal();
  tables.scrollTop = Math.max(0, row.offsetTop - 140);
}

function prepareSchema({version, tables:catalog}) {
  $("#version").textContent = version;
  $("#schema span").textContent = "Tables (" + catalog.length + ")";
  $("#schema").disabled = false;
  $("#schema-dataset").textContent = dataset.title;
  delete tables.dataset.current;
  const children = catalog.map(({name, columns, count}) => {
    const details = el("details", "");
    details.dataset.name = name;
    details.addEventListener("toggle", () => {
      if (tables.open && details.open) {
        tables.dataset.current = name;
        route({schema:name});
      }
    });
    const summary = el("summary", name);
    summary.append(el("small", count.toLocaleString("en-US") + " rows"));
    const list = el("dl", "");
    for (const item of columns) {
      const row = el("div", "");
      row.append(el("dt", item.name), el("dd", item.type));
      list.append(row);
    }
    const preview = el("button", "Query this table →", "preview");
    preview.onclick = () => {
      tables.close();
      openExample({table:name});
      editor.focus({preventScroll:true});
    };
    details.append(summary, list, preview);
    return details;
  });
  $(".tables-list").replaceChildren(...children);
}

$("#schema").onclick = () => showSchema();
$("#close").onclick = () => tables.close();
tables.onclose = () => route();
for (const dialog of [tables, dbt]) {
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  };
}

function showUnavailable(message, actionLabel, action) {
  const box = $("#unavailable");
  box.replaceChildren(message);
  if (actionLabel && action) {
    const button = el("button", actionLabel, "preview");
    button.type = "button";
    button.onclick = action;
    box.append(" ", button);
  }
  box.hidden = false;
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sameKeys(record, expected) {
  if (!isRecord(record)) return false;
  const keys = Object.keys(record);
  return keys.length === expected.length && expected.every(key => Object.hasOwn(record, key));
}

function normalizeLink(link) {
  if (typeof link !== "string" || !link.startsWith("../")) return "../";
  return link.replace(/^\.\.\/transfer(?:\/|$)/, "../");
}

function studyBase(link) {
  const base = normalizeLink(link).split(/[?#]/)[0];
  return base.endsWith("/") ? base : base + "/";
}

// The augmented skill can be paired with three different conditions.
function comparisonFor(period, build = params.get("build")) {
  if (!period) return;
  const pair = params.get("pair");
  const match = /^([12])-(2011-12-[ab])-(alone|base|sol)$/.exec(pair ?? "");
  if (!match || match[2] !== period) return;
  const fallback = build?.endsWith("-augmented") ? "augmented" : match[3];
  const side = params.get("side") ?? fallback;
  if (side === "augmented" || side === match[3]) return {pair, side};
}

// Reject older coordinates before resolving a model. Dataset names and some
// condition names were also used by earlier studies.
function staleLink(id) {
  if (params.has("round") || params.getAll("budget").some(v => v !== "15") ||
      params.getAll("plan").some(v => v !== PILOT_PLAN) ||
      routeKeys.some(key => params.getAll(key).length > 1)) return true;
  const item = catalog.find(d => d.id === id);
  if (!item) return true;
  const period = samples.get(id);
  const comparison = comparisonFor(period);
  if ((params.has("pair") || params.has("side")) && !comparison) return true;
  if (!params.has("build")) return false;
  const build = params.get("build");
  if (id === "taxi") {
    return !isRecord(item.teachers) || !Object.hasOwn(item.teachers, build) || !/^sol-(?:0[1-9]|10)$/.test(build);
  }
  const match = /^([12])-(2011-12-[ab])-(alone|base|augmented|sol)$/.exec(build);
  if (!match || match[2] !== period) return true;
  if (!comparison) return false;
  // A replay must belong to the requested pair and repetition.
  return comparison.pair[0] !== match[1] ||
    (match[3] !== "augmented" && build !== comparison.pair) ||
    (params.has("side") && match[3] !== comparison.side);
}

function prepareModels(build) {
  const projects = dataset.projects;
  const selected = projects?.get(build);
  const picker = $("#project");
  if (dataset.verifiedPilot && selected) {
    const {rep, arm} = selected;
    const opponent = arm === "augmented" ? dataset.comparison?.pair.split("-").at(-1) || "base" : arm;
    dataset.comparison = {pair:[rep, dataset.period, opponent].join("-"), side:arm};
  }
  let record = dataset.link;
  if (dataset.verifiedPilot) {
    const pair = dataset.comparison ?? {pair:"1-" + dataset.period + "-base", side:"augmented"};
    record = studyBase(dataset.link) + "?" + new URLSearchParams(pair) + "#pairs";
  }
  $("#study").href = record;
  $("#project-picker").hidden = !projects;
  $("#models").classList.toggle("with-projects", !!projects);
  $("#build-record").hidden = !selected?.steps.length;
  $("#scope").textContent = selected?.scope || (selected?.steps.length
    ? "DuckDB runs the submitted SQL on the original invoices. This check compares one table with the reference. The study also checked the other tables, Parquet exports and a clean dbt build."
    : defaultScope);
  if (projects) {
    const taxi = dataset.id === "taxi";
    picker.replaceChildren(new Option(taxi ? "Qwen4 · Taxi reference" : "Reference project", ""));
    $("#build-record").textContent = taxi ? "Teacher trace ↗" : "Build record ↗";
    for (const [id, project] of projects) {
      const option = new Option(project.name + (project.steps.length ? "" : " · unavailable"), id);
      option.disabled = !project.steps.length;
      picker.append(option);
    }
    dataset.pipeline = selected?.steps.length ? selected : dataset.reference;
    picker.value = dataset.pipeline.build || "";
    if (selected?.steps.length) $("#build-record").href = selected.record ?? record;
  } else if (dataset.reference) {
    dataset.pipeline = dataset.reference;
  }
  $("#mode").hidden = !dataset.pipeline;
  const select = $("#model");
  select.replaceChildren();
  if (!dataset.pipeline) return;
  for (const test of [false, true]) {
    const group = el("optgroup", "");
    group.label = test ? "Tests" : dataset.pipeline.build ? "Submitted models" : "Models in build order";
    dataset.pipeline.steps.filter(s => s.test === test).forEach((s, i) => {
      const name = s.shortName ?? (s.test ? s.model === "schema" ? "schema.yml" : s.model : (i + 1) + " · " + s.model);
      group.append(new Option(name, s.model));
    });
    if (group.childElementCount) select.append(group);
  }
}

$("#mode").onclick = () => {
  if (example.model) openExample(lastQuery.get(dataset.id));
  else {
    const saved = lastModel.get(dataset.id);
    const model = dataset.pipeline.steps.some(s => s.model === saved) ? saved : dataset.pipeline.default;
    openExample({model});
  }
};
$("#model").onchange = e => openExample({model:e.target.value});
$("#project").onchange = e => {
  const build = e.target.value;
  const current = example.model;
  prepareModels(build);
  const keep = dataset.pipeline.steps.some(s => s.model === current) ||
    (Boolean(build) && samples.has(dataset.id) && submittedModels.has(current));
  chooseSource({model:keep ? current : dataset.pipeline.default, build});
};
$("#original").onclick = () => {
  $("#pipeline-title").textContent = example.build ? "Submitted models" : "Pipeline order";
  $("#file-path").textContent = example.path;
  $("#dbt-source").textContent = example.original;
  $("#pipeline-note").textContent = dataset.pipeline.description;
  $("#pipeline-steps").replaceChildren(...dataset.pipeline.steps.map(step => {
    const item = el("li", "");
    const button = el("button", "");
    if (step === example) button.setAttribute("aria-current", "step");
    const amount = step.test ? "test" : count(step.rows) + " rows";
    button.append(el("strong", step.model), el("span", amount), el("small", "From " + step.inputs));
    button.onclick = () => {
      dbt.close();
      openExample({model:step.model});
      $("#model").focus({preventScroll:true});
    };
    item.append(button);
    return item;
  }));
  dbt.showModal();
  dbt.scrollTop = $("#dbt-source").scrollTop = $("#dbt-source").scrollLeft = 0;
};
$("#close-dbt").onclick = () => dbt.close();

// This lightweight coloring never builds HTML from SQL. DuckDB parses the
// actual query, including all syntax beyond this small presentation palette.
const lexemes = /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:''|[^'])*'|"(?:""|[^"])*")|(\b\d+(?:\.\d+)?\b)|\b(select|from|as|where|with|left|right|inner|join|on|by|group|order|having|limit|asc|desc|when|case|then|else|end|values|or|and|not|is|null|distinct|over|partition|filter|offset)\b|\b([a-z_]\w*)\b(?=\s*\()/gi;
function expansion() {
  const expanded = $("#editor").classList.contains("expanded");
  $("#expand").hidden = !example?.model || (!expanded && editor.scrollHeight <= editor.clientHeight + 1);
  $("#expand").textContent = expanded ? "Collapse" : "Expand";
  $("#expand").setAttribute("aria-expanded", String(expanded));
}
$("#expand").onclick = () => {
  $("#editor").classList.toggle("expanded");
  expansion();
};
new ResizeObserver(expansion).observe(editor);

function refresh() {
  source.replaceChildren();
  const input = editor.value;
  let previous = 0;
  for (const token of input.matchAll(lexemes)) {
    const cls = token[1] ? "comment" : token[2] ? "literal" : token[3] ? "num" : token[4] ? "keyword" : "function";
    source.append(input.slice(previous, token.index), el("span", token[0], cls));
    previous = token.index + token[0].length;
  }
  source.append(input.slice(previous) + "\n");
  source.scrollTop = editor.scrollTop;
  source.scrollLeft = editor.scrollLeft;
  expansion();
  updateButtons();
  $("#copy").disabled = !input.trim();
  $("#variation").hidden = !example.try || input !== example.sql;
  $("#try span").textContent = example.try?.label ?? "";
  if (!pending && lastSQL !== undefined) announceStale();
}

function openExample({id, table, schema, model} = {}) {
  const unavailable = $("#unavailable");
  unavailable.hidden = true;
  unavailable.replaceChildren();
  const step = dataset.pipeline?.steps.find(s => s.model === model);
  const preview = table && (dataset.tables.includes(table) || dataset.rawFile?.name === table);
  example = step ?? (preview
    ? {table, question:"Preview " + table, sql:'SELECT *\nFROM "' + table + '"\nLIMIT 50;'}
    : dataset.examples.find(x => x.id === id) ?? dataset.examples[0]);
  if (step) {
    lastModel.set(dataset.id, step.model);
    $("#model").value = step.model;
    $("#inputs").textContent = step.inputs;
    $("#rule").textContent = (step.build && dataset.verifiedPilot ? "Reference · " : "") + step.rule;
  } else lastQuery.set(dataset.id, example);
  $("#mode").textContent = step ? "Analyst questions" : "Inspect dbt models";
  $("#lead").textContent = step
    ? dataset.pipeline.label ?? dataset.pipeline.name
    : samples.has(dataset.id)
      ? "Query the raw invoices and reference dbt tables. The tables store money in pence."
      : deliveries.has(dataset.id)
        ? "Compare the raw deliveries with the reference tables after each dbt build. Amounts are in pence."
        : "Query the taxi tables or edit the SQL in your browser.";
  $("#examples").hidden = $("#shortcut").hidden = !!step;
  $("#models").hidden = $("#model-help").hidden = $("#check").hidden = !step;
  for (const b of $("#examples").children) b.setAttribute("aria-pressed", String(example.id === b.dataset.id));
  $("#question").textContent = example.question;
  $("#editor").classList.remove("expanded");
  editor.value = drafts.get(draftKey()) ?? example.sql;
  editor.scrollTop = editor.scrollLeft = 0;
  editor.setSelectionRange(0, 0);
  refresh();
  route();
  execute(false, schema, !!step);
}

function changeDataset(id, options = {}) {
  invalidate();
  dataset = catalog.find(d => d.id === id) ?? catalog[0];
  $("#dataset").value = dataset.id;
  $("#schema span").textContent = "Tables";
  prepareModels(options.build);
  $("#examples").replaceChildren(...dataset.examples.filter(item => !item.hidden).map(item => {
    const button = el("button", item.name);
    button.dataset.id = item.id;
    button.onclick = () => openExample({id:item.id});
    return button;
  }));
  $("#source").textContent = dataset.source;
  $("#study").textContent = (dataset.verifiedPilot ? "Compare the builds" : dataset.linkLabel) + " →";
  $("#credit").hidden = taxis.has(dataset.id);
  chooseSource(options);
}

function chooseSource(options) {
  const {build, model} = options;
  if (build && samples.has(dataset.id) && !dataset.verifiedPilot) {
    const ref = dataset.reference;
    const target = ref.steps.find(s => s.model === model)?.model ?? ref.default;
    openExample({id:options.id, table:options.table, schema:options.schema});
    showUnavailable(
      "The submitted SQL needs a verified record from the 15-minute study.",
      "Open reference project",
      () => openExample({model:target})
    );
    return;
  }
  const chosen = dataset.pipeline;
  const valid = Boolean(chosen?.build && chosen.build === build);
  const found = Boolean(chosen?.steps.some(s => s.model === model));
  if (build && !valid) {
    const ref = dataset.reference;
    const target = ref?.steps.find(s => s.model === model)?.model ?? ref?.default;
    openExample({id:options.id, table:options.table, schema:options.schema});
    showUnavailable(
      "This project has no verified replay on the selected file. Showing the reference data.",
      target ? "Open reference project" : undefined,
      target ? () => openExample({model:target}) : undefined
    );
    return;
  }
  if (build && valid && !found) options = {model:chosen.default, schema:options.schema};
  openExample(options);
  if (build && model && !found) {
    showUnavailable("This project has no verified replay for the requested model. Showing " + chosen.default + " instead.");
  }
}

$("#dataset").onchange = e => changeDataset(e.target.value);
editor.addEventListener("scroll", () => {
  source.scrollTop = editor.scrollTop;
  source.scrollLeft = editor.scrollLeft;
});
editor.addEventListener("input", () => {
  // Keep a draft while exploring a different example or previewing a table.
  // User SQL never goes into the address bar, a request or persistent storage.
  if (!editor.value.trim() || editor.value === example.sql || editor.value === example.try?.sql) {
    drafts.delete(draftKey());
  } else drafts.set(draftKey(), editor.value);
  refresh();
});
editor.addEventListener("selectionchange", () => {if (example) updateButtons();});
editor.addEventListener("keydown", event => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    if (!pending && editor.value.trim()) execute(true);
  }
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && pending && !tables.open && !dbt.open) cancel();
});
run.onclick = () => pending ? cancel() : execute(true);
$("#check").onclick = () => execute(true, undefined, true);
$("#reset").onclick = () => {
  drafts.delete(draftKey());
  openExample(example);
};
$("#try").onclick = () => {
  editor.value = example.try.sql;
  editor.setSelectionRange(0, 0);
  editor.scrollTop = editor.scrollLeft = 0;
  refresh();
  run.focus({preventScroll:true});
  execute(true);
};
let copied;
$("#copy").onclick = async () => {
  const button = $("#copy");
  const caption = button.lastChild;
  try {
    await navigator.clipboard.writeText(editor.value);
    caption.textContent = "Copied";
    $("#announce").textContent = "SQL copied.";
    clearTimeout(copied);
    copied = setTimeout(() => {caption.textContent = "Copy SQL";}, 1500);
  } catch {
    editor.focus();
    editor.select();
    $("#announce").textContent = "SQL selected. Press Control or Command and C to copy.";
  }
};

function teacherProjects(taxi) {
  const task = taxi.pipeline.steps.find(s => s.model === "stg_trip_classification");
  const base = studyBase(taxi.link);
  return new Map(Object.entries(taxi.teachers).map(([build,file])=>{
    const name="Sol "+build.slice(-2);
    return [build,{
      build, name:name+" · Taxi classifier", label:name+" · Teacher model",
      record:base+file.trace, default:task.model,
      scope:"This SQL comes from a Sol teacher project. Check result compares all 1,000 trips with the saved Qwen4 classification.",
      description:"The editor replaces dbt references with the matching trips and zones. The outer SELECT gives all ten classifiers the same columns and shows rejected trips first.",
      steps:[{...task,...file,build,shortName:"Classify trips",inputs:"taxi_trips, taxi_zones",
        rule:"The first failed rule sets the reason. The five rejected trips come first. Accepted trips have a null reason."}]
    }];
  }));
}

function textOk(value) {
  return typeof value === "string" && Boolean(value.trim()) &&
    encoder.encode(value).length <= 32768 && !privateText.test(value);
}

function validSubmissionItem(item) {
  if (!sameKeys(item, ["path", "original", "sql", "rows"])) return false;
  if (!textOk(item.sql) || !textOk(item.original) || !textOk(item.path)) return false;
  if (!/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.sql$/.test(item.path)) return false;
  if (!Number.isSafeInteger(item.rows) || item.rows < 0 || item.rows > 100000) return false;
  if (/\{\{|\{%|\{#/.test(item.sql)) return false;
  const code = item.sql.replace(
    /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"/g,
    token => token[0] === '"' ? '"id"' : " "
  ).trim();
  if (!/^(?:with|select)\b/i.test(code) || /;[\s\S]*\S/.test(code)) return false;
  return !/\b(?:read_(?:parquet|csv|csv_auto|json|json_auto|text|blob)|(?:parquet|csv|sqlite|postgres|mysql|iceberg|delta)_scan(?:_auto)?|getenv|current_setting)\s*\(/i.test(code);
}

function slotsFor(period) {
  const slots = [];
  for (const rep of [1, 2]) {
    for (const arm of Object.keys(arms)) slots.push([rep, period, arm].join("-"));
  }
  return slots;
}

function verifiedPilot(pilot, slots) {
  if (!sameKeys(pilot, ["budgetSeconds", "planSha256", "submissions", "projectSha256"])) return false;
  if (pilot.budgetSeconds !== PILOT_BUDGET || pilot.planSha256 !== PILOT_PLAN) return false;
  if (!sameKeys(pilot.projectSha256, slots) || !sameKeys(pilot.submissions, slots)) return false;
  return slots.every(slot => /^[0-9a-f]{64}$/.test(pilot.projectSha256[slot]) && isRecord(pilot.submissions[slot]));
}

// Each replay uses the agent's SQL for every dependency. Only the comparison
// reads the saved answers, and it always uses the same Python reference.
function submittedProjects(pilot, period, reference) {
  const slots = slotsFor(period);
  if (!verifiedPilot(pilot, slots)) return;
  const {submissions} = pilot;
  const projects = new Map();
  for (const rep of [1, 2]) {
    for (const [arm, name] of Object.entries(arms)) {
      const build = [rep, period, arm].join("-");
      const outputs = submissions[build];
      const clean = Object.keys(outputs).every(key => submittedModels.has(key) && validSubmissionItem(outputs[key]));
      const steps = !clean ? [] : reference.steps.flatMap(s => {
        if (s.test || !submittedModels.has(s.model) || !Object.hasOwn(outputs, s.model)) return [];
        const item = outputs[s.model];
        return [{
          ...s,
          sql:item.sql,
          original:item.original,
          path:item.path,
          rows:item.rows,
          build,
          inputs:"lines, period dates"
        }];
      });
      projects.set(build, {
        build, rep, arm, name:name + " · " + rep, label:name + " · Run " + rep + " · 15 min limit",
        projectSha256:pilot.projectSha256[build],
        default:steps.find(s => s.model === "cashbook")?.model ?? steps[0]?.model, steps,
        description:"The source above is the submitted dbt template. The editor runs its compiled SQL, including upstream models, on the same invoice lines and reporting dates."
      });
    }
  }
  return projects;
}

function prepareSample(item, comparison) {
  const {period, pilot, pipeline} = item;
  if (period !== samples.get(item.id)) throw new Error("The catalog needs the December retail samples.");
  item.reference = pipeline;
  item.projects = submittedProjects(pilot, period, pipeline);
  item.verifiedPilot = Boolean(item.projects);
  item.comparison = item.verifiedPilot ? comparison : undefined;
}

try {
  const items = await readCatalog($("script[data-catalog]").dataset.catalog);
  const groups = [
    ["Retail · Single file", items.filter(item => samples.has(item.id))],
    ["Retail · Incremental", items.filter(item => deliveries.has(item.id))],
    ["Taxi", items.filter(item => taxis.has(item.id))]
  ];
  catalog = groups.flatMap(([, datasets]) => datasets);
  for (const item of catalog) item.link = normalizeLink(item.link);
  const id = params.get("dataset") ?? "retail";
  const retiredLink = staleLink(id);
  for (const item of catalog) {
    if (samples.has(item.id)) {
      item.examples.push(...checksFor("single"));
      prepareSample(item, !retiredLink && item.id === id ? comparisonFor(item.period) : undefined);
    } else if (deliveries.has(item.id)) {
      for (const step of Object.keys(deliverySteps)) item.examples.push(...checksFor("incremental", step));
    } else if (item.id === "taxi" && item.teachers) {
      item.reference = item.pipeline;
      item.projects = teacherProjects(item);
    }
  }
  $("#dataset").replaceChildren(...groups.filter(([, items]) => items.length).map(([label, items]) => {
    const group = el("optgroup", "");
    group.label = label;
    group.append(...items.map(item => new Option(item.title, item.id)));
    return group;
  }));
  editor.disabled = $("#dataset").disabled = false;
  const initial = retiredLink ? {} : {
    id:params.get("example"), table:params.get("table"), schema:params.get("schema"),
    model:params.get("model"), build:params.get("build")
  };
  changeDataset(id, initial);
  if (retiredLink) {
    const ref = dataset.reference ?? dataset.pipeline;
    const target = ref?.steps.find(s => s.model === params.get("model"))?.model ?? ref?.default;
    const study = catalog.find(d => d.id === "retail")?.link ?? dataset.link;
    showUnavailable(
      "This link doesn’t match the current study. The editor shows a reference example.",
      target ? "Open reference project" : "Open study",
      target ? () => openExample({model:target}) : () => {location.href = study;}
    );
  }
} catch (error) {
  showStatus("The examples didn’t load.", "Reload to try again.", false, error.message);
  $("#retry").hidden = false;
}
