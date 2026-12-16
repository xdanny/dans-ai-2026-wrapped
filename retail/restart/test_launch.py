"""Exercise Codex staging, receipts, copies and the real offline grader before freeze."""

import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from retail import experiment, grade, plan
from retail.restart import client, grading, journal, preflight, trial


class TestLaunch(unittest.TestCase):
    def test_journal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            slots = [trial.schedule()[0]]
            slot = slots[0]
            folder = root / "runs" / slot["id"]
            folder.mkdir(parents=True)
            journal.append(root, slot, "start", "plan")
            (folder / "events.jsonl").write_text('{"type":"turn.failed"}\n')
            journal.retire(root, slots, "plan")
            journal.append(root, slot, "start", "plan")
            folder.mkdir()
            (folder / "events.jsonl").write_text('{"type":"item.completed"}\n')
            with self.assertRaises(ValueError):
                journal.retire(root, slots, "plan")
            (folder / "submission.json").write_text("{}")
            journal.append(
                root, slot, "sealed", grade.digest(folder / "submission.json")
            )
            self.assertEqual(journal.check(root, slots, "plan"), (1, False))
            journal.append(root, slot, "start", "plan")
            with self.assertRaises(ValueError):
                journal.check(root, slots, "plan")

    def test_scope(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "events.jsonl"
            cmds = [
                "cat brief/request.txt",
                "head ../input.csv",
                "cat retail/restart/preflight.json",
            ]
            path.write_text(
                "".join(
                    json.dumps(
                        {
                            "type": "item.completed",
                            "item": {"type": "command_execution", "command": s},
                        }
                    )
                    + "\n"
                    for s in cmds
                )
            )
            self.assertEqual(journal.scope_flags(path), {"hidden": [3], "review": [2]})

    def test_launch_verify_grade(self):
        # Exercise a real project/receipt for each model, without inference.
        slots = trial.schedule()[:2]
        panel = slots[0]["panel"]
        self.assertEqual([s["arm"] for s in slots], ["augmented", "sol"])
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            (path / "auth.json").write_text("{}")  # disposable fixture only
            ref, _, _ = preflight._reference(
                panel, path, preflight._refs(panel)["clean"]
            )
            for slot in slots:
                folder = path / slot["id"]
                folder.mkdir()
                with (
                    patch.dict(os.environ, {"CODEX_HOME": temp}),
                    patch.object(client, "invoke", side_effect=self.stub(ref)),
                ):
                    trial.launch(folder, slot, "example", {})
                r = trial.verify(folder, slot, "example")
                self.assertEqual(r["slot"], slot)
                verdict = grading.assess(
                    folder / "project",
                    panel,
                    plan.read(folder / "receipt.json"),
                    folder,
                )
                self.assertTrue(trial.accepted(slot["task"], verdict))
                self.assertTrue(verdict["portability"]["pass"])
                (folder / "project/exports/cashbook.parquet").unlink()
                with self.assertRaisesRegex(ValueError, "Project changed"):
                    trial.verify(folder, slot, "example")

    def stub(self, ref):
        def simulate(folder, work, controller, model, prompt, mount, limit, local):
            hosted = model == plan.SOL
            env, initial = client.client_environment(work, controller, hosted)
            self.assertEqual(env["CODEX_HOME"], str(controller / "codex"))
            self.assertEqual(list((controller / "home").iterdir()), [])
            self.assertEqual((controller / "codex/auth.json").is_symlink(), hosted)
            self.assertEqual(limit, 900)
            args = client.command(work, folder, model, None if hosted else 8123)
            digest = plan.sha(prompt.encode())
            start = experiment.timestamp()
            experiment.write(
                folder / "request.json",
                {
                    "command": args,
                    "directory": str(work),
                    "client": str(controller),
                    "promptSha256": digest,
                    "start": start,
                    "initialFiles": initial,
                },
            )
            receipt = None
            if not hosted:

                def raw(extra=()):
                    listing = "\n".join(
                        f"- {s}: (file: r0/{s}/SKILL.md)"
                        for s in (*client.SYSTEM_SKILLS, *mount, *extra)
                    )
                    texts = [
                        f"<skills_instructions>\n{listing}\n</skills_instructions>",
                        prompt,
                    ]
                    for name, file in mount.items():
                        texts.append(
                            f"<skill>\n<name>{name}</name>\n<path>{work / file}</path>\n{(work / file).read_text()}\n</skill>"
                        )
                    return json.dumps(
                        {
                            "model": model,
                            "reasoning": {"effort": "xhigh"},
                            "input": [
                                {
                                    "role": "user",
                                    "content": [{"type": "input_text", "text": s}],
                                }
                                for s in texts
                            ],
                        }
                    ).encode()

                receipt = client.activation(raw(), work, prompt, mount)
                with self.assertRaises(ValueError):
                    client.activation(raw(["unassigned"]), work, prompt, mount)
                receipt.update(httpStatus=200, streams=[{"status": 200}])
            experiment.write(folder / "activation.json", receipt)
            (folder / "events.jsonl").write_text("")
            shutil.copytree(
                ref,
                work,
                dirs_exist_ok=True,
                ignore=shutil.ignore_patterns("input", "brief"),
            )
            return {
                "promptSha256": digest,
                "start": start,
                "finish": experiment.timestamp(),
                "elapsed": 1.0,
                "exit": 0,
                "eventsSha256": grade.digest(folder / "events.jsonl"),
                "activationSha256": grade.digest(folder / "activation.json"),
            }

        return simulate
