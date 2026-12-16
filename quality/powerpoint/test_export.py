"""Regression tests using only the local presentation and in-memory package changes."""

from __future__ import annotations

import hashlib
import io
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

import export
import validate
from pptx import Presentation
from pptx.util import Inches


class ExportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        export.WORK.mkdir(exist_ok=True, parents=True)
        cls.temp = tempfile.TemporaryDirectory(dir=export.WORK)
        cls.addClassCleanup(cls.temp.cleanup)
        cls.work = Path(cls.temp.name)
        cls.deck = export.capture(cls.work, draft=True)
        cls.data = export.build(cls.deck, cls.work)

    def verify_change(self, edit, message):
        package = Presentation(io.BytesIO(self.data))
        edit(package)
        data = io.BytesIO()
        package.save(data)
        with self.assertRaisesRegex(ValueError, message):
            validate.check_package(data.getvalue(), self.deck, self.work)

    def test_package_round_trip_and_deterministic_assembly(self):
        validate.check_package(self.data, self.deck, self.work)
        second = export.build(self.deck, self.work)
        self.assertEqual(hashlib.sha256(self.data).digest(), hashlib.sha256(second).digest())

    def test_changed_author(self):
        self.verify_change(lambda p: setattr(p.core_properties, "author", "Someone else"), "Author")

    def test_missing_source(self):
        def remove_sources(p):
            page = p.slides[3]
            page.notes_slide.notes_text_frame.text = self.deck["slides"][3]["notes"]

        self.verify_change(remove_sources, "Notes or sources")

    def test_wrong_claim(self):
        self.verify_change(
            lambda p: setattr(p.slides[1].shapes[3], "text", "Changed"), "Changed text"
        )

    def test_stale_source_hash(self):
        self.verify_change(
            lambda p: setattr(p.core_properties, "identifier", "stale"), "Stale HTML"
        )

    def test_out_of_bounds(self):
        self.verify_change(
            lambda p: setattr(p.slides[0].shapes.title, "left", Inches(13)), "Off-slide"
        )

    def test_overlapping_shapes(self):
        def overlap(p):
            slide = p.slides[0]
            slide.shapes[1].top = slide.shapes.title.top

        self.verify_change(overlap, "Overlapping shapes")

    def test_external_relationship(self):
        data = io.BytesIO()
        with ZipFile(io.BytesIO(self.data)) as old, ZipFile(data, "w") as new:
            for name in old.namelist():
                value = old.read(name)
                if name == "ppt/slides/_rels/slide1.xml.rels":
                    value = value.replace(
                        b"<Relationship ", b'<Relationship TargetMode="External" ', 1
                    )
                new.writestr(name, value)
        with self.assertRaisesRegex(ValueError, "External relationship"):
            validate.inspect_zip(data.getvalue())

    def test_invalid_demo_paths(self):
        for path in ("../../elsewhere", "file:///example", "https://example.invalid", "../%2e%2e/"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                export.local(path, must_exist=False)


if __name__ == "__main__":
    unittest.main()
