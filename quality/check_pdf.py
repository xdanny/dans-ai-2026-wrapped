"""Verify the editable deck's browser printout. Add named PDF bookmarks for projection."""

from __future__ import annotations

import argparse
import io
import json
from pathlib import Path

from pypdf import PdfReader, PdfWriter

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / ".local/tmp/pdfs"
FILE = ROOT / "output/pdf/dans-ai-2026-wrapped.pdf"


def inspect(reader, titles):
    if len(reader.pages) != len(titles) or len(titles) != 16:
        raise ValueError(f"{len(reader.pages)} pages for {len(titles)} chapters")
    text = []
    for i, page in enumerate(reader.pages):
        if page.get("/Annots"):
            raise ValueError(f"Unexpected annotation on slide {i + 1}")
        if abs(page.mediabox.height - page.mediabox.width * 9 / 16) > 0.5:
            raise ValueError("Check slide dimensions")
        record = " ".join(page.extract_text().split())
        if len(record) < 85 or "Speaker notes" in record:
            raise ValueError(f"Missing slide text or exposed notes on page {i + 1}")
        text.append(record)
    return "\n".join(text)


def convert(draft):
    titles = json.loads((FOLDER / "chapters.json").read_text())
    source = PdfReader(FOLDER / "deck.pdf", strict=True)
    words = inspect(source, titles)
    writer = PdfWriter(clone_from=source)
    # Chrome rounds physical units up by under half a point on this page size.
    # Limit the blank edge to the requested 16:9 canvas without rescaling text.
    for page in writer.pages:
        page.mediabox.lower_left = (
            0,
            float(page.mediabox.height) - float(page.mediabox.width) * 9 / 16,
        )
    writer.add_metadata(
        {
            "/Title": "Dan's AI 2026 wrapped",
            "/Author": "Dan Suman",
            "/Subject": "Three AI experiments for a team presentation",
        }
    )
    for n, title in enumerate(titles):
        writer.add_outline_item(f"{n + 1:02d}   {title}", n)
    data = io.BytesIO()
    writer.write(data)
    validate(data.getvalue(), titles, draft)
    if not draft and "study is running" in words:
        raise ValueError("Unfinished study text")
    path = FOLDER / "review.pdf" if draft else FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data.getvalue())
    print(path, len(data.getvalue()), "bytes")


def validate(data, titles, draft=False):
    pdf = PdfReader(io.BytesIO(data), strict=True)
    words = inspect(pdf, titles)
    if len(pdf.outline) != 16 or any(
        p in words + str(pdf.metadata) or p.encode() in data
        for p in (
            "/Users/",
            "/home/",
            "file:///",
            "127.0.0.1:",
            "localhost:",
            ".local/tmp",
        )
    ):
        raise ValueError("Check bookmarks and paths")
    if not draft and "study is running" in words:
        raise ValueError("Stale draft PDF")
    print(
        len(pdf.pages),
        "pages,",
        len(pdf.outline),
        "bookmarks,",
        len(words),
        "characters",
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--draft", action="store_true")
    cli.add_argument("--verify", action="store_true")
    args = cli.parse_args()
    if args.verify:
        validate(FILE.read_bytes(), [None] * 16)
    else:
        convert(args.draft)
