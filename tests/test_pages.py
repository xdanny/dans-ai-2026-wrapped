from __future__ import annotations

import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from lab import web_path
from pages import build, inventory


class ControlledPublication(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)

    def write(self, name, data):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(data, encoding="utf-8")
        return hashlib.sha256(data.encode()).hexdigest() + "  " + name + "\n"

    def test_api_and_pages_expose_only_reviewed_assets(self):
        for name in (
            "training/web/assets.json",
            "training/web/report.html",
            "training/lab/local.py",
            "training/adapter/runtime/.venv/pip.json",
            "training/private/candidate.json",
            "hyperplane/.lab/receipt.json",
            "pipeline/study/heldout/green-2025-01/taxi_trips.parquet",
            "native/lock.json",
            "vendor/quail-mlx/README.md",
            "assets/backup.json",
        ):
            self.assertIsNone(web_path("/" + name))
        self.assertEqual(web_path("/training"), web_path("/training/index.html"))
        self.assertEqual(web_path("/training/"), web_path("/training/index.html"))
        self.assertEqual(web_path("/?speaker=1"), inventory.ROOT / "index.html")
        self.assertIsNotNone(web_path("/training/adapter/probe_t4.py"))

    def test_refuses_partial_results(self):
        self.write(inventory.STUDENTS + "index.json", '{"complete":false}')
        self.assertEqual(
            list(inventory.student_files(self.root, final=False)),
            [inventory.STUDENTS + "index.json"],
        )
        with self.assertRaisesRegex(ValueError, "partial"):
            inventory.student_files(self.root, final=True)

    def test_no_encoded_or_traversal_paths_in_manifests(self):
        for name in (
            "../x",
            "/x",
            "x/./a",
            "x//a",
            "x/..",
            r"win\path",
            "%2fother",
            ".git/config",
            "thing/.lab/a",
            "foo/node_modules/thing.js",
            "bad\nheader",
            "thing/.env",
        ):
            with self.subTest(name=name), self.assertRaises(ValueError):
                inventory.check_name(name)
        self.write("folder/legit.txt", "ok")
        (self.root / "alias").symlink_to(self.root / "folder", target_is_directory=True)
        (self.root / "leaf.txt").symlink_to(self.root / "folder/legit.txt")
        for bad in ("alias/legit.txt", "leaf.txt"):
            with self.assertRaisesRegex(ValueError, "Symlink"):
                inventory.regular(self.root, bad)

    def test_links_survive_project_prefix_and_have_targets(self):
        index = "index.html"
        second = "guide/index.html"
        self.write(index, '<a href="guide/#test">Open</a>')
        self.write(second, '<h2 id="test">Test</h2><a href="../">Return</a>')
        self.assertEqual(build.check_links(self.root, {index, second}), (2, 2))
        for bad in (
            "/other",
            "missing",
            "guide/#missing",
            "../index.html",
            "//cdn.test/script.js",
            "https://cdn.test/script.js",
            "data:text/html,test",
            "javascript:void(0)",
        ):
            self.write(index, f'<script src="{bad}"></script>')
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                build.check_links(self.root, {index, second})

    def test_integrity_prevents_silent_changes(self):
        self.write("index.html", "Before")
        with patch.object(build, "files", return_value={"index.html": None}):
            frozen, _ = build.manifest(self.root)
            self.write(build.LOCK, frozen)
            build.confirm(self.root, frozen)
            self.write("index.html", "After")
            updated, _ = build.manifest(self.root)
            with self.assertRaisesRegex(ValueError, "web files changed"):
                build.confirm(self.root, updated)
            with self.assertRaisesRegex(ValueError, "modified output"):
                build.stage(self.root, frozen)
        with patch.object(build, "files", return_value={"index.html": "0" * 64}), self.assertRaisesRegex(ValueError, "Integrity mismatch"):
            build.manifest(self.root)

    def test_deterministic_zip_and_no_unspecified_files(self):
        frozen = self.write("index.html", "<p>Example</p>")
        self.write("results.json", "do not include")
        site = build.stage(self.root, frozen)
        output = build.archive(site, frozen)
        original = output.read_bytes()
        with ZipFile(output) as z:
            self.assertEqual(
                set(z.namelist()),
                {
                    "wrapped/START-HERE.txt",
                    "wrapped/site/.nojekyll",
                    "wrapped/site/SHA256SUMS",
                    "wrapped/site/index.html",
                },
            )
        self.assertEqual(
            build.archive(build.stage(self.root, frozen), frozen).read_bytes(), original
        )
        self.write("_site/other.json", "keep")
        with self.assertRaisesRegex(ValueError, "Unexpected"):
            build.stage(self.root, frozen)
        self.assertEqual((self.root / "_site/other.json").read_text(), "keep")

    def test_only_declared_student_objects(self):
        schedule = inventory.read(inventory.ROOT, inventory.SCHEDULE)
        slots = {s["id"] for s in schedule["design"]["slots"]}
        rows = {
            name: "7" * 64
            for name in inventory.REMEMBER | {"traces/" + x + ".json" for x in slots}
        }
        stub = {
            inventory.STUDENTS + "index.json": {
                "complete": True,
                "planned": 144,
                "scheduleSha256": inventory.REGISTRATION,
            },
            inventory.SCHEDULE: schedule,
            "pipeline/study/execution.json": {
                "complete": True,
                "initialWorkspaces": 144,
                "scheduleSha256": inventory.REGISTRATION,
            },
            inventory.STUDENTS + "integrity.json": rows,
        }

        def read(root, name, pin=None):
            return stub[name]

        with patch.object(inventory, "read", side_effect=read):
            inventory.student_files(self.root, final=True)
            for bad in (
                "../.local/archive.json",
                "extra.json",
                "traces/fake.json",
                "objects/" + "f" * 64 + ".parquet",
            ):
                rows[bad] = "7" * 64
                with (
                    self.subTest(bad=bad),
                    self.assertRaisesRegex(ValueError, "evidence"),
                ):
                    inventory.student_files(self.root, final=True)
                del rows[bad]
            del rows["markers.json"]
            with self.assertRaisesRegex(ValueError, "Missing"):
                inventory.student_files(self.root, final=True)
