#!/usr/bin/env python3
"""Stage a site from an audited list, with no build-time dependencies or network."""

from __future__ import annotations

import argparse
import hashlib
import os
import posixpath
import shutil
import sys
import tempfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

if __package__:
    from .inventory import ROOT, files, regular, require, sha
else:
    from inventory import ROOT, files, regular, require, sha

LOCK = "pages/release.sha256"
VIRTUAL = {
    # Scene selectors and tabs are built on demand by the local scripts.
    "training/index.html": {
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
    },
    "distill/viewer/index.html": {"compare", "evidence", "skill", "notes"},
    "hyperplane/studio/index.html": {
        "home",
        "brief",
        "board",
        "preview",
        "controls",
        "retest",
        "duration",
        "reach",
        "decision",
        "reset",
    },
}


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.references = []

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if values.get("id"):
            self.ids.add(values["id"])
        for attr in ("href", "src", "poster", "data-demo"):
            url = values.get(attr)
            if url:
                self.references.append((tag, attr, url))


def check_links(root, names):
    pages = {}
    for name in sorted(names):
        if name.endswith(".html"):
            page = pages[name] = Links()
            page.feed(regular(root, name).read_text(encoding="utf-8"))
            page.close()
    checked = 0
    for name, page in pages.items():
        for tag, attr, value in page.references:
            url = urlsplit(value)
            if url.scheme == "https" and tag == "a" and attr == "href":
                continue
            if url.scheme == "data" and tag in {"img", "link"}:
                continue
            require(
                not (url.scheme or url.netloc or unquote(url.path).startswith("/")),
                f"{name} requires an external or root-relative asset: {value[:120]}",
            )
            target = name
            if url.path:
                target = posixpath.normpath(
                    posixpath.join(posixpath.dirname(name), unquote(url.path))
                )
                if target == ".":
                    target = "index.html"
                elif target not in names:
                    target += "/index.html"
            require(target in names, f"{name} points outside the web bundle: {value}")
            anchor = unquote(url.fragment)
            if anchor and target in pages and "=" not in anchor:
                require(
                    anchor in pages[target].ids or anchor in VIRTUAL.get(target, set()),
                    f"{name} points to a missing heading: {value}",
                )
            checked += 1
    return len(pages), checked


def manifest(root=ROOT):
    data = files(root, final=True)
    records = []
    for name, pin in sorted(data.items()):
        path = regular(root, name)
        digest = sha(path)
        require(not pin or digest == pin, f"Integrity mismatch: {name}")
        records.append(f"{digest}  {name}\n")
    checks = check_links(root, data)
    return "".join(records), checks


def confirm(root, frozen):
    """Only copy the exact reviewed source contents, including binary assets."""
    content = regular(root, LOCK).read_text(encoding="utf-8")
    if content != frozen:
        old = set(content.splitlines())
        new = set(frozen.splitlines())
        changed = sorted({line.split("  ", 1)[-1] for line in old ^ new})
        raise ValueError(
            f"{len(changed)} web files changed. Review before --freeze: {', '.join(changed[:6])}"
        )


def verify_site(path, frozen):
    require(
        not path.is_symlink() and path.is_dir(), "Output must be an ordinary directory"
    )
    want = {row.split("  ", 1)[1]: row[:64] for row in frozen.splitlines()}
    require(
        (path / "SHA256SUMS").is_file()
        and not (path / "SHA256SUMS").is_symlink()
        and (path / "SHA256SUMS").read_bytes() == frozen.encode(),
        "Missing or stale site receipt",
    )
    seen = set()
    for item in path.rglob("*"):
        require(not item.is_symlink(), "Refusing a symlink in the built site")
        if item.is_dir():
            continue
        name = item.relative_to(path).as_posix()
        if name in {"SHA256SUMS", ".nojekyll"}:
            continue
        require(
            name in want and item.is_file() and sha(item) == want[name],
            f"Unexpected or modified output file {name}",
        )
        seen.add(name)
    require(
        seen == set(want) and (path / ".nojekyll").read_bytes() == b"",
        "Incomplete built site",
    )
    return seen


