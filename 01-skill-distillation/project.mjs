const SVG_NS = "http://www.w3.org/2000/svg";

export const projectFiles = [
  {
    id: "lines",
    kind: "input",
    eyebrow: "input/",
    label: "lines.parquet",
    path: "input/lines.parquet",
    tag: "Parquet input",
    role: "Each row records an invoice line with its invoice number, product code, date, market, signed quantity and unit price in pence.",
    lineage: "Feeds classified · Checked by accounted",
    linkLabel: "Preview lines table in SQL ↗",
    href: "./sql/?dataset=retail&table=lines"
  },
  {
    id: "period",
    kind: "input",
    eyebrow: "input/",
    label: "period.csv",
    path: "input/period.csv",
    tag: "CSV date bounds",
    role: "Sets the inclusive first and last dates of the reporting window so days without orders still appear in the cashbook.",
    lineage: "Feeds cashbook",
    linkLabel: "Open cashbook date series in SQL ↗",
    href: "./sql/?dataset=retail&model=cashbook"
  },
  {
    id: "classified",
    kind: "ephemeral",
    eyebrow: "prep · ephemeral",
    label: "classified",
    path: "models/prep/classified.sql",
    tag: "ephemeral · dbt_project.yml",
    role: "Flags the first error on each invoice line. dbt includes this query in both ledger and exceptions without creating a separate table.",
    lineage: "From lines.parquet · Feeds exceptions, ledger",
    linkLabel: "Open classified model in SQL ↗",
    href: "./sql/?dataset=retail&model=classified"
  },
  {
    id: "config",
    kind: "config",
    eyebrow: "project config",
    label: "dbt_project.yml",
    path: "dbt_project.yml",
    tag: "profiles.yml · serving.duckdb",
    role: "Tells dbt to include the prep query inside the models that use it and to build the four output models as DuckDB tables.",
    lineage: "Governs classified and 4 output tables",
    linkLabel: "Open reference models in SQL ↗",
    href: "./sql/?dataset=retail&model=cashbook"
  },
  {
    id: "exceptions",
    kind: "table",
    eyebrow: "models/",
    label: "exceptions",
    path: "models/exceptions.sql",
    tag: "table · dbt_project.yml",
    role: "Stores the ID of each rejected invoice line with the first validation rule it failed.",
    lineage: "From classified · Checked by accounted",
    linkLabel: "Open exceptions model in SQL ↗",
    href: "./sql/?dataset=retail&model=exceptions"
  },
  {
    id: "ledger",
    kind: "table",
    eyebrow: "models/",
    label: "ledger",
    path: "models/ledger.sql",
    tag: "table · dbt_project.yml",
    role: "Multiplies signed quantity by unit price for each valid line. Refunds have negative quantities, so they reduce net sales.",
    lineage: "From classified · Feeds product_leaders, cashbook · Checked by accounted",
    linkLabel: "Open ledger model in SQL ↗",
    href: "./sql/?dataset=retail&model=ledger"
  },
  {
    id: "product_leaders",
    kind: "table",
    eyebrow: "models/",
    label: "product_leaders",
    path: "models/product_leaders.sql",
    tag: "table · dbt_project.yml",
    role: "Totals sales, refunds and net pence for each SKU by market and gives tied items the same dense rank.",
    lineage: "From ledger",
    linkLabel: "Open product_leaders model in SQL ↗",
    href: "./sql/?dataset=retail&model=product_leaders"
  },
  {
    id: "cashbook",
    kind: "table",
    eyebrow: "models/",
    label: "cashbook",
    path: "models/cashbook.sql",
    tag: "table · dbt_project.yml",
    role: "Joins every calendar day in the period to daily sales and refunds, carrying the running net balance across quiet days.",
    lineage: "From ledger, period.csv · Checked by balances",
    linkLabel: "Open cashbook model in SQL ↗",
    href: "./sql/?dataset=retail&model=cashbook"
  },
  {
    id: "accounted",
    kind: "test",
    eyebrow: "tests/",
    label: "accounted",
    path: "tests/accounted.sql",
    tag: "dbt test · 0 rows pass",
    role: "Fails the build if any raw invoice line is missing or appears more than once across ledger and exceptions.",
    lineage: "Checks lines.parquet against exceptions and ledger",
    linkLabel: "Run accounted test in SQL ↗",
    href: "./sql/?dataset=retail&model=accounted"
  },
  {
    id: "balances",
    kind: "test",
    eyebrow: "tests/",
    label: "balances",
    path: "tests/balances.sql",
    tag: "dbt test · 0 rows pass",
    role: "Fails the build if any cashbook day has negative sales or refunds, or if sales minus refunds differs from net pence.",
    lineage: "Checks cashbook",
    linkLabel: "Run balances test in SQL ↗",
    href: "./sql/?dataset=retail&model=balances"
  }
];

