"""Check staging, pairing and the actual per-request verification code offline."""

import itertools
import json
import tempfile
import unittest
from pathlib import Path

from retail import grade, plan
from retail.restart import trial as t
from retail.runtime import harness


class TestDeployment(unittest.TestCase):
    def test_schedule(self):
        slots = t.schedule()
        self.assertEqual(len(slots), 32)
        self.assertEqual({s["sequence"] for s in slots}, set(range(1, 33)))
        for task, panels in t.TASKS.items():
            ordered = [s for s in slots if s["task"] == task]
            self.assertCountEqual(
                [(s["arm"], s["panel"], s["rep"]) for s in ordered],
                itertools.product(t.ARMS, panels, (1, 2)),
            )
            self.assertCountEqual(
                [(s["arm"], s["position"]) for s in ordered],
                itertools.product(t.ARMS, range(1, 5)),
            )
            starts = [s["arm"] for s in ordered]
            self.assertCountEqual(
                [
                    (a, b)
                    for i, (a, b) in enumerate(itertools.pairwise(starts))
                    if i % 4 != 3
                ],
                itertools.permutations(t.ARMS, 2),
            )
            for panel in panels:
                rows = [s["arm"] for s in ordered if s["panel"] == panel]
                self.assertEqual(rows[:4], rows[4:][::-1])

    def test_skill_files(self):
        original, revised = (p.read_bytes() for p in t.SKILLS.values())
        additions = b"".join(
            ("- " + r["rule"] + "\n").encode()
            for r in plan.read(t.HERE / "decisions.json")["changes"]
            if r["decision"] == "qualify"
        )
        self.assertEqual(revised, original + b"\n" + additions)
        self.assertEqual(additions.count(b"\n"), 6)
        self.assertEqual(t.TOKENS, {"base": 344, "augmented": 593})
        self.assertEqual(
            grade.digest(t.SKILLS["base"]),
            "ce4e9617da7ffd8982a27aa99754d53c93c5aaad65908b9bcf4235e2a72d3a22",
        )
        self.assertEqual(
            grade.digest(t.SKILLS["augmented"]),
            "f07087c819dd6e2058800259a3d96174efd50d62c19d6094e2c55173c2808729",
        )

    def test_all_workspaces_and_activation(self):
        original = {}
        for slot in t.schedule():
            arm, task, panel = (slot[k] for k in ("arm", "task", "panel"))
            with tempfile.TemporaryDirectory() as root:
                work = Path(root) / "project"
                receipt, mount = t.stage(work, slot)
                prompt = t.prompt(task, arm)
                self.assertEqual(
                    prompt,
                    (t.PREFIX if arm in t.SKILLS else "")
                    + (work / "brief/request.txt").read_text(),
                )
                self.assertEqual(
                    [
                        p
                        for p in receipt
                        if not p.startswith(".tools/") and p != t.MOUNT
                    ],
                    [
                        "brief/assignment.md",
                        "brief/questions.sql",
                        "brief/request.txt",
                        "brief/tables.json",
                        "input/changes.parquet"
                        if task == "incremental"
                        else "input/lines.parquet",
                        "input/period.csv",
                    ],
                )
                self.assertEqual(
                    {p for p in receipt if p.startswith(".tools/")},
                    {".tools/toolchain.json"}
                    | {
                        ".tools/bin/" + v
                        for v in (
                            "duckdb",
                            "dbt",
                            "python",
                            "python3",
                            "pip",
                            "pip3",
                            "uv",
                            "uvx",
                        )
                    },
                )
                self.assertFalse(any(f.is_symlink() for f in work.rglob("*")))
                self.assertEqual(
                    set(mount), {"dbt-duckdb"} if arm in t.SKILLS else set()
                )
                self.assertEqual(t.MOUNT in receipt, arm in t.SKILLS)
                if arm in t.SKILLS:
                    self.assertEqual(receipt.pop(t.MOUNT), grade.digest(t.SKILLS[arm]))
                self.assertEqual(original.setdefault(panel, receipt), receipt)
                if arm == "sol":
                    continue

                def packet(key, work=work, prompt=prompt):
                    texts = [prompt]
                    if key:
                        texts.append(
                            f"<skill>\n<name>dbt-duckdb</name>\n<path>{work / t.MOUNT}</path>\n{t.SKILLS[key].read_text()}\n</skill>"
                        )
                    return json.dumps(
                        {
                            "model": plan.QWEN,
                            "reasoning": {"effort": "xhigh"},
                            "input": [
                                {
                                    "role": "user",
                                    "content": [{"type": "input_text", "text": text}],
                                }
                                for text in texts
                            ],
                        }
                    ).encode()

                for candidate in (None, "base", "augmented"):
                    raw = packet(candidate)
                    if candidate == (arm if arm in t.SKILLS else None):
                        seen = harness.inspect_request(raw, work, prompt, mount)
                        self.assertEqual(
                            seen["skills"],
                            {"dbt-duckdb": grade.digest(t.SKILLS[arm])}
                            if arm in t.SKILLS
                            else {},
                        )
                        with self.assertRaises(ValueError):
                            harness.inspect_request(
                                raw.replace(b"xhigh", b"high"), work, prompt, mount
                            )
                    else:
                        with self.assertRaises(ValueError):
                            harness.inspect_request(raw, work, prompt, mount)
        self.assertEqual(len(original), 4)

    def test_client(self):
        self.assertEqual(t.LIMIT, 900)
        for arm, m in t.MODELS.items():
            args = harness.command(
                Path("/project"), Path("/client"), m, 8081 if arm != "sol" else None
            )
            for flag in [
                "--ephemeral",
                "--ignore-user-config",
                "model_context_window=500000",
                "model_auto_compact_token_limit=425000",
                "model_reasoning_effort="
                + json.dumps("high" if arm == "sol" else "xhigh"),
            ]:
                self.assertEqual(args.count(flag), 1)
            self.assertEqual(
                args[args.index("--model") + 1],
                "gpt-6.2-sol" if arm == "sol" else "Qwen4-35B-A3B-UD-Q6_K_XL",
            )
            self.assertFalse(t.accepted("single", {"pass": False, "error": "link"}))
            self.assertFalse(
                t.accepted("incremental", {"pass": False, "error": "link"})
            )


if __name__ == "__main__":
    unittest.main()