def stage(root, frozen):
    destination = root / "_site"
    require(not destination.is_symlink(), "Refusing a symlink as _site")
    # Never discard unlisted or modified user files, even in an older output.
    if destination.exists():
        receipt = destination / "SHA256SUMS"
        require(
            receipt.is_file() and not receipt.is_symlink(), "Unrecognized _site folder"
        )
        verify_site(destination, receipt.read_text(encoding="utf-8"))
    with tempfile.TemporaryDirectory(prefix=".staging-", dir=root) as temporary:
        candidate = Path(temporary) / "site"
        for row in frozen.splitlines():
            _, name = row.split("  ", 1)
            target = candidate / name
            source = regular(root, name)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
        (candidate / ".nojekyll").touch()
        (candidate / "SHA256SUMS").write_bytes(frozen.encode())
        names = verify_site(candidate, frozen)
        check_links(candidate, names)
        old = Path(temporary) / "previous"
        if destination.exists():
            destination.rename(old)
        try:
            candidate.rename(destination)
        except BaseException:
            if old.exists():
                old.rename(destination)
            raise
    return destination


def archive(site, frozen):
    """Fixed order, file modes and times make identical local builds reproducible."""
    names = verify_site(site, frozen)
    folder = site.parent / "output" / "site"
    require(
        not folder.is_symlink() and not folder.parent.is_symlink(),
        "Symlink in archive path",
    )
    folder.mkdir(exist_ok=True, parents=True)
    output = folder / "dans-ai-2026-wrapped.zip"
    start = (
        b"Dan's AI 2026 wrapped\n\n"
        b"Extract this folder. From here, run\n\n"
        b"python3 -m http.server 8714 --bind 127.0.0.1 --directory site\n\n"
        b"Open http://127.0.0.1:8714/ in a recent browser. Use Ctrl+C to stop.\n"
        b"Opening index.html directly prevents browsers from reading the trace data.\n"
        b"No downloads or model access are needed for the recorded labs.\n"
        b"Use the repository for fresh runs and local model setup.\n"
    )
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        path = Path(temp) / "edition.zip"
        with ZipFile(path, "w") as out:
            for name in [
                "START-HERE.txt",
                *sorted(names | {"SHA256SUMS", ".nojekyll"}),
            ]:
                first = name == "START-HERE.txt"
                info = ZipInfo(
                    "wrapped/" + (name if first else "site/" + name),
                    (2026, 12, 15, 0, 0, 0),
                )
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                out.writestr(
                    info,
                    start if first else (site / name).read_bytes(),
                    compress_type=ZIP_DEFLATED,
                    compresslevel=6,
                )
        with ZipFile(path) as check:
            require(check.testzip() is None, "Damaged zip")
            for row in frozen.splitlines():
                digest, name = row.split("  ", 1)
                require(
                    hashlib.sha256(check.read("wrapped/site/" + name)).hexdigest()
                    == digest,
                    f"Archived contents mismatch: {name}",
                )
        os.replace(path, output)
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    choices = parser.add_mutually_exclusive_group()
    choices.add_argument(
        "--freeze",
        action="store_true",
        help="Record a reviewed edition for version control",
    )
    choices.add_argument(
        "--check",
        action="store_true",
        help="Check all inputs and internal links without writing",
    )
    parser.add_argument(
        "--zip",
        action="store_true",
        help="Build and check a portable static archive too",
    )
    args = parser.parse_args()
    if args.zip and (args.freeze or args.check):
        parser.error("Use --zip on a normal build")
    frozen, (pages, targets) = manifest()
    print(
        f"{pages} HTML pages, {targets} local links and {len(frozen.splitlines())} source files checked."
    )
    if args.freeze:
        require(not (ROOT / LOCK).is_symlink(), "Refusing symlink to receipt")
        (ROOT / LOCK).write_bytes(frozen.encode())
        print(f"Recorded {LOCK}. Review its diff and rebuild before delivery.")
        return
    confirm(ROOT, frozen)
    if args.check:
        return
    site = stage(ROOT, frozen)
    print(f"Verified {site.name}/. No deployment requested.")
    if args.zip:
        bundle = archive(site, frozen)
        print(f"Verified {bundle.relative_to(ROOT)}, SHA-256 {sha(bundle)}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError) as exc:
        sys.exit(f"Site build stopped. {exc}")
