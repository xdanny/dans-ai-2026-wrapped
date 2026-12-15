"""Exploratory SQL replay cannot replace the original matched scores."""

import copy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from taxilab.cases import cases
from taxilab.evaluate import CONDITIONS
from taxilab.stress import PROBE, first_difference, main, stress, trials
from test_oracle import reference_sql


def sample(case):
    runs = []
    for condition in CONDITIONS:
        runs.append({"id": f"{case.id}-{condition}", "task": case.id,
                     "model": "fixture", "family": case.family, "condition": condition,
                     "prompt": case.prompt, "passed": condition == "skill",
                     "events": [{"kind": "answer", "text": reference_sql(case)}]})
    return {"runs": runs, "model": "fixture"}


class StressTests(unittest.TestCase):
    def setUp(self):
        self.case = next(c for c in cases() if c.family == "comeback" and c.variant == 1)

    def test_schedule_and_unchanged_strict_score(self):
        original = sample(self.case)
        original["runs"].append({"condition": "teacher"})
        before = copy.deepcopy(original)
        report = stress(original)
        self.assertEqual(original, before)
        self.assertEqual(report["replicates"], list(range(3, 35)))
        self.assertEqual(report["conditions"]["skill"]["fixturesChecked"], 33)
        self.assertEqual(report["conditions"]["base"]["fixturesChecked"], 0)
        self.assertEqual(report["conditions"]["base"]["stressPassed"], 0)
        self.assertEqual(report["pairs"]["base-skill"]["stress"]["wins"], [self.case.id])
        self.assertEqual(report["failures"], [])
        self.assertEqual(len(list(trials(next(cases())))), 32)

    def test_supplement_identifies_the_first_differing_measure_and_the_probe(self):
        data = sample(self.case)
        run = next(r for r in data["runs"] if r["condition"] == "skill")
        # This query skips successors at the same timestamp.
        sql = reference_sql(self.case).replace(
            "(next.minute, next.ride) > (a.minute, a.ride)", "next.minute > a.minute"
        )
        run["events"][0]["text"] = sql
        report = stress(data)
        record, = report["failures"]
        self.assertIn(PROBE, record["mismatches"])
        self.assertEqual(record["probeMismatch"]["fields"], ["matches", "total"])
        self.assertEqual(record["probeMismatch"]["expected"], ["E", 2, 1, -60])
        self.assertEqual(record["probeMismatch"]["actual"], ["E", 2, 0, 0])
        self.assertEqual(record["firstMismatch"]["fixture"], record["mismatches"][0])
        self.assertEqual(report["conditions"]["skill"]["strictPassed"], 1)
        self.assertEqual(report["conditions"]["skill"]["stressPassed"], 0)
        self.assertEqual(report["conditions"]["skill"]["errors"], 0)
        self.assertEqual(report["pairs"]["base-skill"]["strict"]["wins"], [self.case.id])
        self.assertEqual(report["pairs"]["base-skill"]["stress"]["wins"], [])

    def test_execution_failure_is_distinct_from_a_wrong_value(self):
        data = sample(next(cases()))
        run = next(r for r in data["runs"] if r["condition"] == "skill")
        run["events"][0]["text"] = "SELECT unavailable FROM ledger"
        report = stress(data)
        item, = report["failures"]
        self.assertEqual(item["errors"], list(range(3, 35)))
        self.assertIn("no such column", item["firstError"]["message"])
        self.assertNotIn("firstMismatch", item)
        self.assertEqual(report["conditions"]["skill"]["mismatches"], 0)
        self.assertEqual(report["conditions"]["skill"]["errors"], 1)

    def test_rows_are_unordered_and_multiplicity_matters(self):
        a, b = ["D", 1, 0, 0], ["E", 1, 1, 200]
        self.assertIsNone(first_difference(self.case, [a, b], [b, a]))
        missing = first_difference(self.case, [a, b], [b])
        self.assertEqual(missing["expected"], a)
        self.assertIsNone(missing["actual"])
        duplicate = first_difference(self.case, [a, b], [b, a, b])
        self.assertEqual(duplicate["actual"], b)
        self.assertIsNone(duplicate["expected"])

    def test_malformed_or_unmatched_inputs_fail(self):
        data = sample(self.case)
        for key, value in (("passed", "false"), ("prompt", "different"), ("model", "different")):
            edited = copy.deepcopy(data)
            edited["runs"][0][key] = value
            with self.assertRaisesRegex(ValueError, "Invalid comparison"):
                stress(edited)
        data["runs"].append(data["runs"][0])
        with self.assertRaisesRegex(ValueError, "Repeated"):
            stress(data)
        del data["runs"][-2:]
        with self.assertRaisesRegex(ValueError, "incomplete"):
            stress(data)

    def test_cli_will_not_overwrite_source(self):
        with tempfile.TemporaryDirectory() as directory:
            p = Path(directory) / "runs.json"
            p.write_text("{}")
            with patch("sys.argv", ["stress", str(p), str(p)]), patch("sys.stderr"):
                with self.assertRaises(SystemExit):
                    main()
            self.assertEqual(p.read_text(), "{}")
