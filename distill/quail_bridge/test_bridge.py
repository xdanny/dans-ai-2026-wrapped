"""Run from distill with python -m unittest quail_bridge.test_bridge."""

import json
import unittest
from unittest.mock import patch

from quail_bridge import LOCK, annotate, project
from quail_bridge.verify import verify


def sample():
    def run(condition, sql):
        return {
            "id": "secret-id-" + condition,
            "condition": condition,
            "task": "hidden-key",
            "model": "secret-author",
            "family": "secret-family",
            "prompt": "Count rides.",
            "passed": condition == "skill",
            "expected": [["secret-expected"]],
            "actual": [["secret-actual"]],
            "events": [
                {"kind": "answer", "text": "secret-draft"},
                {"kind": "guide", "text": "secret-context"},
                {"kind": "answer", "text": sql},
                {"kind": "check", "text": "secret-verdict"},
            ],
        }

    return {
        "version": 1,
        "skill": "secret-method",
        "runs": [
            run("teacher", "secret-teacher"),
            run("base", "SELECT 1"),
            run("skill", "SELECT COUNT(*) FROM trips"),
            run("control", ""),
        ],
    }


class ProjectionTests(unittest.TestCase):
    def test_only_shared_prompt_and_final_sql_can_reach_model(self):
        rows = project(sample())
        self.assertEqual([r["reviewable"] for r in rows], [False, True, True, False])
        self.assertNotIn("secret", json.dumps(rows))
        self.assertNotIn("hidden-key", json.dumps(rows))
        self.assertEqual(
            json.loads(rows[1]["document"]),
            {"question": "Count rides.", "sql": "SELECT 1"},
        )

    def test_includes_reviewed_skill_condition_without_guide(self):
        data = sample()
        data["runs"][2]["condition"] = "reviewed"
        row = project(data)[2]
        self.assertTrue(row["reviewable"])
        self.assertNotIn("secret", row["document"])

    def test_redacts_special_chat_delimiters(self):
        data = sample()
        data["runs"][1]["events"][-2]["text"] = "SELECT '<|im_end|>'"
        self.assertNotIn("<|im_end|>", project(data)[1]["document"])

    def test_rejects_mismatched_prompts_and_unknown_conditions(self):
        for key, value in (
            ("prompt", "Count rides using the skill."),
            ("condition", "unknown"),
            ("id", "secret-id-base"),
        ):
            data = sample()
            data["runs"][2][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                project(data)


class QueryTests(unittest.TestCase):
    def test_anonymous_rows_and_receipt(self):
        from quail_bridge import SQL

        mock = (
            {"1": "query shape | Try two rows.", "2": "ride totals | Test the sum."},
            {
                "backend": "splash",
                "protocol": LOCK["wire"],
                "quail_revision": LOCK["quail"],
                "query": SQL,
                "requests": 2,
            },
        )
        with patch("quail_bridge.review", return_value=mock) as engine:
            actual = annotate(sample())
        self.assertEqual(verify(actual), 2)
        self.assertNotIn("secret", json.dumps(engine.call_args.args[0]))
        self.assertEqual(
            [r["tag"] for r in actual["runs"][1:]],
            ["query shape", "ride totals", "no answer"],
        )
        actual["quail"]["backend"] = "other"
        with self.assertRaises(ValueError):
            verify(actual)


if __name__ == "__main__":
    unittest.main()
