"""Offline tests. Historical results only. The optional online audit is separate."""

import copy
import itertools
import sqlite3
import unittest

from lab import read
from lab.audit import replay, verify
from lab.outcomes import advantages, binary, disposition, reward, summarize
from lab.sql import compare, extract, grade, query


class EvidenceTests(unittest.TestCase):
    def test_signed_inputs_and_counts(self):
        audit = verify()
        self.assertEqual(audit["sqlite_comparisons_and_seeds"], 16)
        self.assertEqual(audit["original_source_files"], 22)
        self.assertEqual(
            audit["paired_trials"]["deep"], {"valid": 107, "excluded": 6, "stock": 3, "loop": 3}
        )

    def test_three_turn_target_state(self):
        turns = replay("swimming")["turns"]
        self.assertEqual(turns[0]["expected"]["rows"], [[6]])
        self.assertEqual(turns[1]["expected"]["rows"], [[2]])
        self.assertEqual(
            turns[2]["expected"]["rows"], [["Przemysław Stańczyk"], ["Sébastien Rouault"]]
        )
        self.assertFalse(any(t["predictions"] for t in turns))

    def test_duplicate_after_join(self):
        turns = replay("pets")["turns"]
        self.assertTrue(turns[0]["predictions"][0]["result"]["value"])
        self.assertFalse(turns[0]["predictions"][0]["result"]["strict"])
        count = turns[1]["predictions"][0]["result"]
        self.assertEqual(count["rows"], [[34]])
        self.assertEqual(turns[1]["expected"]["rows"], [[33]])
        self.assertEqual(len(turns[2]["expected"]["rows"]), 33)
        duplicates = query(
            "pets", "SELECT StuID, count(*) FROM Has_Pet GROUP BY StuID HAVING count(*) > 1"
        )
        self.assertEqual(duplicates["rows"], [[1002, 2]])
        self.assertTrue(turns[2]["predictions"][0]["result"]["value"])

    def test_recorded_repair_variants(self):
        failures = replay("repair")["turns"][0]["predictions"]
        self.assertEqual([x["result"]["value"] for x in failures], [False] * 4 + [True])
        self.assertEqual(failures[0]["generated"], failures[1]["generated"])
        self.assertIn("customers.customer_id", failures[0]["result"]["error"])
        self.assertEqual(failures[2]["result"]["rows"], [["Cara", 200.0]])
        self.assertEqual(failures[4]["result"]["rows"], [["Alice", 100.0]])

    def test_totals_match_released_runner(self):
        panels = read("loop")["panels"]
        for key, counts, ci, p in [
            ("selection", (7, 9, 3, 5), [-12.5, 29.1666666667], 0.7265625),
            ("gate", (4, 8, 2, 2), [-25, 25], 1),
            ("deep", (0, 101, 3, 3), [-4.6739992947, 4.6296296296], 1),
        ]:
            with self.subTest(key=key):
                s = summarize(panels[key]["tasks"])
                self.assertEqual(
                    tuple(s[k] for k in ("both", "neither", "stockOnly", "loopOnly")), counts
                )
                self.assertAlmostEqual(s["mcnemar_p"], p)
                for x, y in zip(s["ci95_pp"], ci, strict=True):
                    self.assertAlmostEqual(x, y)

    def test_strictly_paired_non_responses(self):
        tasks = read("loop")["panels"]["deep"]["tasks"]
        excluded = [t for t in tasks if disposition(t) == "missing"]
        self.assertEqual(len(excluded), 6)
        self.assertEqual(sum(binary(t["stock"]) is None for t in excluded), 5)
        self.assertEqual(sum(binary(t["loop"]) is None for t in excluded), 4)
        self.assertEqual(binary({"reward": 0, "classification": "transport_error"}), None)
        self.assertEqual(binary({"reward": 1, "classification": "turn_cap"}), 1)
        with self.assertRaises(ValueError):
            binary({"reward": 0.5, "classification": "solve"})
        with self.assertRaises(ValueError):
            summarize([tasks[0], tasks[0]])
        task = copy.deepcopy(tasks[0])
        task["loop"]["reward"] = None
        self.assertIsNone(summarize([task])["mcnemar_p"])


