"""Verify the offline page directly against the recorded Mac run and Python reward."""

import copy
import json
import unittest

if __package__:
    from . import build_replay as replay
else:
    import build_replay as replay


class ReplayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.record = replay.read_record(replay.DEFAULT_PATH)
        cls.html = replay.PAGE.read_text(encoding="utf-8")
        cls.data = json.loads(cls.html.split(replay.START)[1].split(replay.END)[0])

    def test_record_and_embed_match(self):
        original = copy.deepcopy(self.record)
        built = replay.build(self.record)
        self.assertEqual(self.record, original)
        self.assertEqual(replay.render(self.html, built), self.html)
        self.assertEqual(self.data["system"], original["system"])
        self.assertEqual(self.data["recorded"], [0, 0])
        self.assertEqual(self.data["diagnostic"], [3, 2])
        self.assertEqual(self.data["edited"], 7)
        self.assertEqual(len(self.data["tasks"]), 4)

    def test_both_views_use_the_same_scorer(self):
        recorded = {(r["name"], r["passes"]): r for r in self.record["runs"]}
        for task, shown in zip(replay.TASKS, self.data["tasks"]):
            self.assertEqual(shown["name"], task.name)
            self.assertEqual(shown["question"], task.question)
            self.assertEqual(shown["fields"], list(task.fields))
            self.assertEqual(shown["cases"], list(map(list, task.tests)))
            self.assertEqual([row["depth"] for row in shown["pair"]], [1, 4])
            for row in shown["pair"]:
                source = recorded[task.name, row["depth"]]
                self.assertEqual(row["reply"], source["reply"])
                self.assertEqual(row["recorded"]["actual"], [])
                for view, key in (("recorded", "reply"), ("diagnostic", "unwrapped")):
                    check = task.score(row[key])
                    self.assertEqual(check["reward"], row[view]["reward"])
                    self.assertEqual(check.get("error"), row[view]["error"])
                    self.assertEqual([case["actual"] for case in check["tests"]], row[view]["actual"])
        self.assertIn("invalid syntax", self.data["tasks"][1]["pair"][1]["diagnostic"]["error"])
        self.assertIn("IfExp", self.data["tasks"][3]["pair"][1]["diagnostic"]["error"])

    def test_only_one_complete_outer_pair_changes(self):
        self.assertEqual(replay.remove_backticks("`a < b`"), "a < b")
        for original in ("", "a < b", "`a", "a`", "``", "Given `a` and `b`", "```a < b```"):
            self.assertEqual(replay.remove_backticks(original), original)

    def test_embedded_text_cannot_close_the_script(self):
        example = {"reply": "</script><p>example</p>"}
        rendered = replay.render(replay.START + replay.END, example)
        self.assertEqual(rendered.count(replay.END), 1)
        self.assertEqual(json.loads(rendered[len(replay.START):-len(replay.END)]), example)

    def test_rejects_an_edited_score(self):
        changed = copy.deepcopy(self.record)
        changed["runs"][0]["score"]["reward"] = 1
        with self.assertRaisesRegex(ValueError, "stored checks disagree"):
            replay.build(changed)


if __name__ == "__main__":
    unittest.main()
