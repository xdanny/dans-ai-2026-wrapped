"""Protect the relationships between local data, published counts and the shipped pages."""

from __future__ import annotations

import json
import re
import subprocess
import sys
import unittest
from html.parser import HTMLParser
from urllib.parse import urlsplit

from lab import ROOT, read
from lab.outcomes import disposition


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.ids = set()
        self.references = []
        self.feed(path.read_text(encoding="utf-8"))

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if "id" in values:
            self.ids.add(values["id"])
        if tag == "a":
            self.references.append(values.get("href", ""))
        if "src" in values:
            raise AssertionError(f"Unexpected external asset on {tag}")


class PackageTests(unittest.TestCase):
    def test_self_contained_pages_match_source_and_asset_hashes(self):
        result = subprocess.run(
            [sys.executable, "-B", str(ROOT / "tools/build.py"), "--check"],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("index.html verified", result.stdout)
        self.assertIn("report.html verified", result.stdout)

    def test_relative_navigation_and_companion_links(self):
        pages = {name: Page(ROOT / name) for name in ("index.html", "report.html")}
        scenes = {
            "stage",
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
        }
        companions = {"adapter/index.html", "rebuild/index.html"}
        source = "\n".join(
            (ROOT / "web" / filename).read_text(encoding="utf-8")
            for filename in ("story.js", "inspector.js")
        )
        links = re.findall(r'(?:href="|jump\(")([a-zA-Z0-9._/#-]+)', source)
        self.assertTrue(companions.issubset(links))
        pages["index.html"].references.extend(links)
        for filename, page in pages.items():
            for href in page.references:
                target = urlsplit(href)
                if target.scheme:
                    self.assertEqual(target.scheme, "https")
                    continue
                dest = target.path or filename
                if href == "../index.html":
                    self.assertTrue((ROOT.parent / "index.html").is_file())
                    continue
                self.assertFalse(target.netloc or dest.startswith("/") or ".." in dest.split("/"))
                if dest in companions:
                    continue
                self.assertTrue((ROOT / dest).is_file(), href)
                if target.fragment:
                    ids = scenes if dest == "index.html" else pages[dest].ids
                    self.assertIn(target.fragment, ids, href)

    def test_deepswe_complete_trials_are_the_same_population(self):
        panel = read("loop")["panels"]["deep"]
        complete = [t for t in panel["tasks"] if disposition(t) != "missing"]
        self.assertEqual(len(complete), 107)
        self.assertEqual(len({t["family"] for t in complete}), 87)
        self.assertEqual(len({t["repo"] for t in complete}), 87)
        for arm, turns in (("stock", 55.28), ("loop", 54.03)):
            self.assertEqual(sum(t[arm]["patch"] for t in complete), 55)
            self.assertEqual(
                round(sum(t[arm]["turns"] for t in complete) / len(complete), 2), turns
            )
        self.assertEqual([round(x, 2) for x in panel["summary"]["attainable_pp"]], [-4.42, 3.54])

    def test_reconstruction_receipt_cross_checks_reference_audit(self):
        receipt = json.loads((ROOT / "reproduction/verified.json").read_text(encoding="utf-8"))
        self.assertFalse(receipt["training_started"])
        self.assertEqual(receipt["unchanged_targets"], read("sft")["brief_preflight"]["row_count"])
        self.assertEqual(receipt["full_sqlite_comparisons"], 9)
        for key, executed, empty in (("reference", 678, 13), ("proxy", 326, 5)):
            scores = read("sft")["panels"][key]
            roster = receipt["endpoint_rosters"][key]
            keys = read("references")["panels"][key]
            self.assertEqual(keys["turns"], scores["turns"])
            self.assertEqual(keys["turns"], roster["turns"])
            self.assertEqual(keys["turns"], keys["executed"] + len(keys["failures"]))
            self.assertEqual((keys["executed"], keys["empty"]), (executed, empty))
            self.assertEqual(roster["dialogs"], scores["dialogs"])


if __name__ == "__main__":
    unittest.main()
