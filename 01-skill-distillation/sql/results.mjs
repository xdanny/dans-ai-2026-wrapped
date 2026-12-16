// Results stay as DuckDB strings apart from chart coordinates. A CSV export
// always uses the same rows the reader can inspect in the table.
const $ = selector => document.querySelector(selector);
const number = new Intl.NumberFormat("en-US");
const integer = n => number.format(n);
const money = new Intl.NumberFormat("en-GB", {style:"currency", currency:"GBP"});
const pounds = pence => money.format(pence / 100);
const numeric = type => /^(?:U?(?:TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|FLOAT|DOUBLE|DECIMAL\(\d+,\d+\))$/.test(type);
const PAGE = 50;
const BAR_LIMIT = 10;
const el = (name, value, css) => {
  const node = document.createElement(name);
  if (value !== undefined) node.textContent = value;
  if (css) node.className = css;
  return node;
};

function csvField(value, isNumeric = false) {
  if (value === null) return "";
  // Prevent a spreadsheet from evaluating a formula in a text cell.
  const text = !isNumeric && /^(?:\s*[=+\-@＝＋－＠]|[\t\n\r])/.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}

function download({fields, rows}, name) {
  const keys = fields.map(f => csvField(f.name)).join(",");
  const nums = fields.map(f => numeric(f.type));
  const lines = rows.map(row => row.map((v, i) => csvField(v, nums[i])).join(","));
  const file = new Blob([[keys, ...lines, ""].join("\r\n")], {type:"text/csv;charset=utf-8"});
  const link = el("a");
  link.download = name + ".csv";
  link.href = URL.createObjectURL(file);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

function showRows({fields, rows, emptyText}, page, target = -1) {
  const table = el("table");
  const head = table.createTHead().insertRow();
  table.setAttribute("aria-label", "Query results with DuckDB column types");
  const nums = fields.map(f => numeric(f.type));
  fields.forEach((f, index) => {
    const th = el("th", f.name, nums[index] && "numeric");
    th.append(el("small", f.type));
    th.scope = "col";
    head.append(th);
  });
  const body = table.createTBody();
  const start = page * PAGE;
  rows.slice(start, start + PAGE).forEach((row, i) => {
    const tr = body.insertRow();
    if (i + start === target) tr.className = "chosen-row";
    row.forEach((item, index) => {
      const td = tr.insertCell();
      if (item && item.length > 2000) {
        const preview = el("span", item.slice(0, 2000) + "… (full text in CSV)");
        preview.tabIndex = 0;
        td.append(preview);
      } else td.textContent = item ?? "NULL";
      if (item === null) td.classList.add("null");
      if (nums[index]) td.classList.add("numeric");
    });
  });
  const box = $(".scroller");
  box.replaceChildren(table);
  if (!rows.length) box.append(el("p", emptyText || "No rows matched. Try a broader filter.", "empty"));
  box.scrollTop = Math.max(0, (box.querySelector(".chosen-row")?.offsetTop ?? 0) - 85);
  box.scrollLeft = 0;
  const edges = () => {
    const remaining = box.scrollWidth - box.clientWidth - box.scrollLeft;
    $("#more-columns").hidden = box.scrollWidth <= box.clientWidth + 1;
    $("#backward").disabled = box.scrollLeft < 1;
    $("#forward").disabled = remaining < 1;
  };
  $("#column-count").textContent = fields.length + (fields.length === 1 ? " column" : " columns");
  $("#forward").onclick = () => box.scrollBy({left:box.clientWidth * 0.75});
  $("#backward").onclick = () => box.scrollBy({left:-box.clientWidth * 0.75});
  box.onscroll = edges;
  edges();
  $("#pages").hidden = rows.length <= PAGE;
  $("#prev").disabled = page === 0;
  $("#next").disabled = start + PAGE >= rows.length;
  $("#range").textContent = integer(start + 1) + "–" + integer(Math.min(start + PAGE, rows.length)) + " of " + integer(rows.length);
  for (const [id, delta] of [["#prev", -1], ["#next", 1]]) {
    $(id).onclick = () => showRows({fields, rows}, page + delta);
  }
}
const resize = new ResizeObserver(() => $(".scroller").onscroll?.());
resize.observe($(".scroller"));

// Credits can exceed a whole day's sales. Plot each side of zero on the
// same scale and mark the signed difference with a horizontal line.
function salesChart({fields, rows}) {
  const indices = ["sold_on","sales_gbp","refunds_gbp","net_gbp"].map(name => fields.findIndex(f => f.name === name));
  if (indices.includes(-1) || rows.length < 2 || rows.length > 9) return false;
  const [stamp, ...amounts] = indices;
  const days = rows.map(row => {
    if (!/^2011-12-0[1-9]$/.test(row[stamp]) ||
        !amounts.every(i => /^-?\d{1,9}\.\d{2}$/.test(row[i]))) return null;
    const [sales, refund, net] = amounts.map(i => Number(row[i].replace(".", "")));
    if (sales < 0 || refund < 0 || net + refund !== sales) return null;
    return {day:Number(row[stamp].slice(-2)), sales, refund, net};
  });
  if (days.some(day => !day)) return false;
  const total = days.reduce((sum, d) => sum + d.net, 0);
  const high = Math.max(...days.map(d => d.sales));
  const low = Math.max(...days.map(d => d.refund));
  const pct = value => 100 * value / (high + low || 1) + "%";
  const figure = el("figure", undefined, "days");
  const summary = el("figcaption");
  summary.append(el("strong", pounds(total)), el("span", "Net sales over " + days.length + " days"));
  const legend = el("div", undefined, "legend");
  legend.append(el("span", "Sales"), el("span", "Refunds"), el("span", "Net sales"));
  const top = el("div", undefined, "day-top");
  top.append(summary, legend);
  const columns = el("div", undefined, "columns");
  columns.setAttribute("role", "slider");
  columns.setAttribute("aria-label", "Daily sales in December 2011. Use the arrow keys to select a day.");
  columns.style.setProperty("--zero", pct(low));
  columns.setAttribute("aria-valuemin", "1");
  columns.setAttribute("aria-valuemax", String(days.length));
  columns.tabIndex = 0;
  const readout = el("p", undefined, "day-value");
  const peak = days.find(d => d.refund === low);
  const describe = d => "Dec " + d.day + " · " + pounds(d.sales) + " sales − " + pounds(d.refund) + " refunds";
  let index = -1;
  function select(position) {
    const target = Math.max(0, Math.min(days.length - 1, position));
    if (target === index) return;
    index = target;
    const d = days[index];
    columns.setAttribute("aria-valuenow", String(index + 1));
    columns.setAttribute("aria-valuetext", describe(d) + ". " + pounds(d.net) + " net.");
    Array.from(columns.children).forEach((item, i) => item.classList.toggle("current", index === i));
    readout.replaceChildren(describe(d) + " = ", el("strong", pounds(d.net)));
  }
  for (const d of days) {
    const b = el("span", undefined, "day");
    const bar = el("span", undefined, "column");
    const sales = el("i", undefined, "sale");
    const refunds = el("i", undefined, "refund");
    const net = el("i", undefined, "net");
    sales.style.height = pct(d.sales);
    refunds.style.height = pct(d.refund);
    net.style.bottom = pct(low + d.net);
    bar.append(sales, refunds, net);
    b.append(bar, el("span", String(d.day)));
    columns.append(b);
  }
  function point(event) {
    const bounds = columns.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(columns).columnGap);
    select(Math.floor((event.clientX - bounds.left + gap / 2) * days.length / (bounds.width + gap)));
  }
  columns.onpointerdown = event => {
    columns.setPointerCapture(event.pointerId);
    point(event);
  };
  columns.onpointermove = event => {
    if (event.pointerType === "mouse" || event.buttons) point(event);
  };
  columns.onkeydown = event => {
    const targets = {ArrowLeft:index-1, ArrowDown:index-1, ArrowRight:index+1, ArrowUp:index+1,
      Home:0, End:days.length-1, PageUp:index+5, PageDown:index-5};
    if (Object.hasOwn(targets, event.key)) {
      event.preventDefault();
      select(targets[event.key]);
    }
  };
  figure.append(top, columns, readout);
  select(days.indexOf(peak));
  $("#plot").append(figure);
  $(".axes").hidden = true;
  $("#chart-note").textContent = "December 2011 · Sales rise above zero. Refunds extend below it. The dark line marks net sales.";
  return true;
}

function formatted(raw, name) {
  if (raw === null) return "NULL";
  if (name.endsWith("_gbp") && /^-?\d{1,12}(?:\.\d{1,2})?$/.test(raw)) return money.format(Number(raw));
  // Group thousands while keeping all digits from DuckDB.
  const parts = raw.split(".");
  if (/^-?\d+$/.test(parts[0]) && parts[0].length < 50) {
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  return parts.join(".");
}

function drawBars({fields, rows}, preset, inspect) {
  const y = Number($("#metric").value);
  const x = Number($("#dimension").value);
  const plot = $("#plot");
  const supplement = preset?.[2] && preset[0] === fields[x]?.name
    ? fields.findIndex(f => f.name === preset[2]) : -1;
  const date = fields.findIndex(f => f.name === "service_date");
  const subset = rows.slice(0, BAR_LIMIT);
  const values = subset.map(row => Number(row[y])).filter(Number.isFinite);
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const span = (high - low) || 1;
  const zero = -100 * low / span;
  const bars = el("div", undefined, "bars");
  const chartLabel = fields[y].name.replaceAll("_", " ");
  subset.forEach((row, index) => {
    let label = x === -1 ? "Row " + (index + 1) : row[x] ?? "NULL";
    if (fields[supplement]?.name === "pickup_hour") label += " · " + row[supplement].padStart(2, "0") + ":00";
    else if (fields[supplement]?.name === "dropoff_zone") {
      label += " → " + row[supplement] + (date < 0 ? "" : " · " + row[date].replaceAll("-", "‑"));
    } else if (supplement >= 0) label += " · " + row[supplement];
    if (label.length > 14) bars.classList.add("wide");
    if (label.length > 26) bars.classList.add("long");
    const b = el("button");
    const text = formatted(row[y], fields[y].name);
    b.title = label + " · " + text;
    b.setAttribute("aria-label", label + ", " + text + " " + chartLabel + ". Inspect row " + (index + 1));
    const rail = el("span", undefined, "rail");
    const raw = Number(row[y]);
    const v = Number.isFinite(raw) ? raw : 0;
    const mark = el("i", undefined, v < 0 ? "negative" : "positive");
    mark.style.left = zero + Math.min(v, 0) / span * 100 + "%";
    mark.style.width = Math.abs(v) / span * 100 + "%";
    rail.append(mark);
    if (low < 0 && high > 0) {
      const axis = el("i", undefined, "zero-mark");
      axis.style.left = zero + "%";
      rail.append(axis);
    }
    const shown = label.length > 90 ? label.slice(0, 89) + "…" : label;
    b.append(el("span", shown), rail, el("span", text));
    b.onclick = () => inspect(index);
    bars.append(b);
  });
  plot.replaceChildren(bars);
  const qualifier = subset.length < rows.length ? "First " + subset.length + " rows. " : "";
  $("#chart-note").textContent = qualifier + "Select a bar to see its row in the table.";
}

function formatChoice(name) {
  return name.replaceAll("_", " ").replace(/\bgbp$/, "(£)");
}

export function render(answer, example, name, elapsed) {
  const {fields, rows, more} = answer;
  const preset = example?.chart;
  const label = $("#dimension");
  const metric = $("#metric");
  const candidates = fields.map((f,i) => ({...f,i})).filter(f => numeric(f.type));
  const chartOK = rows.length > 0 && candidates.length > 0;
  const matches = preset && fields.some(f => f.name === preset[0]) && candidates.some(f => f.name === preset[1]);
  const count = integer(rows.length) + (rows.length === 1 ? " row" : " rows");
  $("#metrics").textContent = (more ? "First " : "") + count + " · " + elapsed;
  $("#download").onclick = () => download(answer, name);
  $("#notice").hidden = true;
  $(".answer-bottom").hidden = false;
  $(".switch").hidden = !chartOK;
  $("#chart-tab").disabled = !chartOK;
  $("#plot").replaceChildren();
  let chartReady = false;
  function show(chart, selected = -1) {
    $("#chart").hidden = !chart;
    $("#grid").hidden = chart;
    $("#chart-tab").setAttribute("aria-pressed", String(chart));
    $("#table-tab").setAttribute("aria-pressed", String(!chart));
    if (chart && !chartReady) {
      chartReady = true;
      if (example?.stack && salesChart(answer)) return;
      $(".axes").hidden = false;
      metric.replaceChildren(...candidates.map(f => new Option(formatChoice(f.name), f.i)));
      label.replaceChildren(new Option("Row number", "-1"), ...fields.map((f,i) => new Option(formatChoice(f.name), i)));
      metric.value = String(matches ? fields.findIndex(f => f.name === preset[1]) : candidates[0].i);
      const group = fields.findIndex(f => !numeric(f.type));
      label.value = String(matches ? fields.findIndex(f => f.name === preset[0]) : group);
      const repaint = () => drawBars(answer, preset, i => show(false, i));
      label.onchange = metric.onchange = repaint;
      repaint();
    } else if (!chart) {
      showRows(answer, Math.floor(Math.max(0, selected) / PAGE), selected);
      if (selected >= 0) $(".scroller").focus({preventScroll:true});
    }
  }
  $("#chart-tab").onclick = () => show(true);
  $("#table-tab").onclick = () => show(false);
  show(Boolean(matches && chartOK));
  $("#announce").textContent = (more ? "First " : "") + count + " returned in " + elapsed + ".";
}
