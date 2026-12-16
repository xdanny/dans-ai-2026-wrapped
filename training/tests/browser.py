# /// script
# requires-python = ">=3.11"
# dependencies = ["playwright==1.66.0"]
# ///
"""Optional end-to-end file:// test. No web server or inference endpoint."""

from __future__ import annotations

import argparse
import itertools
import json
import math
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from lab.outcomes import reward  # noqa: E402

INDEX = (ROOT / "index.html").as_uri()
CASES = json.loads((ROOT / "data/cases.json").read_text(encoding="utf-8"))
STEPS = (
    "swimming",
    "without",
    "names",
    "pets",
    "repair",
    "roles",
    "scores",
    "loop",
    "reward",
    "paired",
)
VIEWPORTS = (
    (320, 640),
    (390, 844),
    (768, 1024),
    (1024, 768),
    (1280, 720),
    (1366, 768),
    (1600, 900),
)


def goto(page, step):
    page.goto(INDEX + "#" + step)
    expect(page.locator("#stage")).to_have_attribute("data-scene", step)


def click(page, action):
    page.locator(f'[data-action="{action}"]').first.click()


def close(page):
    page.keyboard.press("Escape")
    expect(page.locator("dialog")).not_to_be_visible()


def run(page, result):
    click(page, "execute")
    expect(page.locator("#execute")).to_be_enabled()
    block = page.locator("#query-output")
    expect(block).to_contain_text("Local SQLite result")
    if result.get("error"):
        expect(block).to_contain_text(result["error"])
        return
    columns = block.locator("thead th").all_text_contents()
    assert columns == result["columns"], (columns, result["columns"])
    rows = block.locator("tbody tr").evaluate_all(
        "rows => rows.map(row=>Array.from(row.cells,cell=>cell.textContent))"
    )
    expected = [
        [str(int(x)) if isinstance(x, float) and x.is_integer() else str(x) for x in row]
        for row in result["rows"]
    ]
    assert rows == expected, (rows, expected)


def sqlite_checks(page):
    for case_id in CASES:
        case = CASES[case_id]
        goto(page, case_id)
        click(page, "inspect-sql")
        if case_id == "repair":
            for i, prediction in enumerate(case["variants"]):
                page.locator("#variant").select_option(str(i))
                run(page, prediction["result"])
            page.locator("#edit-sql").fill(case["seed"])
            click(page, "execute")
            expect(page.locator("#query-output")).to_contain_text("0 rows")
            page.locator("#edit-sql").fill(case["turns"][0]["reference"])
            run(page, case["turns"][0]["expected"])
        else:
            for i, turn in enumerate(case["turns"]):
                page.locator("#turn").select_option(str(i))
                run(page, turn.get("result", turn["expected"]))
                if case_id == "pets":
                    if i == 1:
                        click(page, "distinct")
                        expect(page.locator("#query-output td")).to_have_text("33")
                    page.locator("#edit-sql").fill(turn["reference"])
                    run(page, turn["expected"])
        for sql in ("SELECT 1; SELECT 2", "DROP TABLE swimmer", "SELECT randomblob(9999999)"):
            page.locator("#edit-sql").fill(sql)
            click(page, "execute")
            expect(page.locator("#query-output")).to_contain_text("read-only")
        close(page)
    print(
        "All 16 reference, seed and recorded statements plus DISTINCT executed in browser SQLite."
    )


