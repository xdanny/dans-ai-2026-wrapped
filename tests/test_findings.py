"""Check the numbers and the two classroom examples against every public receipt."""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[1]
RESULTS = ROOT / "pipeline/study/results"
ARMS = ("standard", "general", "trace")


def read(path):
    return json.loads((RESULTS / path).read_text(encoding="utf-8"))


class RecordedFindings(unittest.TestCase):
    def setUp(self):
        self.assertTrue(read("index.json")["complete"])
        self.receipts = read("runs.json")["runs"]
        self.assertEqual(len(self.receipts), 144)

    def test_published_results_and_repetition_order(self):
        cells = {}
        for r in self.receipts:
            slot = r["slot"]
            key = slot["dataset"], slot["rep"], slot["condition"]
            self.assertNotIn(key, cells)
            cells[key] = r["attempts"]
        for i, group in enumerate(ARMS):
            a = [value for (_, _, c), value in cells.items() if c == group]
            self.assertEqual(len(a), 48)
            for attr, first, final in (
                ("accepted", (34, 41, 42), (45, 45, 47)),
                ("independent", (29, 33, 36), (40, 36, 40)),
            ):
                self.assertEqual(sum(r[0][attr] for r in a), first[i])
                self.assertEqual(sum(r[-1][attr] for r in a), final[i])
            self.assertEqual(sum(len(r) == 2 for r in a), (14, 7, 6)[i])
            for rep, scores in [(1, (16, 19, 22)), (2, (18, 22, 20))]:
                accepted = sum(
                    v[0]["accepted"] for (_, n, c), v in cells.items() if n == rep and c == group
                )
                self.assertEqual(accepted, scores[i])
        for group, expected in (("general", (6, 5, 37)), ("standard", (13, 5, 30))):
            differences = Counter(
                int(value[0]["accepted"]) - int(cells[d, rep, group][0]["accepted"])
                for (d, rep, c), value in cells.items() if c == "trace"
            )
            self.assertEqual(tuple(differences[k] for k in (1, -1, 0)), expected)

    def test_why_first_attempts_failed_the_clean_rebuild(self):
        failures = Counter()
        for row in self.receipts:
            receipt = row["attempts"][0]
            if receipt["accepted"] == receipt["independent"]:
                continue
            self.assertTrue(receipt["accepted"])
            self.assertEqual(len(row["attempts"]), 1)
            record = read("traces/" + row["run_id"] + ".json")["attempts"][0]
            self.assertTrue(record["submitted"]["pass"])
            if record["build"] and record["build"]["pass"]:
                self.assertFalse(record["rebuilt"]["pass"])
                failures["schema"] += 1
            else:
                failures["build"] += 1
        self.assertEqual(failures, {"build": 16, "schema": 3})
        for name, line, needle in (
            ("1-yellow-2025-08-standard", 64, "taxi_zones"),
            ("1-green-2025-08-general", 92, "taxi_raw"),
        ):
            attempt = read("traces/" + name + ".json")["attempts"][0]
            event = next(evt for evt in attempt["events"] if evt["line"] == line)
            self.assertIn(needle, event["command"])
            self.assertTrue(attempt["submitted"]["pass"])
            self.assertFalse(attempt["build"])
        july = read("traces/1-green-2025-07-trace.json")["attempts"][0]
        self.assertIn("serving.trip_facts", " ".join(july["auditProblems"]))

    def test_all_technique_searches(self):
        groups = read("markers.json")["groups"]
        for name, counts in [("parse", (1, 0, 48)), ("ids", (0, 0, 46)), ("receipt", (38, 40, 48))]:
            self.assertEqual(tuple(len(groups[c][name]) for c in ARMS), counts)


if __name__ == "__main__":
    unittest.main()
