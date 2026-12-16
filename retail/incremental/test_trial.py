import itertools
import tempfile
import unittest
from collections import Counter
from pathlib import Path

import duckdb

from retail import grade, plan
from retail.incremental import grader, inputs, trial
from retail.runtime import trial as runtime


class ProtocolTest(unittest.TestCase):
    def test_integer_roundtrip(self):
        with tempfile.TemporaryDirectory() as tmp, duckdb.connect() as db:
            path = str(Path(tmp) / "sums.parquet")
            for cast, original, exported, accepted in (
                ("", "HUGEINT", "DOUBLE", False),
                ("::BIGINT", "BIGINT", "BIGINT", True),
            ):
                sql = f"SELECT sum(i){cast} AS event_id, 'before_sale' AS reason FROM range(4) t(i)"
                cursor = db.execute(sql)
                self.assertEqual(str(cursor.description[0][1]), original)
                self.assertEqual(
                    grader.compare(cursor, "exceptions", [(6, "before_sale")])["pass"],
                    accepted,
                )
                db.execute(f"COPY ({sql}) TO ? (FORMAT PARQUET)", [path])
                cursor = db.execute("select * from read_parquet(?)", [path])
                self.assertEqual(str(cursor.description[0][1]), exported)
                self.assertEqual(
                    grader.compare(cursor, "exceptions", [(6, "before_sale")])["pass"],
                    accepted,
                )

    def test_positions(self):
        slots = trial.schedule()
        self.assertEqual(len(slots), 16)
        self.assertEqual(len({s["id"] for s in slots}), 16)
        self.assertEqual(
            Counter((s["panel"], s["rep"], s["arm"]) for s in slots),
            Counter(itertools.product(inputs.PANELS, [1, 2], runtime.ARMS)),
        )
        for arm in runtime.ARMS:
            self.assertEqual(
                sorted(s["position"] for s in slots if s["arm"] == arm), [1, 2, 3, 4]
            )
        pairs = [
            (a["arm"], b["arm"])
            for a, b in itertools.pairwise(slots)
            if a["position"] != 4
        ]
        self.assertEqual(
            Counter(pairs), Counter(itertools.permutations(runtime.ARMS, 2))
        )
        for panel in inputs.PANELS:
            group = [s["arm"] for s in slots if s["panel"] == panel]
            self.assertEqual(group[:4], group[:3:-1])

    def test_staged_inputs_and_requests(self):
        for panel in inputs.PANELS:
            previous = None
            for arm in runtime.ARMS:
                with tempfile.TemporaryDirectory() as tmp:
                    work = Path(tmp) / "run"
                    receipt, mounted = trial.stage(work, {"panel": panel, "arm": arm})
                    self.assertTrue(grade.verify_files(work, receipt))
                    self.assertEqual(
                        sorted(p.name for p in (work / "input").iterdir()),
                        ["changes.parquet", "period.csv"],
                    )
                    self.assertEqual(
                        grade.digest(inputs.DATA / panel / "initial.parquet"),
                        receipt["input/changes.parquet"],
                    )
                    self.assertEqual(
                        [k for k in receipt if k.endswith(".parquet")],
                        ["input/changes.parquet"],
                    )
                    self.assertEqual(
                        set(receipt)
                        - {
                            k
                            for k in receipt
                            if k.startswith(".tools/") or k == runtime.MOUNT
                        },
                        {
                            "brief/assignment.md",
                            "brief/tables.json",
                            "brief/questions.sql",
                            "brief/request.txt",
                            "input/changes.parquet",
                            "input/period.csv",
                        },
                    )
                    self.assertEqual(bool(mounted), arm in runtime.SKILLS)
                    request = trial.prompt("base")
                    if mounted:
                        request = runtime.PREFIX + request
                        self.assertEqual(
                            receipt.pop(runtime.MOUNT),
                            grade.digest(runtime.SKILLS[arm]),
                        )
                    self.assertEqual(trial.prompt(arm), request)
                    if previous is not None:
                        self.assertEqual(receipt, previous)
                    previous = receipt
        self.assertNotEqual(trial.prompt("base"), runtime.prompt("base"))

    def test_all_stages_required(self):
        def passing():
            stages = {
                s: {
                    "pass": True,
                    "build": {"pass": True},
                    "database": {"pass": True},
                    "exit": 0,
                }
                for s in inputs.STEPS
            }
            return {
                "intact": True,
                "submitted": {"pass": True},
                "exports": {"pass": True},
                "stages": stages,
            }

        self.assertTrue(grader.accepted(passing()))
        for step in inputs.STEPS:
            v = passing()
            v["stages"][step]["pass"] = False
            self.assertFalse(grader.accepted(v))
        v = passing()
        v["stages"]["repeat"]["database"]["hash"] = "not_the_same"
        self.assertFalse(grader.accepted(v))
        for name in ("submitted", "exports"):
            v = passing()
            v[name]["pass"] = False
            self.assertFalse(grader.accepted(v))
        v = passing()
        v["intact"] = False
        self.assertFalse(grader.accepted(v))

    def test_preserved_client_settings(self):
        design, digest = trial.long_trial.checked()
        self.assertEqual(digest, trial.BASELINE)
        self.assertEqual(design["models"]["sol"], plan.SOL)
        self.assertEqual(design["budgetSeconds"], trial.LIMIT)
        self.assertEqual(trial.LIMIT, 900)
        self.assertEqual(
            design["effort"],
            {"base": "xhigh", "skill": "xhigh", "general": "xhigh", "sol": "high"},
        )
        self.assertEqual(design["context"], 500000)
        self.assertEqual(design["autoCompact"], 425000)
        self.assertEqual(runtime.PREFIX, "Invoke $dbt-duckdb.\n\n")


if __name__ == "__main__":
    unittest.main()
