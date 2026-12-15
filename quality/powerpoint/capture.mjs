// Lay out the real deck locally. Keep native text and the artwork on separate layers.
import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch, root } from "../browser.mjs";

const work = resolve(process.argv[2]);
const uri = pathToFileURL(join(root, "guide/deck.html"));
mkdirSync(work, {recursive: true});
const browser = await launch({args: ["--disable-gpu"]});
try {
  const page = await browser.newPage({
    viewport: {width: 1440, height: 874}, deviceScaleFactor: 2,
    locale: "en-US", colorScheme: "light", reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.protocol === "file:" && fileURLToPath(url).startsWith(root + sep)) return route.continue();
    errors.push("Only local deck assets can be loaded");
    return route.abort();
  });
  page.setDefaultTimeout(10000);
  await page.goto(uri.href);
  await page.waitForSelector("#deck.presenting");
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(img => img.decode()));
    const ctx = document.createElement("canvas").getContext("2d");
    const choose = (...names) => names.find(face => {
      const width = fallback => {
        ctx.font = '58px "' + face + '",' + fallback;
        return ctx.measureText("WiQjM98&_!?").width;
      };
      return width("serif") === width("monospace");
    });
    return {
      serif: choose("Georgia", "Times New Roman", "Liberation Serif"),
      sans: choose("Arial", "Liberation Sans"),
      mono: choose("Courier New", "Liberation Mono"),
    };
  });
  assert.ok(fonts.sans && fonts.mono && fonts.serif, "Install the office fonts listed in README.md");
  // Use typefaces also available in office suites. Leave the HTML's text, spacing,
  // responsive typography, emphasis, semantic colors and source assets in place.
  await page.addStyleTag({content: `
    :root { --serif:"${fonts.serif}"; --sans:"${fonts.sans}"; --mono:"${fonts.mono}"; }
    html[data-plate] article, html[data-plate] article * {
      -webkit-text-fill-color:transparent !important;
    }
    html[data-plate] article :is(pre, pre *, svg, svg *) {
      -webkit-text-fill-color:currentColor !important;
    }
  `});
  const ids = await page.locator("article").evaluateAll(els => els.map(el => el.id));
  assert.equal(ids.length, 16);
  assert.equal(new Set(ids).size, ids.length);
  const slides = [];
  for (const [i, id] of ids.entries()) {
    if (i) await page.keyboard.press("ArrowRight");
    const article = page.locator("article:not([hidden])");
    assert.equal(await article.getAttribute("id"), id);
    const slide = await article.evaluate(extractSlide);
    assert.deepEqual(slide.errors, [], id + " " + slide.errors.join("; "));
    assert.ok(slide.notes && slide.label && slide.demo.startsWith("../"), id);
    const clip = {x: 0, y: 0, width: 1440, height: 810};
    const save = (suffix, opts) => page.screenshot({
      path: join(work, id + suffix), clip, animations: "disabled", ...opts,
    });
    await save(".png", {scale:"css"});
    if (i === 0) await save(".jpeg", {scale:"css", type:"jpeg", quality:90});
    await page.evaluate(() => document.documentElement.dataset.plate = "");
    await save("-art.png", {scale:"device"});
    await page.evaluate(() => delete document.documentElement.dataset.plate);
    slides.push(slide);
  }
  assert.deepEqual(errors, []);
  writeFileSync(join(work, "deck.json"), JSON.stringify({fonts, slides}, null, 2));
} finally {
  await browser.close();
}

