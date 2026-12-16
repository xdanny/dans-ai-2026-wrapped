"""Small independent checks on the two grading paths."""

import json
import tempfile
import unittest
from datetime import date
from pathlib import Path

from retail import grade, oracle, probe
from retail.incremental import grader
from retail.incremental import inputs as earlier_inputs
from retail.incremental import oracle as events
from retail.restart import grading, inputs


class GradingTests(unittest.TestCase):
    def test_requirements_unchanged(self):
        for task, calculator in [("single", oracle), ("incremental", events)]:
            brief = inputs.HERE / "brief" / task
            self.assertEqual((brief / "questions.sql").read_text(), calculator.QUERIES)
            self.assertEqual(
                json.loads((brief / "tables.json").read_bytes())["tables"],
                calculator.TABLES,
            )

    def test_isolated_grader(self):
        self.assertIs(grader.inputs, earlier_inputs)
        self.assertIs(grading._incremental.inputs, inputs)
        self.assertIsNot(grading._incremental.expected, grader.expected)
        for panel in inputs.INCREMENTAL:
            initial, update, repeat, correction = grading.expected(panel)
            self.assertEqual(update, repeat)
            for name in events.TABLES:
                self.assertNotEqual(initial[name], update[name])
                self.assertNotEqual(repeat[name], correction[name])

    def test_delivery_isolation(self):
        with tempfile.TemporaryDirectory() as tmp:
            for panel in inputs.SINGLE + inputs.INCREMENTAL:
                single = panel in inputs.SINGLE
                files = ("lines.parquet",) if single else inputs.FILES
                source = (inputs.SOURCE if single else inputs.DATA) / panel
                name = "lines.parquet" if single else "changes.parquet"
                for index, file in enumerate(files):
                    folder = Path(tmp) / panel / str(index)
                    hashes = grading.install_input(panel, index, folder)
                    self.assertEqual(
                        hashes,
                        {
                            "period.csv": grade.digest(source / "period.csv"),
                            name: grade.digest(source / file),
                        },
                    )
                    self.assertEqual(
                        {p.name for p in (folder / "input").iterdir()}, set(hashes)
                    )
                    self.assertTrue(grade.verify_files(folder / "input", hashes))
                    with self.assertRaises(FileExistsError):
                        grading.install_input(panel, index, folder)

    def test_unknown_sample_or_delivery(self):
        with tempfile.TemporaryDirectory() as tmp:
            for panel, stage in [
                ("2011-06-b", 0),
                (inputs.SINGLE[0], 1),
                (inputs.INCREMENTAL[0], -1),
                (inputs.INCREMENTAL[1], 4),
                (inputs.INCREMENTAL[0], True),
            ]:
                with (
                    self.subTest(panel=panel, stage=stage),
                    self.assertRaises(ValueError),
                ):
                    grading.install_input(panel, stage, Path(tmp))
            self.assertEqual(list(Path(tmp).iterdir()), [])

    def test_probe_precedence_ties_and_wide_amounts(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "probe"
            probe.make(source)
            tables = oracle.expected(*oracle.load(source))
        self.assertEqual(len(tables["ledger"]), 11)
        self.assertEqual(
            tables["exceptions"],
            [
                (8, "bad_sign"),
                (9, "bad_sign"),
                (10, "adjustment"),
                (11, "adjustment"),
                (12, "bad_price"),
                (13, "bad_sign"),
                (14, "bad_price"),
            ],
        )
        quiet, markets, top = oracle.answers(tables)
        self.assertEqual(quiet[-1], (date(2012, 1, 8), 6_000_000_949))
        self.assertEqual(
            markets,
            [
                ("Overseas", 6_000_000_000, 600, 5_999_999_400),
                ("UK", 2529, 980, 1549),
            ],
        )
        self.assertEqual([r[1] for r in top if r[0] == "UK"], [1, 1, 2, 3])