class SqlTests(unittest.TestCase):
    def test_one_read_query_only(self):
        for sql in [
            "DROP TABLE swimmer",
            "UPDATE swimmer SET id=2",
            "SELECT 1; SELECT 2",
            "WITH t AS (SELECT 1) DELETE FROM swimmer",
            "PRAGMA user_version",
            "ATTACH 'file:other' AS external",
            "SELECT load_extension('ext')",
            "SELECT readfile('other')",
            "SELECT * FROM pragma_database_list",
            "SELECT randomblob(9999999)",
            "SELECT x'41'",
            "SELECT 1e999",
            "SELECT 1\0",
            "SELECT 1" + (" " * 12000) + "FROM swimmer",
            "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n) SELECT sum(i) FROM n",
            "SELECT * FROM swimmer, record",
        ]:
            with self.subTest(sql=sql[:48]), self.assertRaises((ValueError, sqlite3.Error)):
                query("swimming", sql)
        with self.assertRaises(ValueError):
            query("../other", "SELECT 1")
        self.assertEqual(query("swimming", "SELECT count(*) FROM swimmer")["rows"], [[8]])

    def test_value_strict_duplicates_and_order(self):
        a = {"columns": ["alpha"], "rows": [[1], [1], [2]]}
        b = {"columns": ["beta"], "rows": [[2.0000002], [1.0], [1]]}
        self.assertEqual(compare(a, b, ordered=False), {"value": True, "strict": False})
        self.assertFalse(compare(a, b, ordered=True)["value"])
        self.assertFalse(compare(a, {**b, "rows": [[2], [1]]}, ordered=False)["value"])
        self.assertFalse(compare(a, {**b, "columns": ["a", "b"]}, ordered=False)["value"])
        self.assertEqual(
            grade("revenue", "SELECT 1 AS x", "SELECT 1 AS y", ordered=True)["value"], True
        )

    def test_extraction(self):
        self.assertEqual(extract("QUERY_BRIEF:\nplan\nSQL:\nSELECT 1", brief=True), "SELECT 1")
        self.assertEqual(extract("```sql\nSELECT 1;\n```"), "SELECT 1;")
        for text in (
            "",
            "SELECT 1",
            "SQL:\nSELECT 1",
            "QUERY_BRIEF:\nSQL:\nSELECT 1\nSQL:\nSELECT 2",
        ):
            with self.assertRaises(ValueError):
                extract(text, brief=True)


class RewardTests(unittest.TestCase):
    base = dict(
        solved=False,
        edited=False,
        patch=False,
        verified=False,
        text_ratio=0.1,
        duplicate=0.0,
        prefix_duplicate=0.0,
        operations=28,
        budget=56,
    )

    def test_verifier_always_dominates(self):
        for flags in itertools.product((False, True), repeat=4):
            solved, edited, patch, verified = flags
            for ratio in (0, 0.19, 0.2, 1):
                e = {
                    **self.base,
                    "solved": solved,
                    "edited": edited,
                    "patch": patch,
                    "verified": verified,
                    "prefix_duplicate": ratio,
                    "text_ratio": ratio,
                }
                self.assertTrue(int(solved) - 0.14 <= reward(**e) <= int(solved) + 0.1)

    def test_shaping_uses_prefix_and_solved_only_efficiency(self):
        self.assertAlmostEqual(reward(**{**self.base, "prefix_duplicate": 0.5}), -0.14)
        edited = {**self.base, "edited": True, "patch": True, "verified": True}
        self.assertAlmostEqual(reward(**edited), 0.05)
        self.assertAlmostEqual(reward(**{**edited, "solved": True}), 1.075)
        self.assertAlmostEqual(reward(**{**edited, "solved": True, "operations": 88}), 1.05)
        with self.assertRaises(ValueError):
            reward(**{**edited, "text_ratio": -1})

    def test_advantages(self):
        solved = {**self.base, "solved": True}
        self.assertEqual(advantages([solved, solved]), [0, 0])
        mixed = advantages([self.base, solved])
        self.assertAlmostEqual(mixed[0], -1)
        self.assertAlmostEqual(mixed[1], 1)
        self.assertTrue(
            all(abs(v) <= 0.25 for v in advantages([solved, {**solved, "edited": True}]))
        )
        self.assertTrue(
            all(abs(v) <= 1 for v in advantages([self.base, {**self.base, "edited": True}]))
        )


if __name__ == "__main__":
    unittest.main()
