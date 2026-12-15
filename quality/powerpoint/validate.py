"""Audit the PPTX package and compare a separate office rendering with Chromium."""

from __future__ import annotations

import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
from pathlib import Path
from zipfile import ZipFile

from export import PALETTE, SCALE, H, W, line_text, notes, px, require, source_id
from lxml import etree as ET
from PIL import Image, ImageChops, ImageStat
from pptx import Presentation
from pptx.oxml.ns import qn
from pypdf import PdfReader


def normalized(text):
    return "".join(unicodedata.normalize("NFKC", text).split())


def office_order(s):
    # The native title placeholder is the first shape in PowerPoint's reading order.
    return sorted(s["blocks"], key=lambda b: b["area"] != "title")


def inspect_zip(data):
    with ZipFile(io.BytesIO(data)) as package:
        require(not package.testzip(), "Damaged PPTX")
        require(len(package.namelist()) == len(set(package.namelist())), "Duplicate ZIP item")
        for name in package.namelist():
            require(not name.endswith(".bin"), f"Unexpected executable or embedding in {name}")
            if not name.endswith((".xml", ".rels")):
                continue
            content = package.read(name)
            require(
                not re.search(
                    rb"/Users/|/home/|file:/|127\.0\.0\.1|localhost:|\.local/|Steve Canny",
                    content,
                    re.IGNORECASE,
                ),
                f"Local path, default author or address in {name}",
            )
            root = ET.fromstring(content)
            if name.endswith(".rels"):
                for relation in root:
                    require(
                        relation.get("TargetMode", "Internal") == "Internal"
                        and not re.search(r"^[A-Za-z]+:|^//", relation.get("Target", "")),
                        f"External relationship in {name}",
                    )
            require(
                not root.xpath("//*[local-name()='hlinkClick' or local-name()='hlinkHover']"),
                f"Unexpected link in {name}",
            )
        theme = ET.fromstring(package.read("ppt/theme/theme1.xml"))
        scheme = theme.find(".//" + qn("a:clrScheme"))
        for role, rgb in PALETTE.items():
            require(scheme.find(qn("a:" + role))[0].get("val") == rgb, f"Wrong {role} color")


def check_package(data, deck, work):
    inspect_zip(data)
    prs = Presentation(io.BytesIO(data))
    props = prs.core_properties
    cover = deck["slides"][0]
    require(len(prs.slides) == len(deck["slides"]) == 16, "Expected 16 slides")
    require((prs.slide_width, prs.slide_height) == (px(W), px(H)), "Expected a wide slide")
    require(props.author == props.last_modified_by == cover["author"] == "Dan Suman", "Author")
    require(props.title == cover["title"], "Wrong document title")
    require(props.identifier == source_id(deck), "Stale HTML, CSS, script or visual asset")
    editable = 0
    for s, page in zip(deck["slides"], prs.slides, strict=True):
        tag = s["id"]
        require(page.has_notes_slide, f"Missing notes on {tag}")
        speaker = page.notes_slide.notes_text_frame.text
        require(speaker == notes(s), f"Notes or sources differ on {tag}")
        require(s["demo"] in speaker and "[Sources]" in speaker, f"Missing source on {tag}")
        require(normalized(page.shapes.title.text) == normalized(s["title"]), f"Title on {tag}")
        blip = page._element.cSld.find(".//" + qn("a:blip"))
        require(blip is not None, f"Missing artwork on {tag}")
        art = page.part.related_part(blip.get(qn("r:embed"))).blob
        with Image.open(io.BytesIO(art)) as img:
            require(img.size == (W * 2, H * 2), f"Low-resolution artwork on {tag}")
            img.verify()
        source = work / f"{tag}-art.png"
        # Chromium may round a few antialiased edge pixels differently between runs.
        if art != source.read_bytes():
            with Image.open(io.BytesIO(art)) as img, Image.open(source) as expected_art:
                delta = ImageChops.difference(img.convert("RGB"), expected_art.convert("RGB"))
                require(max(ImageStat.Stat(delta).mean) < 0.1, f"Changed artwork on {tag}")
        blocks = office_order(s)
        shapes = list(page.shapes)
        require(len(shapes) == len(blocks), f"Missing text element on {tag}")
        for i, (shape, block) in enumerate(zip(shapes, blocks, strict=True)):
            expected = "\n".join(map(line_text, block["lines"]))
            require(shape.has_text_frame and shape.text == expected, f"Changed text on {tag}")
            editable += 1
            require(
                0 <= shape.left < shape.left + shape.width <= prs.slide_width
                and 0 <= shape.top < shape.top + shape.height <= prs.slide_height,
                f"Off-slide text on {tag}: {shape.name}",
            )
            for other in shapes[:i]:
                dx = min(shape.left + shape.width, other.left + other.width) - max(
                    shape.left, other.left
                )
                dy = min(shape.top + shape.height, other.top + other.height) - max(
                    shape.top, other.top
                )
                require(
                    min(dx, dy) <= px(1),
                    f"Overlapping shapes on {tag}: {other.name} / {shape.name}",
                )
    print(f"16 slides · {editable} editable text shapes · 16 notes and sources · no external links")


