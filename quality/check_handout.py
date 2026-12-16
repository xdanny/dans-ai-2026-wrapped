"""Produce a tagged eight-page handout with a usable contents page and bookmarks."""

from __future__ import annotations

import argparse
import io
import json
from pathlib import Path
from urllib.parse import urlsplit

from pypdf import PdfReader, PdfWriter

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / ".local/tmp/pdfs"
FILE = ROOT / "output/pdf/project-report.pdf"
ALLOWED = {"developers.poki.com", "www.nyc.gov", "github.com", "yale-lily.github.io"}
CONTENT = [
    ["What held up", "project folder"],
    ["73-second", "635-token", "extract_statements"],
    ["4,096", "56 seconds"],
    ["3,898", "taxi_zones", "Quail"],
    ["237", "61", "392", "7,343", "5090"],
    ["3 / 107", "120.9", "59.6", "3/4", "2/4"],
    ["Falling Apples", "arrow", "the gamer"],
    ["16.64", "20.8", "48 trials", "34 minutes"],
]


def check(b, draft):
    pdf = PdfReader(io.BytesIO(b), strict=True)
    if (
        len(pdf.pages) != 8
        or len(pdf.outline) != 8
        or not pdf.root_object.get("/StructTreeRoot")
    ):
        raise ValueError("Check page count, outline or accessibility tags")
    if any(
        v in b
        for v in (b"/Users/", b"/home/", b"file://", b"127.0.0.1", b"/JavaScript")
    ):
        raise ValueError("Unexpected local link or script")
    links = set()
    for n, (page, markers) in enumerate(zip(pdf.pages, CONTENT), 1):
        if abs(page.mediabox.width - 595) > 2 or abs(page.mediabox.height - 842) > 2:
            raise ValueError(f"Check A4 dimensions on page {n}")
        text = " ".join(page.extract_text().split()).lower()
        for marker in markers:
            if marker.lower() not in text:
                raise ValueError(f"Page {n} is missing {marker!r}")
        if not draft:
            if "study is running" in text or "layout test" in text:
                raise ValueError(f"Unfinished copy on page {n}")
            if n == 3:
                expected = json.loads(
                    (ROOT / "pipeline/study/results/summary.json").read_bytes()
                )
                for condition in expected["conditions"].values():
                    count = condition["first"]["accepted"]
                    if f"{count}/48" not in text.replace(" ", ""):
                        raise ValueError(f"Missing first-attempt count {count}")
        for ref in page.get("/Annots", []):
            annot = ref.get_object()
            if "/Dest" in annot:
                links.add(
                    pdf.get_destination_page_number(
                        pdf.named_destinations[annot["/Dest"]]
                    )
                    + 1
                )
            else:
                action = annot["/A"]
                url = urlsplit(action["/URI"])
                if (
                    action["/S"] != "/URI"
                    or url.scheme != "https"
                    or url.hostname not in ALLOWED
                    or url.username
                    or url.password
                ):
                    raise ValueError(f"Unexpected reference on page {n}")
    if links != {2, 5, 7}:
        raise ValueError("The contents page points to the wrong sections")
    print(
        "Eight A4 pages, eight bookmarks, three chapter links and external citations verified."
    )


def build(draft):
    pdf = PdfReader(FOLDER / "handout.pdf", strict=True)
    writer = PdfWriter(clone_from=pdf)
    writer.add_metadata(
        {
            "/Title": "Dan's AI 2026 wrapped · Project report",
            "/Author": "Dan Suman",
            "/Subject": "Skill distillation, training and the design of The Gravity Orchard",
        }
    )
    for n, name in enumerate(
        json.loads((FOLDER / "handout-chapters.json").read_text())
    ):
        writer.add_outline_item(f"{n + 1:02d}   {name}", n)
    output = io.BytesIO()
    writer.write(output)
    check(output.getvalue(), draft)
    path = FOLDER / "review-handout.pdf" if draft else FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(output.getvalue())


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--draft", action="store_true")
    cli.add_argument("--verify", action="store_true")
    args = cli.parse_args()
    if args.verify:
        check(
            (FOLDER / "review-handout.pdf" if args.draft else FILE).read_bytes(),
            args.draft,
        )
    else:
        build(args.draft)
