# /// script
# requires-python = ">=3.11"
# dependencies = ["playwright==1.66.0"]
# ///
"""Print the self-contained HTML report with bookmarks and no local file links."""

from __future__ import annotations

import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FOOTER = """<div style="width:100%;margin:0 18mm;display:flex;justify-content:space-between;
             color:#4e6565;font:9px Arial,sans-serif;letter-spacing:.03em">
             <span>Dan’s AI 2026 wrapped　 /　 Training</span>
             <span class="pageNumber"></span></div>"""


def render(executable):
    """Render from memory so the report cannot inherit a checkout path."""
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=executable)
        page = browser.new_page(offline=True, reduced_motion="reduce")
        page.set_content((ROOT / "report.html").read_text(encoding="utf-8"))
        # Relative references belong to the folder. Preserve external source citations only.
        page.locator("a[href]").evaluate_all(
            """links=>links.forEach(link=>{
                if(!link.getAttribute("href").startsWith("https://")) link.removeAttribute("href");
            })"""
        )
        page.emulate_media(media="print")
        page.evaluate("document.fonts.ready")
        pdf = page.pdf(
            tagged=True,
            outline=True,
            print_background=True,
            prefer_css_page_size=True,
            display_header_footer=True,
            header_template="<span></span>",
            footer_template=FOOTER,
        )
        browser.close()
    if not pdf.startswith(b"%PDF-") or b"file:/" in pdf or b"/StructTreeRoot" not in pdf:
        raise ValueError("Check generated document structure and link targets before sharing.")
    return pdf


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chromium", help="Path to an existing Chromium executable")
    args = parser.parse_args()
    output = render(args.chromium)
    (ROOT / "report.pdf").write_bytes(output)
    print(f"report.pdf built ({len(output):,} bytes)")