def check_rendered_text(page, slide):
    tag = slide["id"]
    require(not page.get("/Annots"), f"Unexpected PDF annotation on {tag}")
    require(
        abs(float(page.mediabox.width) - W * SCALE) < 0.1
        and abs(float(page.mediabox.height) - H * SCALE) < 0.1,
        f"Unexpected page size for {tag}",
    )
    fragments = []

    def visit(text, current, matrix, font, size):
        if normalized(text):
            x = matrix[4] * current[0] + matrix[5] * current[2] + current[4]
            y = matrix[4] * current[1] + matrix[5] * current[3] + current[5]
            fragments.append((normalized(text), x / SCALE, H - y / SCALE))

    page.extract_text(visitor_text=visit)
    for block in office_order(slide):
        for line in block["lines"]:
            expected = normalized(line_text(line))
            require(fragments, f"Missing rendered text on {tag}")
            text, x, y = fragments.pop(0)
            while fragments and len(text) < len(expected):
                text += fragments.pop(0)[0]
            require(text == expected, f"Wrong rendered text on {tag}: {expected}")
            require(
                abs(x - line["x"]) <= 8 and abs(y - line["baseline"]) <= 4,
                f"Position changed on {tag}: {expected} at {x:.1f}, {y:.1f}",
            )
    require(not fragments, f"Unexpected rendered text on {tag}")


def office_environment(folder):
    env = dict(os.environ)
    env["XDG_CACHE_HOME"] = str(folder / "cache")
    fontdir = os.environ.get("POWERPOINT_FONT_DIR")
    if not fontdir and sys.platform == "darwin":
        fontdir = "/System/Library/Fonts/Supplemental"
    if fontdir:
        require(Path(fontdir).is_dir(), "Missing font directory")
        # A few portable headless builds otherwise fall back to their bundled
        # typefaces even when the OS and Chromium can both see the office fonts.
        cfg = ET.Element("fontconfig")
        ET.SubElement(cfg, "dir").text = str(Path(fontdir).resolve())
        ET.SubElement(cfg, "cachedir", prefix="xdg").text = "fontconfig"
        config = folder / "fonts.conf"
        config.write_bytes(ET.tostring(cfg, encoding="UTF-8", xml_declaration=True))
        env["FONTCONFIG_FILE"] = str(config)
    return env


def office_pdf(office, candidate, with_notes):
    sandbox = candidate.parent
    names = ["UseLosslessCompression"]
    if with_notes:
        names.extend(["ExportNotesPages", "ExportOnlyNotesPages"])
    options = {name: {"type": "boolean", "value": "true"} for name in names}
    subprocess.run(
        [
            office,
            "-env:UserInstallation=" + (sandbox / "profile").as_uri(),
            "--headless",
            "--norestore",
            "--convert-to",
            "pdf:impress_pdf_Export:" + json.dumps(options),
            "--outdir",
            str(sandbox),
            str(candidate),
        ],
        env=office_environment(sandbox),
        stdout=subprocess.PIPE,
        check=True,
        timeout=120,
    )
    return candidate.with_suffix(".pdf")


def render(data, deck, work):
    office = os.environ.get("SOFFICE") or shutil.which("soffice") or shutil.which("libreoffice")
    poppler = os.environ.get("PDFTOPPM") or shutil.which("pdftoppm")
    require(office and poppler, "Set SOFFICE and PDFTOPPM or put both programs on PATH")
    output = work.parent / "render"
    output.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output) as temp:
        sandbox = Path(temp)
        candidate = sandbox / "slides.pptx"
        candidate.write_bytes(data)
        notes_pdf = office_pdf(office, candidate, True).rename(sandbox / "notes.pdf")
        notes_reader = PdfReader(io.BytesIO(notes_pdf.read_bytes()), strict=True)
        require(len(notes_reader.pages) == len(deck["slides"]), "Missing speaker pages")
        for page, s in zip(notes_reader.pages, deck["slides"], strict=True):
            require(
                normalized(notes(s)) in normalized(page.extract_text()),
                f"Clipped notes or sources on {s['id']}",
            )
        pdf = office_pdf(office, candidate, False)
        reader = PdfReader(io.BytesIO(pdf.read_bytes()), strict=True)
        require(len(reader.pages) == len(deck["slides"]), "Missing rendered pages")
        for page, s in zip(reader.pages, deck["slides"], strict=True):
            check_rendered_text(page, s)
        subprocess.run(
            [poppler, "-png", "-scale-to", str(W), str(pdf), str(sandbox / "slide")],
            check=True,
            timeout=120,
        )
        differences = []
        for i, s in enumerate(deck["slides"], 1):
            image = sandbox / f"slide-{i:02}.png"
            with Image.open(image) as actual, Image.open(work / (s["id"] + ".png")) as source:
                require(actual.size == source.size, f"Raster size mismatch on slide {i}")
                # Read-only image comparison. Retain the renderer's original PNG.
                delta = ImageChops.difference(actual.convert("RGB"), source.convert("RGB"))
                mean = sum(ImageStat.Stat(delta).mean) / 3
                require(mean < 8, f"Visual drift on slide {i}, mean RGB error {mean:.2f}")
                differences.append(mean)
        for file in (notes_pdf, pdf, *sandbox.glob("slide-*.png")):
            file.replace(output / file.name)
    print(
        f"16 slides and 16 speaker pages rendered · all lines checked · "
        f"max mean RGB error {max(differences):.2f}/255"
    )