// This function runs in the page. Ranges give actual line breaks including CSS
// balancing, column widths and inline italic spans. Never transcribe claims by hand.
function extractSlide(article) {
  const select = selector => article.querySelector(selector);
  const errors = [];
  const bounds = article.getBoundingClientRect();
  const top = select("header").getBoundingClientRect().bottom;
  const bottom = select("footer").getBoundingClientRect().top;
  if (bounds.x || bounds.y || bounds.width !== 1440 || bounds.height !== 810)
    errors.push("Unexpected slide dimensions");
  if (select(".body").scrollHeight > select(".body").clientHeight + 1)
    errors.push("Overflowing body");

  const canvas = document.createElement("canvas").getContext("2d");
  const blocks = new Map(), range = document.createRange();
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  const compact = str => str.replace(/\s+/gu, "");
  const color = value => value.match(/\d+/g).slice(0, 3)
    .map(v => Number(v).toString(16).padStart(2, "0")).join("").toUpperCase();
  let original = "";
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const el = node.parentElement;
    if (el.closest("aside,svg,pre")) continue; // graphic labels stay with the associated artwork
    const style = getComputedStyle(el);
    if (style.display === "none" || !el.getClientRects().length) continue;
    const owner = el.closest(".key") ? el : el.closest("p,h1,h2,h3") || el;
    const text = node.nodeValue;
    const transform = s => style.textTransform === "uppercase" ? s.toUpperCase() : s;
    original += transform(text);
    const font = {
      face: style.fontFamily.replace(/"/g, ""), size: parseFloat(style.fontSize),
      bold: Number(style.fontWeight) >= 550, italic: style.fontStyle === "italic",
      color: color(style.color), tracking: parseFloat(style.letterSpacing) || 0,
    };
    canvas.font = style.fontStyle + " " + style.fontWeight + " " +
      style.fontSize + " " + style.fontFamily;
    const descent = canvas.measureText("Ag").fontBoundingBoxDescent;
    let active = null;
    for (let k = 0; k < text.length;) {
      const ch = String.fromCodePoint(text.codePointAt(k));
      range.setStart(node, k);
      k += ch.length;
      range.setEnd(node, k);
      const rect = range.getBoundingClientRect();
      if (!rect.height || !rect.width) continue;
      const base = rect.bottom - descent;
      if (!blocks.has(owner)) {
        const ownerStyle = getComputedStyle(owner);
        const area = owner.closest("header") ? "header" : owner.closest("footer") ?
          "footer" : owner.matches("h1,h2") ? "title" : "body";
        blocks.set(owner, {
          area, right: ownerStyle.textAlign === "right" ||
            owner.matches("header span,footer b"),
          lines: [],
        });
      }
      const block = blocks.get(owner);
      let line = block.lines.at(-1);
      if (!line || Math.abs(line.baseline - base) > 3) {
        line = {x: rect.x, y: rect.y, end: rect.right, bottom: rect.bottom, baseline: base, runs: []};
        block.lines.push(line);
        active = null;
      }
      if (!active) {
        active = {text: "", font};
        line.runs.push(active);
      }
      active.text += transform(ch.replace(/[\n\t\r]/g," "));
      line.end = Math.max(line.end, rect.right);
      line.bottom = Math.max(line.bottom, rect.bottom);
      line.y = Math.min(line.y, rect.y);
    }
  }
  const textBlocks = [];
  let visible = "";
  for (const block of blocks.values()) {
    block.lines = block.lines.filter(line => line.runs.some(run => run.text.trim()));
    if (!block.lines.length) continue;
    for (const line of block.lines) {
      const s = line.runs.map(r => r.text).join("");
      visible += s;
      if (line.x < 0 || line.end > 1441 || line.y < 0 || line.bottom > 811 ||
          (["title", "body"].includes(block.area) && (line.y < top - 1 || line.bottom > bottom + 1)))
        errors.push("Overflow in " + s);
    }
    textBlocks.push(block);
  }
  if (compact(visible) !== compact(original)) errors.push("Lost or reordered visible text");
  const heading = select("h1,h2");
  return {
    id: article.id, chapter: article.dataset.chapter,
    title: heading.innerText.replace(/\s+/gu, " ").trim(),
    page: select("footer b").innerText,
    notes: select("aside").textContent.trim(), demo: article.dataset.demo,
    label: article.dataset.label,
    author: [...select("header").childNodes].find(n => n.nodeType === 3 && n.nodeValue.trim()).nodeValue.trim(),
    images: [...article.querySelectorAll("img")].map(el => ({src:el.getAttribute("src"), alt:el.alt})),
    figures: [...article.querySelectorAll("svg,pre")].map(el => el.getAttribute("aria-label") || el.textContent.trim()),
    paper: color(getComputedStyle(article).backgroundColor),
    blocks: textBlocks, errors,
  };
}
