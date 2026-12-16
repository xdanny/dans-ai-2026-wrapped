from collections import Counter
import sqlite3
import unittest
from unittest.mock import patch

from taxilab.cases import cases, fixture
from taxilab.evaluate import CONDITIONS, order
from taxilab.grader import clean_sql, execute, grade
from taxilab.local import completion
from taxilab.report import paired, summary
from taxilab.teachers import peak


class Lab(unittest.TestCase):
    def test_teachers_and_holdouts_have_disjoint_prompts_and_seeds(self):
        for key in ["seed","prompt","id"]:
            train = {getattr(c,key) for c in cases(True)}
            test = {getattr(c,key) for c in cases()}
            self.assertEqual(len(train),10)
            self.assertEqual(len(test),40)
            self.assertFalse(train & test)

    def test_condition_order_is_balanced_even_within_families(self):
        for family in {c.family for c in cases()}:
            seq = [conds for c,conds in order() if c.family==family]
            for i in range(4):
                self.assertEqual(Counter(row[i] for row in seq),Counter({k:2 for k in CONDITIONS}))

    def test_unsafe_queries_and_oversized_results_fail(self):
        data = fixture(next(cases()))
        for sql in ["ATTACH DATABASE 'a' AS db","SELECT load_extension('ext')","DELETE FROM zones",
                    "PRAGMA database_list","SELECT * FROM sqlite_schema","SELECT * FROM ledger",
                    "SELECT 1; SELECT 2","SELECT randomblob(10)"]:
            with self.subTest(sql=sql), self.assertRaises((sqlite3.Error,sqlite3.Warning,ValueError)):
                execute(data,sql)

    def test_only_a_whole_markdown_fence_is_unwrapped(self):
        self.assertEqual(clean_sql("```sql\nSELECT 1\n```"),"SELECT 1")
        self.assertTrue(clean_sql("preface\n```sql\nSELECT 1\n```").startswith("preface"))

    def test_mismatch_and_error_are_not_the_same(self):
        case = next(cases())
        invalid = grade(case, "select no_such_column from dispatch")
        self.assertIn("no such column",invalid["error"])
        wrong = grade(case, "select 1")
        self.assertIn("Row mismatch",wrong["error"])
        self.assertFalse(any(c["passed"] for c in wrong["checks"]))

    def test_teacher_intervals_obey_exclusive_ends(self):
        self.assertEqual(peak([{"started":"1","finished":"2"},{"started":"2","finished":"3"}]),1)
        self.assertEqual(peak([{"started":"1","finished":"3"},{"started":"2","finished":"4"}]),2)

    def test_incomplete_pairs_raise_an_error(self):
        with self.assertRaises(ValueError):
            summary({"runs":[{"task":"X","condition":"base"}]})

    def test_net_can_hide_swaps(self):
        pairs = {"A":{"a":{"passed":False},"b":{"passed":True}},
                 "B":{"a":{"passed":True},"b":{"passed":False}}}
        compare = paired(pairs,"a","b")
        self.assertEqual(compare["net"],0)
        self.assertEqual(compare["wins"],["A"])
        self.assertEqual(compare["losses"],["B"])

    def test_requires_the_native_splash_launcher_before_connecting(self):
        complete = {"WRAPPED_SPLASH":"1", "TAXI_PORT":"8317", "TAXI_API_KEY":"test"}
        for altered in ({"WRAPPED_SPLASH":""}, {"TAXI_PORT":"8080"}, {"TAXI_API_KEY":""}):
            with self.subTest(field=next(iter(altered))), patch.dict(
                "os.environ", {**complete, **altered}, clear=True
            ), patch("taxilab.local.HTTPConnection") as conn:
                with self.assertRaisesRegex(RuntimeError, "native/runtime.py agent"):
                    completion("system", "question")
                conn.assert_not_called()

    @patch.dict("os.environ", {"WRAPPED_SPLASH":"1", "TAXI_PORT":"8317", "TAXI_API_KEY":"test"})
    def test_wrong_model_is_fatal(self):
        with patch("taxilab.local.HTTPConnection") as conn:
            reply = conn.return_value.getresponse.return_value
            reply.status = 200
            reply.read.return_value = b'{"model":"fallback"}'
            with self.assertRaisesRegex(ValueError,"fallback"):
                completion("system","question")
            self.assertEqual(conn.call_args.args,("127.0.0.1", 8317))
            conn.return_value.close.assert_called_once()