def interactions(page):
    goto(page, "swimming")
    for step in STEPS[1:]:
        page.keyboard.press("ArrowRight")
        expect(page.locator("#stage")).to_have_attribute("data-scene", step)
    click(page, "next")
    expect(page.locator("#stage")).to_have_attribute("data-scene", "swimming")
    click(page, "chapters")
    page.locator('[data-action="jump"][data-value="6"]').click()
    expect(page.locator("#stage")).to_have_attribute("data-scene", "scores")
    expect(page.locator(".bars")).to_contain_text("57.6%")
    page.locator('[data-action="history"][data-value="own"]').click()
    expect(page.locator(".bars")).to_contain_text("61 / 680")
    expect(page.locator(".bars")).to_contain_text("No full run")
    click(page, "scores")
    for panel in ("reference", "proxy", "generated", "recovery", "context"):
        page.locator("#score-split").select_option(panel)
        for key in ("strict", "syntax", "whole", "value"):
            page.locator("#metric").select_option(key)
            expect(page.locator(".inspect-chart")).not_to_contain_text("NaN")
    close(page)

    goto(page, "loop")
    page.locator('[data-action="passes"][data-value="1"]').click()
    expect(page.locator(".speed")).to_contain_text("120.9")
    page.locator('[data-action="passes"][data-value="4"]').click()
    expect(page.locator(".speed")).to_contain_text("59.6")
    click(page, "arms")
    expect(page.locator("#body tbody tr")).to_have_count(7)
    close(page)
    goto(page, "reward")
    expect(page.locator("#reward-sum")).to_have_text("1.075")
    page.locator('[data-action="solve"][data-value="false"]').click()
    expect(page.locator("#reward-sum")).to_have_text("0.050")
    click(page, "reward")
    page.locator('input[data-reward="edited"]').uncheck()
    page.locator('input[data-reward="text"]').fill("1")
    page.locator('input[data-reward="prefix"]').fill("50")
    expect(page.locator("#detail-total")).to_have_text("-0.140")
    click(page, "reset-reward")
    close(page)
    click(page, "updates")
    expect(page.locator("#body tbody tr")).to_have_count(8)
    close(page)
    goto(page, "paired")
    click(page, "tasks")
    for panel, n in (("selection", 24), ("gate", 16), ("deep", 113)):
        page.locator("#task-panel").select_option(panel)
        expect(page.locator("#task option")).to_have_count(n)
    page.locator("#task-filter").select_option("missing")
    expect(page.locator("#task option")).to_have_count(6)
    page.locator("#task-filter").select_option("changes")
    expect(page.locator("#task option")).to_have_count(6)
    page.locator("#search").fill("httpx")
    expect(page.locator("#task-detail")).to_contain_text("encode/httpx")
    page.locator("#search").fill("zzz-empty")
    expect(page.locator("#task-picker")).to_contain_text("No matching")
    close(page)
    print(
        "Navigation, SQL panels, Loop controls, reward calculation and all 153 task choices passed."
    )


def rewards(page):
    """Cover both sides of the discontinuities in the interactive calculator."""
    episodes = []
    expected = []
    for solved, edited, patch, verified in itertools.product((False, True), repeat=4):
        for ops in (0, 28, 56):
            for text, dup, prefix in [
                (0, 0, 0),
                (19, 0, 0),
                (20, 0, 0),
                (100, 12, 2),
                (50, 0, 33),
                (40, 34, 0),
                (100, 100, 100),
            ]:
                flags = dict(solved=solved, edited=edited, patch=patch, verified=verified)
                episodes.append(
                    dict(**flags, ops=ops, budget=56, text=text, dup=dup, prefix=prefix)
                )
                expected.append(
                    reward(
                        **flags,
                        operations=ops,
                        text_ratio=text / 100,
                        duplicate=dup / 100,
                        prefix_duplicate=prefix / 100,
                    )
                )
    results = page.evaluate("episodes => episodes.map(shaped)", episodes)
    for actual, goal in zip(results, expected, strict=True):
        assert math.isclose(actual, goal, abs_tol=1e-14)
    print(f"{len(results)} reward calculator cases match the Python implementation.")


def layout(page):
    for width, height in VIEWPORTS:
        page.set_viewport_size({"width": width, "height": height})
        page.evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))")
        for step in STEPS:
            goto(page, step)
            page.evaluate("document.fonts.ready")
            page.evaluate("new Promise(done=>requestAnimationFrame(done))")
            w, h = page.evaluate(
                "[document.documentElement.scrollWidth,document.body.scrollHeight]"
            )
            assert w <= width + 1, (step, width, w)
            if width >= 1024 or width == 390:
                assert h <= height + 1, (step, width, height, h)
            if width == 390:
                page.locator(".actions button").first.click()
                overflow = page.locator("#body").evaluate("el=>el.scrollWidth-el.clientWidth")
                assert overflow <= 1, (step, overflow)
                close(page)
    print(f"{len(STEPS) * len(VIEWPORTS)} responsive step checks passed.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chromium", help="Path to an existing Chromium executable")
    args = parser.parse_args()
    errors, requests = [], []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=args.chromium)
        context = browser.new_context(offline=True, reduced_motion="reduce")
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text[:300]) if m.type == "error" else None)
        page.on(
            "request", lambda r: requests.append(r.url[:120]) if r.url.startswith("http") else None
        )
        page.set_default_timeout(5000)
        sqlite_checks(page)
        interactions(page)
        rewards(page)
        layout(page)
        if (ROOT / "report.html").exists():
            page.goto((ROOT / "report.html").as_uri())
            expect(page.locator("h1")).to_be_visible()
            for width in (320, 390, 1366):
                page.set_viewport_size({"width": width, "height": 830})
                page.evaluate("document.fonts.ready")
                page.evaluate(
                    "new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))"
                )
                measured = page.evaluate("document.documentElement.scrollWidth")
                assert measured <= width, ("report", width, measured)
                for table in page.locator(".scroll").all():
                    if table.evaluate("el=>el.scrollWidth>el.clientWidth"):
                        expect(table).to_have_attribute("tabindex", "0")
        browser.close()
    assert not errors, errors[:8]
    assert not requests, requests[:8]
    print("No network requests or browser errors.")


if __name__ == "__main__":
    main()
