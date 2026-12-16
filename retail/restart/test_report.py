"""Small fixtures for reporting only. No model or study records are required."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from retail import grade, plan
from retail.restart import inputs, meter, report, trial


def rows_for(task, outcomes):
    # The fixture specifies grades by sample then repetition, independently
    # of the interleaved launch order.
    result = []
    for slot in trial.schedule():
        if slot["task"] != task:
            continue
        i = 2 * trial.TASKS[task].index(slot["panel"]) + slot["rep"] - 1
        passed = outcomes[slot["arm"]][i] == "1"
        v = {"intact": True, "submitted": {"pass": True}, "exports": {"pass": True}}
        if task == "single":
            v["portability"] = {"pass": i == 0} if passed else None
        else:
            v["stages"] = {
                step: {"pass": passed or step == "initial"} for step in inputs.STEPS
            }
        result.append(
            dict(
                **slot,
                planSha256=report.PIN,
                verdict=v,
                elapsed=[10, 20, 900, 60][i],
                commands=i + 1,
                exit=124 if i == 2 else 0,
                **{"pass": passed},
            )
        )
    return result


class SummaryTest(unittest.TestCase):
    def setUp(self):
        self.outcomes = {
            "alone": "1111",
            "base": "1100",
            "augmented": "1010",
            "sol": "0000",
        }

    def test_primary_pairs(self):
        for task in trial.TASKS:
            rows = rows_for(task, self.outcomes)
            out = report.scores(task, rows)
            self.assertEqual(
                out["augmentedVersus"]["base"],
                {"n": 4, "wins": 1, "losses": 1, "both": 1, "neither": 1, "deltaPp": 0},
            )
            self.assertEqual(out["augmentedVersus"]["alone"]["losses"], 2)
            self.assertEqual(out["augmentedVersus"]["sol"]["wins"], 2)
            for cond, twice, flips in [
                ("alone", 2, 0),
                ("base", 1, 0),
                ("augmented", 0, 2),
                ("sol", 0, 0),
            ]:
                g = out["groups"][cond]
                self.assertEqual((g["twice"], g["flips"]), (twice, flips))
                self.assertEqual(g["n"], 4)
                self.assertEqual(g["commands"], 10)
                self.assertEqual(g["timeouts"], 1)
                self.assertEqual(g["medianSeconds"], 40)
            self.assertEqual(out["groups"]["augmented"]["byRep"], [2, 0])
            self.assertEqual(out["groups"]["augmented"]["normalPasses"], 1)
            self.assertEqual(out["groups"]["augmented"]["passed"], 2)
            if task == "single":
                self.assertEqual(out["groups"]["base"]["portable"], 1)
            else:
                self.assertEqual(out["groups"]["sol"]["submitted"], 4)
                self.assertEqual(out["groups"]["sol"]["stages"]["initial"], 4)
                self.assertEqual(out["groups"]["sol"]["stages"]["repeat"], 0)

    def test_no_mixing(self):
        rows = rows_for("single", self.outcomes)
        for bad in [
            rows[:-1],
            rows[1:] + rows[:1],
            rows[:-1] + rows[:1],
            rows[:-1] + [dict(rows[-1], planSha256="0" * 64)],
            rows_for("incremental", self.outcomes),
        ]:
            with self.assertRaises(ValueError):
                report.scores("single", bad)

    def test_metadata(self):
        design, pin = trial.checked()
        self.assertEqual(pin, report.PIN)
        self.assertEqual(
            report.settings(design)["tokens"], {"base": 344, "augmented": 593}
        )
        ids = set()
        for task in trial.TASKS:
            info = report.study(design, task)
            self.assertEqual(len(info["order"]), 16)
            self.assertFalse(ids.intersection(info["order"]))
            ids.update(info["order"])
            self.assertEqual(info["budgetSeconds"], 900)
            for arm in trial.ARMS:
                prefix = design["prefix"] if arm in trial.SKILLS else ""
                self.assertEqual(
                    plan.sha((prefix + info["request"]).encode()), info["prompts"][arm]
                )
            self.assertEqual(len(info["questions"]), 3)
            for sample in info["panels"].values():
                self.assertEqual(
                    (sample["start"], sample["end"]), ("2011-12-01", "2011-12-09")
                )
                if task == "incremental":
                    self.assertEqual(
                        sample["steps"]["repeat"], sample["steps"]["update"]
                    )
                    self.assertEqual(
                        sample["steps"]["initial"]["delivered"], sample["rows"]
                    )
                else:
                    t = sample["tables"]
                    self.assertEqual(t["ledger"] + t["exceptions"], sample["rows"])

    def test_changed_grade(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            record = {"slot": trial.schedule()[0]}
            path = root / "run.json"
            path.write_text(
                json.dumps({**record, "verdict": {"pass": False, "error": "link"}})
            )
            (root / "grades.json").write_text(
                json.dumps({"run.json": grade.digest(path)})
            )
            self.assertIs(report.load_grade(root, record, False)["pass"], False)
            path.write_text(path.read_text().replace("false", "true"))
            with self.assertRaisesRegex(ValueError, "Archived grade changed"):
                report.load_grade(root, record, False)


class MeterTest(unittest.TestCase):
    def test_receive_late_cancellation_across_midnight(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "server.log"
            path.write_text(
                "start Start 1/32 sample-a\n"
                "23:59:58 Started · request 10 · input 1,111 · effort xhigh · thinking on\n"
                "done Recorded 1/32 sample-a 900\n"
                "start Start 2/32 sample-b\n"
                "00:00:02 Cancelled · request 10 · input 1,111 · cached 64 · output 10\n"
            )
            logs = meter.requests([path])
            self.assertEqual(logs["sample-a"][0]["seconds"], 4)
            self.assertIs(logs["sample-a"][0]["cancelled"], True)
            self.assertEqual(logs["sample-b"], [])
            path.write_text(path.read_text().replace("effort xhigh", "effort high"))
            with self.assertRaisesRegex(ValueError, "xhigh"):
                meter.requests([path])

    def test_hosted_cutoff_is_missing_usage(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "activation.json").write_text("null")
            (root / "events.jsonl").write_bytes(b"")
            r = {
                "slot": {"arm": "sol", "id": "a"},
                "eventsSha256": plan.sha(b""),
                "exit": 124,
                "inputTokens": None,
                "outputTokens": None,
            }
            with (
                patch.object(trial, "complete", return_value=[(root, r)]),
                patch.object(meter, "requests", return_value={"a": []}),
            ):
                self.assertEqual(
                    meter.checked(root, [])["a"], {"usage": None, "localRequests": None}
                )
                r["exit"] = 0
                with self.assertRaisesRegex(ValueError, "missing usage"):
                    meter.checked(root, [])


if __name__ == "__main__":
    unittest.main()