const EDGES = [
  {from: "lines", to: "classified", test: false},
  {from: "classified", to: "exceptions", test: false},
  {from: "classified", to: "ledger", test: false},
  {from: "ledger", to: "cashbook", test: false},
  {from: "period", to: "cashbook", test: false},
  {from: "ledger", to: "product_leaders", test: false},
  {from: "lines", to: "accounted", test: true},
  {from: "exceptions", to: "accounted", test: true},
  {from: "ledger", to: "accounted", test: true},
  {from: "cashbook", to: "balances", test: true}
];

const GOVERNED = new Set(["classified", "exceptions", "ledger", "product_leaders", "cashbook"]);

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

function roundedPath(points, radius = 5) {
  const fmt = n => Math.round(n * 10) / 10;
  let d = `M${fmt(points[0][0])} ${fmt(points[0][1])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];
    const dx1 = curr[0] - prev[0], dy1 = curr[1] - prev[1];
    const dx2 = next[0] - curr[0], dy2 = next[1] - curr[1];
    const len1 = Math.hypot(dx1, dy1), len2 = Math.hypot(dx2, dy2);
    const r = Math.min(radius, len1 / 2, len2 / 2);
    if (r < 0.5) {
      d += `L${fmt(curr[0])} ${fmt(curr[1])}`;
      continue;
    }
    const sx = curr[0] - (dx1 / len1) * r, sy = curr[1] - (dy1 / len1) * r;
    const ex = curr[0] + (dx2 / len2) * r, ey = curr[1] + (dy2 / len2) * r;
    d += `L${fmt(sx)} ${fmt(sy)}Q${fmt(curr[0])} ${fmt(curr[1])} ${fmt(ex)} ${fmt(ey)}`;
  }
  const last = points.at(-1);
  return d + `L${fmt(last[0])} ${fmt(last[1])}`;
}

function arrowGeometry(points, dir) {
  const [tx, ty] = points.at(-1);
  const shaft = points.map(p => [...p]);
  const setback = 4.2;
  let tip;
  if (dir === "down") {
    shaft.at(-1)[1] = ty - setback;
    tip = `M${tx - 3.3} ${ty - 5.4}L${tx} ${ty}L${tx + 3.3} ${ty - 5.4}Z`;
  } else if (dir === "left") {
    shaft.at(-1)[0] = tx + setback;
    tip = `M${tx + 5.4} ${ty - 3.3}L${tx} ${ty}L${tx + 5.4} ${ty + 3.3}Z`;
  } else {
    shaft.at(-1)[0] = tx - setback;
    tip = `M${tx - 5.4} ${ty - 3.3}L${tx} ${ty}L${tx - 5.4} ${ty + 3.3}Z`;
  }
  return {line: roundedPath(shaft), tip};
}

export function renderProject(root, archive) {
  if (!root) throw new Error("Missing project container");
  root.querySelector(".project-map")?.remove();

  const map = el("div", undefined, "project-map");

  const head = el("div", undefined, "pm-head");
  const source = el("a", "Project on GitHub ↗");
  source.href = archive + "/solution";
  head.append(el("h3", "Inputs, models and tests"), source);

  const key = el("div", undefined, "pm-key");
  key.setAttribute("aria-hidden", "true");
  for (const [cls, label] of [
    ["is-input", "Input"],
    ["is-ephemeral", "Ephemeral"],
    ["is-table", "Table"],
    ["is-test", "dbt test"]
  ]) {
    key.append(el("span", label, cls));
  }

  const stage = el("div", undefined, "pm-stage");
  const wires = svgEl("svg", {class: "pm-wires", "aria-hidden": "true"});
  const grid = el("div", undefined, "pm-grid");
  grid.setAttribute("role", "group");
  grid.setAttribute("aria-label", "Sample retail dbt project files");

  const buttons = new Map();
  let current = "cashbook";

  projectFiles.forEach((item, index) => {
    const btn = el("button", undefined, `pm-node is-${item.kind}`);
    btn.type = "button";
    btn.dataset.node = item.id;
    btn.append(el("span", item.eyebrow, "pm-kind"), el("strong", item.label));
    btn.onclick = () => choose(item.id);
    btn.onkeydown = event => {
      const twoCols = Math.abs(buttons.get("period").offsetTop - buttons.get("lines").offsetTop) < 6;
      const cols = twoCols ? 2 : 1;
      const moves = {
        ArrowRight: 1,
        ArrowLeft: -1,
        ArrowDown: cols,
        ArrowUp: -cols
      };
      let next = -1;
      if (event.key in moves) {
        next = (index + moves[event.key] + projectFiles.length) % projectFiles.length;
      } else if (event.key === "Home") {
        next = 0;
      } else if (event.key === "End") {
        next = projectFiles.length - 1;
      }
      if (next < 0) return;
      event.preventDefault();
      const target = projectFiles[next];
      choose(target.id);
      buttons.get(target.id)?.focus();
    };
    buttons.set(item.id, btn);
    grid.append(btn);
  });

  stage.append(wires, grid);

  const detail = el("div", undefined, "pm-detail");
  detail.setAttribute("aria-live", "polite");
  const meta = el("div", undefined, "pm-meta");
  const pathCode = el("code", "", "pm-path");
  const tagSpan = el("span", "", "pm-tag");
  meta.append(pathCode, tagSpan);

  const roleText = el("p", "", "pm-role");
  const foot = el("div", undefined, "pm-foot");
  const depsText = el("span", "", "pm-deps");
  const sqlLink = el("a", "", "pm-sql");
  foot.append(depsText, sqlLink);
  detail.append(meta, roleText, foot);

  const note = el("p", "Select a file or use the arrow keys to see its inputs and outputs.", "pm-note");

  map.append(head, key, stage, detail, note);
  root.append(map);

  function boxOf(id) {
    const node = buttons.get(id);
    let x = 0, y = 0, cur = node;
    while (cur && cur !== stage) {
      x += cur.offsetLeft;
      y += cur.offsetTop;
      cur = cur.offsetParent;
    }
    const w = node.offsetWidth, h = node.offsetHeight;
    return {left: x, right: x + w, top: y, bottom: y + h, width: w, height: h, cx: x + w / 2, cy: y + h / 2};
  }

  function routeEdge(edge, b, leftRail, centerRail, rightRail) {
    const key = `${edge.from}->${edge.to}`;
    switch (key) {
      case "lines->classified":
        return arrowGeometry([[b.lines.cx, b.lines.bottom], [b.classified.cx, b.classified.top]], "down");
      case "classified->exceptions":
        return arrowGeometry([[b.classified.cx, b.classified.bottom], [b.exceptions.cx, b.exceptions.top]], "down");
      case "classified->ledger": {
        const x1 = b.classified.right - Math.min(26, b.classified.width * 0.24);
        const x2 = b.ledger.left + Math.min(30, b.ledger.width * 0.26);
        const ym = b.classified.bottom + (b.ledger.top - b.classified.bottom) * 0.46;
        return arrowGeometry([[x1, b.classified.bottom], [x1, ym], [x2, ym], [x2, b.ledger.top]], "down");
      }
      case "ledger->cashbook":
        return arrowGeometry([[b.ledger.cx, b.ledger.bottom], [b.cashbook.cx, b.cashbook.top]], "down");
      case "period->cashbook":
        return arrowGeometry([
          [b.period.right, b.period.cy],
          [rightRail, b.period.cy],
          [rightRail, b.cashbook.cy],
          [b.cashbook.right, b.cashbook.cy]
        ], "left");
      case "ledger->product_leaders":
        return arrowGeometry([
          [b.ledger.left, b.ledger.cy],
          [centerRail, b.ledger.cy],
          [centerRail, b.product_leaders.cy],
          [b.product_leaders.right, b.product_leaders.cy]
        ], "left");
      case "ledger->accounted":
        return arrowGeometry(
          current === "accounted"
            ? [[b.ledger.left, b.ledger.cy], [centerRail, b.ledger.cy], [centerRail, b.accounted.cy], [b.accounted.right, b.accounted.cy]]
            : [[centerRail, b.product_leaders.cy], [centerRail, b.accounted.cy], [b.accounted.right, b.accounted.cy]],
          "left"
        );
      case "lines->accounted":
        return arrowGeometry([
          [b.lines.left, b.lines.cy],
          [leftRail, b.lines.cy],
          [leftRail, b.accounted.cy],
          [b.accounted.left, b.accounted.cy]
        ], "right");
      case "exceptions->accounted":
        if (current !== "exceptions") {
          return {line: roundedPath([[b.exceptions.left, b.exceptions.cy], [leftRail, b.exceptions.cy]]), tip: ""};
        }
        return arrowGeometry([
          [b.exceptions.left, b.exceptions.cy],
          [leftRail, b.exceptions.cy],
          [leftRail, b.accounted.cy],
          [b.accounted.left, b.accounted.cy]
        ], "right");
      case "cashbook->balances":
        return arrowGeometry([[b.cashbook.cx, b.cashbook.bottom], [b.balances.cx, b.balances.top]], "down");
      default:
        return null;
    }
  }

  function drawWires() {
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    const twoCols = Math.abs(buttons.get("period").offsetTop - buttons.get("lines").offsetTop) < 6;
    if (width < 10 || height < 10 || !twoCols) {
      wires.replaceChildren();
      return;
    }
    wires.setAttribute("viewBox", `0 0 ${width} ${height}`);
    const b = Object.fromEntries(projectFiles.map(n => [n.id, boxOf(n.id)]));
    const leftRail = Math.max(3, b.lines.left - 11);
    const rightRail = Math.min(width - 3, b.period.right + 11);
    const centerRail = (b.exceptions.right + b.ledger.left) / 2;

    const inactive = [];
    const active = [];
    for (const edge of EDGES) {
      const shape = routeEdge(edge, b, leftRail, centerRail, rightRail);
      if (!shape) continue;
      const hit = edge.from === current || edge.to === current;
      const cls = `pm-edge${edge.test ? " is-test" : ""}${hit ? " is-active" : ""}`;
      const group = svgEl("g", {class: cls});
      group.append(svgEl("path", {class: "pm-line", d: shape.line}));
      if (shape.tip) group.append(svgEl("path", {class: "pm-tip", d: shape.tip}));
      (hit ? active : inactive).push(group);
    }
    wires.replaceChildren(...inactive, ...active);
  }

  function choose(id) {
    const entry = projectFiles.find(n => n.id === id) ?? projectFiles[0];
    current = entry.id;

    const linked = new Map();
    if (current === "config") {
      for (const target of GOVERNED) linked.set(target, "linked");
    } else {
      for (const edge of EDGES) {
        if (edge.from === current) linked.set(edge.to, edge.test ? "test" : "linked");
        if (edge.to === current) linked.set(edge.from, "linked");
      }
    }

    for (const [nodeId, btn] of buttons) {
      const selected = nodeId === current;
      btn.setAttribute("aria-pressed", String(selected));
      btn.tabIndex = selected ? 0 : -1;
      const rel = !selected ? linked.get(nodeId) : undefined;
      if (rel) btn.dataset.rel = rel;
      else delete btn.dataset.rel;
    }

    pathCode.textContent = entry.path;
    tagSpan.textContent = entry.tag;
    roleText.textContent = entry.role;
    depsText.textContent = entry.lineage;
    sqlLink.textContent = entry.linkLabel;
    sqlLink.href = entry.href;
    drawWires();
  }

  choose(current);
  const observer = new ResizeObserver(drawWires);
  observer.observe(stage);
  observer.observe(grid);
  document.fonts?.ready?.then(drawWires);
  return map;
}
