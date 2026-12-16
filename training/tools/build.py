"""Build self-contained pages. Reuse verified assets embedded in the shipped HTML.

For a clean build supply --archives with the three npm tarballs named in web/assets.json
(or authorize the pinned public downloads with --fetch-assets). No install step or server.
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import io
import json
import re
import sys
import tarfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from lab import DATA, read  # noqa: E402
from lab.audit import verify  # noqa: E402
from lab.sql import query  # noqa: E402

WEB = ROOT / "web"


def text(name):
    return (WEB / name).read_text(encoding="utf-8")


def b64(raw):
    return base64.b64encode(raw).decode("ascii")


def asset_bytes(args):
    """Check integrity before embedding third-party code and fonts."""
    embedded = {}
    if not (args.archives or args.fetch_assets):
        html = (ROOT / "index.html").read_text(encoding="utf-8")
        embedded = dict(
            re.findall(
                r"/\*asset:([a-z-]+)\*/url\(data:font/woff2;base64,([A-Za-z0-9+/=]+)\)", html
            )
        )
        engine = re.search(
            r'<script type="application/octet-stream" id="engine">([^<]+)</script>', html
        )
        if not engine:
            raise ValueError("No embedded SQLite. Supply the verified archives for a fresh build.")
        embedded["engine"] = engine[1]
    result = {}
    for package, record in json.loads(text("assets.json")).items():
        tar = None
        if not embedded:
            if args.archives:
                raw = (args.archives / (package + ".tgz")).read_bytes()
            else:
                with urllib.request.urlopen(record["url"], timeout=60) as response:
                    raw = response.read(18_000_000)
            if "sha512-" + b64(hashlib.sha512(raw).digest()) != record["integrity"]:
                raise ValueError(f"{package} archive digest failed")
            tar = tarfile.open(fileobj=io.BytesIO(raw))
        for tag, file in record["files"].items():
            if embedded:
                raw = base64.b64decode(embedded[tag], validate=True)
                if tag == "engine":
                    # Keep the original gzip container, whose header varies by Python and OS.
                    result["engine_gzip"] = raw
                    raw = gzip.decompress(raw)
            else:
                raw = tar.extractfile(file["name"]).read()
            if hashlib.sha256(raw).hexdigest() != file["sha256"]:
                raise ValueError(f"{tag} digest failed")
            result[tag] = raw
        if tar:
            tar.close()
    return result


def style(assets):
    css = text("base.css")
    for tag in ("dm-sans", "dm-sans-ext", "newsreader"):
        css = css.replace(
            "__" + tag + "__", f"/*asset:{tag}*/url(data:font/woff2;base64,{b64(assets[tag])})"
        )
    return css


def page_data():
    values = {k: read(k) for k in ("cases", "sft", "loop", "models", "case_sources")}
    values["seeds"] = {
        name: (DATA / (name + ".sql")).read_text(encoding="utf-8")
        for name in ("pets", "swimming", "revenue")
    }
    values["swimmers"] = query(
        "swimming",
        "SELECT s.ID, s.name, COUNT(r.ID) FROM swimmer s "
        "LEFT JOIN record r ON s.ID = r.Swimmer_ID GROUP BY s.ID, s.name ORDER BY s.ID",
    )["rows"]
    values["ownership"] = query(
        "pets",
        "SELECT h.StuID, h.PetID, p.PetType FROM Has_Pet h "
        "JOIN Pets p ON h.PetID = p.PetID ORDER BY h.StuID, h.PetID",
    )["rows"]
    return json.dumps(values, ensure_ascii=False, separators=(",", ":"), allow_nan=False).replace(
        "<", "\\u003c"
    )


def build(args):
    verify()
    assets = asset_bytes(args)
    css = style(assets)
    # Store only one compressed copy of the third-party SQLite runtime.
    engine = b64(
        assets.get("engine_gzip") or gzip.compress(assets["engine"], compresslevel=9, mtime=0)
    )
    sources = read("sources")
    replacements = {
        "SQL": "https://github.com/"
        + sources["sql"]["repo"]
        + "/blob/"
        + sources["sql"]["revision"],
        "LOOP": "https://github.com/"
        + sources["loop"]["repo"]
        + "/blob/"
        + sources["loop"]["revision"],
        "HF": "https://huggingface.co/xdannys9/Qwen4-35B-A3B-looped-pi-adapted/blob/"
        + read("models")["release"]["revision"],
        "STYLES": css + text("story.css"),
        "ENGINE": engine,
        "WORKER": text("sqlite-worker.js"),
        "DATA": page_data(),
        "SCRIPT": text("story.js") + "\n" + text("inspector.js") + "\nstart();",
    }
    pages = {"index.html": text("template.html")}
    if (WEB / "report.html").is_file():
        pages["report.html"] = text("report.html").replace(
            "__REPORT_CSS__", css + text("report.css")
        )
    for name, result in pages.items():
        for key, value in replacements.items():
            result = result.replace("__" + key + "__", value)
        path = ROOT / name
        if args.check:
            if path.read_text(encoding="utf-8") != result:
                raise ValueError(f"Stale {name}. Run tools/build.py first.")
        else:
            path.write_text(result, encoding="utf-8")
        print(name, "verified" if args.check else "built", f"({len(result.encode()):,} bytes)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--archives", type=Path, help="Local npm archives as <package>.tgz")
    source.add_argument("--fetch-assets", action="store_true", help="Download pinned npm archives")
    parser.add_argument("--check", action="store_true", help="Check shipped pages without edits")
    build(parser.parse_args())
