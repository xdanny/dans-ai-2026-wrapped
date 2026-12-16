// Optional Chrome smoke test. Use one offline page, including for the simulated project URL.
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

async function check(page, width) {
  await page.setViewportSize({width, height: 900});
  const taskButtons = page.locator("#choices button");
  assert.equal(await taskButtons.count(), 4);
  const embedded = JSON.parse(await page.locator("#replay").textContent());
  await page.locator("#cases summary").click();
  await page.locator(".method summary").click();
  for (const [i, task] of embedded.tasks.entries()) {
    await taskButtons.nth(i).click();
    for (const alternate of [false, true]) {
      const state = alternate ? "diagnostic" : "recorded";
      const pair = task.pair;
      assert.deepEqual(await page.locator(".scores strong").allTextContents(), ["0/4", "0/4"]);
      assert.equal(await page.locator("#after").isVisible(), alternate);
      assert.equal(await page.locator("#strip").getAttribute("aria-pressed"), String(alternate));
      assert.equal(await page.locator("#question").textContent(), task.question);
      assert.deepEqual(await page.locator("#answers code").allTextContents(),
        pair.map(r => alternate ? r.unwrapped : r.reply));
      if (pair.some(r => r.finish === "length")) {
        const read = page.locator(".read-more");
        await read.press("Enter");
        assert.equal(await read.getAttribute("aria-expanded"), "true");
        await read.press("Enter");
        assert.equal(await read.getAttribute("aria-expanded"), "false");
      }
      assert.equal(await page.locator("#results tr").count(), task.cases.length);
      for (const [column, answer] of pair.entries()) {
        const cells = await page.locator("#results tr td:nth-child(" + (column + 3) + ")").allTextContents();
        const actual = answer[state].actual;
        assert.deepEqual(cells, task.cases.map((_, n) => n < actual.length ? String(actual[n]) : "Skipped"));
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true,
        "Page overflow at " + width + "px on " + task.name + " " + state);
      await page.locator("#strip").press("Space");
    }
  }
  await page.locator("#next").press("Enter");
  assert.equal(await taskButtons.first().getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#choices button:focus").count(), 1);
}

(async () => {
  const browser = await chromium.launch({channel: "chrome", headless: true,
    args: ["--disable-gpu", "--disable-background-networking", "--renderer-process-limit=1"]});
  try {
    const page = await browser.newPage({offline: true, reducedMotion: "reduce"});
    page.setDefaultTimeout(4000);
    const problems = [];
    page.on("pageerror", e => problems.push(e.message));
    page.on("requestfailed", r => problems.push(r.url()));
    const base = "https://notebook.invalid/team-ai-lab/";
    const local = new Map([
      ["training/adapter/policy.html", "policy.html"],
      ["training/adapter/policy.css", "policy.css"],
      ["training/adapter/policy.js", "policy.js"],
      ["assets/lab.css", "../../assets/lab.css"],
      ["assets/mark.svg", "../../assets/mark.svg"]
    ]);
    await page.route(/^https?:/, route => {
      const url = route.request().url();
      const file = url.startsWith(base) && local.get(url.slice(base.length));
      return file ? route.fulfill({path: join(__dirname, file)}) : route.abort();
    });
    await page.goto(pathToFileURL(join(__dirname, "policy.html")).href);
    await check(page, 1320);
    for (const width of [768, 390, 320]) {
      await page.goto(base + "training/adapter/policy.html");
      await check(page, width);
      const links = await page.locator("a").evaluateAll(nodes => nodes.map(a => a.href));
      assert.ok(links.every(link => link.startsWith(base)));
      assert.ok(links.includes(base + "training/index.html") && links.includes(base + "index.html"));
    }
    assert.deepEqual(problems, []);
    console.log("Chrome passed all eight views at 1320, 768, 390 and 320 px, offline and under a project path.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
