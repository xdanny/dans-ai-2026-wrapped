"""Export the checked-in HTML deck as an editable widescreen PowerPoint."""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from lxml import etree as ET
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Pt

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
GUIDE = ROOT / "guide"
WORK = ROOT / ".local/powerpoint"
FILENAME = "dans-ai-2026-wrapped.pptx"
W, H = 1440, 810
SCALE = 2 / 3  # CSS 1440 × 810 -> PowerPoint standard wide, 960 × 540 pt.
PALETTE = {
    "dk1": "132D28",
    "lt1": "F6F5F0",
    "dk2": "11362F",
    "lt2": "DFEDE6",
    "accent1": "00695D",
    "accent2": "A13E25",
    "accent3": "435E53",
    "accent4": "A7E4C8",
    "accent5": "F5E9CF",
    "accent6": "10273D",
    "hlink": "00695D",
    "folHlink": "894930",
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def local(reference: str, *, must_exist: bool) -> str:
    url = urlsplit(reference)
    require(
        not url.scheme
        and not url.netloc
        and reference.startswith("../")
        and "%" not in url.path
        and "\\" not in reference
        and "\n" not in reference,
        "Expected a repository-relative demo or asset path",
    )
    path = (GUIDE / url.path).resolve()
    require(path.is_relative_to(ROOT), f"Outside this checkout: {reference}")
    if url.path.endswith("/"):
        path /= "index.html"
    if must_exist:
        require(path.is_file(), f"Missing local target {reference}")
    return path.relative_to(ROOT).as_posix()


def notes(slide):
    sources = [
        f"guide/deck.html#{slide['id']}",
        f"{slide['label']} (from guide/deck.html)  ·  {slide['demo']}",
    ]
    sources.extend(
        local(image["src"], must_exist=True) + ("  ·  " + image["alt"] if image["alt"] else "")
        for image in slide["images"]
    )
    sources.extend(f"guide/deck.html#{slide['id']}  ·  {s}" for s in slide["figures"])
    return "\n".join([slide["notes"], "", "[Sources]", *sources, "[/Sources]"])


def source_id(deck):
    """Tie a packaged draft to its exact text, styling, navigation and visual inputs."""
    assets = {
        local(image["src"], must_exist=True)
        for slide in deck["slides"]
        for image in slide["images"]
    }
    digest = hashlib.sha256()
    for path in sorted(assets | {"guide/deck.html", "guide/deck.css", "guide/deck.js"}):
        digest.update(path.encode() + b"\0")
        digest.update(hashlib.sha256((ROOT / path).read_bytes()).digest())
    return "urn:sha256:" + digest.hexdigest()


def capture(work, draft):
    subprocess.run(["node", str(HERE / "capture.mjs"), str(work)], cwd=ROOT, check=True)
    deck = json.loads((work / "deck.json").read_text())
    for i, s in enumerate(deck["slides"], 1):
        require(s["page"] == f"{i:02} / 16", f"Unexpected slide number {s['page']}")
        local(s["demo"], must_exist=not draft)
        notes(s)
    if not draft:
        status = json.loads((ROOT / "pipeline/study/results/index.json").read_text())
        require(status["complete"] is True, "Study is still running. Use --draft.")
        require("study is running" not in json.dumps(deck), "A study placeholder remains")
    return deck


def line_text(line):
    return "".join(run["text"] for run in line["runs"])


def artwork(slide, path):
    # A true PowerPoint background keeps decorative lines and illustrations out
    # of the selection order. Its source is the same page with text fill hidden.
    _, rid = slide.part.get_or_add_image_part(str(path))
    bg = ET.Element(qn("p:bg"))
    props = ET.SubElement(bg, qn("p:bgPr"))
    fill = ET.SubElement(props, qn("a:blipFill"))
    ET.SubElement(fill, qn("a:blip"), {qn("r:embed"): rid})
    ET.SubElement(ET.SubElement(fill, qn("a:stretch")), qn("a:fillRect"))
    slide._element.cSld.insert(0, bg)


def px(n):
    return Pt(n * SCALE)


def put_text(slide, block, index):
    lines = block["lines"]
    first = lines[0]
    size = max(r["font"]["size"] for r in first["runs"])
    # Match the browser's measured baseline and preserve multiline paragraphs.
    leading = first["bottom"] - first["y"]
    top = first["baseline"] - leading + 0.2 * size
    left = min(line["x"] for line in lines)
    right = max(line["end"] for line in lines)
    spare = min(12, max(4, (right - left) * 0.03))
    if block["right"]:
        left = max(0, left - spare)
    else:
        right = min(W, right + spare)
    bottom = max(lines[-1]["bottom"], lines[-1]["baseline"] + 0.22 * size)
    if block["area"] == "title":
        shape = slide.shapes.title
        shape.left, shape.top = px(left), px(top)
        shape.width, shape.height = px(right - left), px(bottom - top)
    else:
        shape = slide.shapes.add_textbox(px(left), px(top), px(right - left), px(bottom - top))
    shape.name = f"{block['area'].title()} {index:02} · {line_text(first)[:60]}"
    tf = shape.text_frame
    tf.clear()
    tf.margin_top = tf.margin_right = tf.margin_bottom = tf.margin_left = 0
    tf.word_wrap = False
    tf.auto_size = MSO_AUTO_SIZE.NONE
    tf.vertical_anchor = MSO_ANCHOR.TOP
    for i, line in enumerate(lines):
        p = tf.paragraphs[0] if not i else tf.add_paragraph()
        p.space_before = p.space_after = Pt(0)
        p.line_spacing = px(leading if i == 0 else line["baseline"] - lines[i - 1]["baseline"])
        p.alignment = PP_ALIGN.RIGHT if block["right"] else PP_ALIGN.LEFT
        for atom in line["runs"]:
            spec = atom["font"]
            run = p.add_run()
            run.text = atom["text"]
            run.font.name = spec["face"]
            run.font.bold = spec["bold"]
            run.font.italic = spec["italic"]
            run.font.size = px(spec["size"])
            run.font.color.rgb = RGBColor.from_string(spec["color"])
            rpr = run._r.get_or_add_rPr()
            rpr.set("spc", str(round(100 * SCALE * spec["tracking"])))
            rpr.set("kern", "0")
            rpr.set("lang", "en-US")


def finalize(raw, deck, thumbnail):
    """Set a matching editing theme, deterministic ZIP records and real metadata."""
    data = io.BytesIO()
    slides = deck["slides"]
    with ZipFile(raw) as before, ZipFile(data, "w") as after:
        for name in sorted(before.namelist()):
            item = before.read(name)
            xml = None
            if re.fullmatch(r"ppt/theme/theme\d+.xml", name):
                xml = ET.fromstring(item)
                xml.set("name", "Wrapped")
                scheme = xml.find(".//" + qn("a:clrScheme"))
                scheme.set("name", "Wrapped")
                for role, rgb in PALETTE.items():
                    el = scheme.find(qn("a:" + role))
                    el.clear()
                    ET.SubElement(el, qn("a:srgbClr"), val=rgb)
                for role, kind in (("majorFont", "serif"), ("minorFont", "sans")):
                    xml.find(".//" + qn("a:" + role) + "/" + qn("a:latin")).set(
                        "typeface", deck["fonts"][kind]
                    )
            elif name == "docProps/core.xml":
                xml = ET.fromstring(item)
                for tag in ("created", "modified"):
                    xml.remove(xml.find("{*}" + tag))
            elif name == "docProps/app.xml":
                xml = ET.fromstring(item)
                for tag, value in {
                    "Slides": len(slides),
                    "Notes": len(slides),
                    "TotalTime": 0,
                    "PresentationFormat": "Widescreen (16:9)",
                    "Application": "python-pptx",
                }.items():
                    xml.find("{*}" + tag).text = str(value)
                # Omit the placeholder template's stale part list and statistics.
                for tag in ("HeadingPairs", "TitlesOfParts", "Paragraphs", "Words", "AppVersion"):
                    xml.remove(xml.find("{*}" + tag))
            elif name == "docProps/thumbnail.jpeg":
                item = thumbnail.read_bytes()
            if xml is not None:
                item = ET.tostring(xml, encoding="UTF-8", xml_declaration=True, standalone=True)
            after.writestr(ZipInfo(name), item, compress_type=ZIP_DEFLATED, compresslevel=6)
    return data.getvalue()


def build(deck, work):
    prs = Presentation()
    # Omit python-pptx's default binary printer profile from the portable package.
    for relation in list(prs.part.rels.values()):
        if relation.reltype.endswith("/printerSettings"):
            prs.part.drop_rel(relation.rId)
    prs.slide_width, prs.slide_height = px(W), px(H)
    prs._element.find(qn("p:sldSz")).set("type", "screen16x9")
    cover = deck["slides"][0]
    props = prs.core_properties
    props.title = cover["title"]
    props.author = props.last_modified_by = cover["author"]
    props.subject = "Team presentation"
    props.identifier = source_id(deck)
    props.comments = ""
    props.language = "en-US"
    for s in deck["slides"]:
        slide = prs.slides.add_slide(prs.slide_layouts[5])  # native title placeholder
        slide._element.cSld.set("name", s["chapter"])
        artwork(slide, work / (s["id"] + "-art.png"))
        for index, block in enumerate(s["blocks"], 1):
            put_text(slide, block, index)
        tf = slide.notes_slide.notes_text_frame
        tf.text = notes(s)
        for i, p in enumerate(tf.paragraphs):
            p.font.name = deck["fonts"]["sans"]
            p.font.size = Pt(13 if i == 0 else 10)
            p.font.color.rgb = RGBColor.from_string("132D28" if i == 0 else "435E53")
            p.font.bold = p.text == "[Sources]"
    data = io.BytesIO()
    prs.save(data)
    return finalize(data, deck, work / (cover["id"] + ".jpeg"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--draft", action="store_true", help="Allow pending study and demo targets")
    parser.add_argument("--output", type=Path, help="New .pptx file")
    parser.add_argument("--replace", action="store_true", help="Replace a previous export")
    parser.add_argument(
        "--render", action="store_true", help="Check all slides in headless LibreOffice"
    )
    parser.add_argument(
        "--verify", type=Path, help="Check an existing .pptx against the current HTML"
    )
    args = parser.parse_args()
    work = WORK / "snapshot"
    output = args.output or (WORK if args.draft else ROOT / "output/slides") / FILENAME
    if args.verify and (args.output or args.replace):
        parser.error("--verify never writes the supplied presentation")
    if not args.verify and (output.suffix.lower() != ".pptx" or output.is_symlink()):
        parser.error("Choose a regular .pptx destination")
    if not args.verify and output.exists() and not args.replace:
        parser.error("Output already exists. Choose a new path or specify --replace.")
    deck = capture(work, args.draft)
    data = args.verify.read_bytes() if args.verify else build(deck, work)
    from validate import check_package, render

    check_package(data, deck, work)
    if args.render:
        render(data, deck, work)
    if not args.verify:
        output.parent.mkdir(parents=True, exist_ok=True)
        with output.open("wb" if args.replace else "xb") as file:
            file.write(data)
    print(f"{args.verify or output}  ·  {len(data):,} bytes")


if __name__ == "__main__":
    main()
