"""Offline release and tampering checks. No access to private teacher logs required."""

import copy
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

if __package__:
    from . import teacher_evidence as evidence
else:
    import teacher_evidence as evidence


class TeacherEvidenceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mapping, _ = evidence.metadata()
        cls.files = {
            name: evidence.read(evidence.BUNDLE, name)
            for name in evidence.layout(cls.mapping) | {"index.json"}
        }
        cls.streams = {
            name: evidence.parse_stream(data)
            for name, data in cls.files.items()
            if name.endswith(evidence.EVENTS)
        }

    def test_release_verifies_without_private_files(self):
        with patch.object(evidence, "RUNS", None), patch.object(evidence, "NATIVE", None):
            index = evidence.verify()
        self.assertEqual(len(index["runs"]), 10)
        self.assertEqual(len(index["files"]), 26)
        self.assertEqual(index["anchorCount"], 27)
        self.assertEqual(sum(r["commandCount"] for r in index["runs"]), 60)
        self.assertEqual(sum(r["passed"] for r in index["runs"]), 10)
        self.assertEqual(sum(len(p["evidenceFiles"]) for p in self.mapping["procedures"]), 48)
        exits = [
            item["exit_code"] for commands in self.streams.values() for item in commands.values()
        ]
        self.assertEqual(sum(code != 0 for code in exits), 11)
        for run in index["runs"]:
            review = run["review"]
            commands = self.streams[run["eventsFile"]]
            self.assertEqual(list(commands)[review["command"]], review["line"])
            self.assertEqual(commands[review["line"]]["id"], review["itemId"])

    def test_noncommand_lines_and_console_noise_disappear(self):
        marker = "sensitive-content"
        raw = [
            {"type": "item.completed", "item": {"type": "reasoning", "text": marker}},
            {"type": "item.started", "item": {"type": "command_execution", "command": marker}},
            {
                "type": "item.completed",
                "item": {
                    "type": "command_execution",
                    "command": "dbt build",
                    "id": "item_4",
                    "exit_code": 0,
                    "private": marker,
                    "aggregated_output": f"{marker}\n\x1b[0m10:20:30  Running with dbt=1.12.3\n"
                    f"trip_facts 995 {marker}\ntrip_facts 995\n",
                },
            },
            {"type": "item.completed", "item": {"type": "agent_message", "text": marker}},
        ]
        clean = evidence.sanitize_stream(b"\n".join(json.dumps(row).encode() for row in raw))
        self.assertNotIn(marker.encode(), clean)
        self.assertEqual(clean.splitlines()[0:2], [b"{}", b"{}"])
        self.assertEqual(clean.splitlines()[-1], b"{}")
        self.assertEqual(
            evidence.parse_stream(clean)[3]["aggregated_output"],
            "Running with dbt=1.12.3\ntrip_facts 995",
        )

    def test_reject_private_commands(self):
        for text in (
            "cat /private/tmp/sandbox/result",
            "echo user@work.invalid",
            "echo worker.internal",
            "echo API_KEY=example",
            "echo 127.0.0.1",
            "cat ~/demo",
            "cat C:\\Users\\someone",
            "echo <think>",
        ):
            with self.subTest(text=text), self.assertRaises(ValueError):
                evidence.safe(text)

    def test_reject_paths_and_cross_run_references(self):
        proc = self.mapping["procedures"][0]
        rid = proc["sourceRuns"][0]
        foreign = next(i for i in self.mapping["sourceRunIds"] if i not in proc["sourceRuns"])
        for path in (
            "../" + evidence.EVENTS,
            "/etc/hosts",
            rid + "/../" + evidence.REPORT,
            rid + "//" + evidence.REPORT,
            rid + "/%2e%2e/file",
            rid + "/run.json",
            rid + "\\" + evidence.EVENTS,
            foreign + "/" + evidence.REPORT,
        ):
            mapping = copy.deepcopy(self.mapping)
            mapping["procedures"][0]["evidenceFiles"][0] = path
            with self.subTest(path=path), self.assertRaises(ValueError):
                evidence.layout(mapping)

    def test_reject_symlink_even_with_valid_contents(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "stream").symlink_to(evidence.BUNDLE / next(iter(self.streams)))
            (root / "folder").symlink_to(evidence.BUNDLE, target_is_directory=True)
            for name in ["stream", "folder/index.json"]:
                with self.subTest(name=name), self.assertRaises(ValueError):
                    evidence.read(root, name)

    def test_anchors_require_file_item_line_substring_and_integer_exit(self):
        self.assertEqual(evidence.check_anchors(self.mapping, self.streams), 27)
        for field, value in [
            ("line", 0),
            ("line", 1),
            ("line", -1),
            ("line", True),
            ("line", 100000),
            ("itemId", "item_888"),
            ("evidenceFile", "unknown.jsonl"),
            ("commandContains", "  "),
            ("commandContains", "absent command text"),
            ("exitCode", 7),
            ("exitCode", False),
        ]:
            mapping = copy.deepcopy(self.mapping)
            mapping["procedures"][0]["commandAnchors"][0][field] = value
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                evidence.check_anchors(mapping, self.streams)

    def test_changed_reports_and_missing_documents_fail(self):
        files = self.files.copy()
        del files[next(p for p in files if p.endswith("schema.yml"))]
        with self.assertRaisesRegex(ValueError, "inventory"):
            evidence.verify_files(files)
        report = next(p for p in self.files if p.endswith(evidence.REPORT))
        data = json.loads(self.files[report])
        balance = next(
            f for f in data["findings"] if f["name"] == "every input row is accounted for"
        )
        balance["evidence"]["raw"] += 1
        with self.assertRaisesRegex(ValueError, "Unbalanced"):
            evidence.curate_report(data)

    def test_projection_and_review_text_are_independently_bound(self):
        for field, value in (
            ("line", 0),
            ("projectionSha256", "0" * 64),
            ("recommendation", "Verify the number of rows before publishing."),
        ):
            index = json.loads(self.files["index.json"])
            index["runs"][0]["review"][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                evidence.verify_files({**self.files, "index.json": evidence.encode(index)})

    def test_shifted_event_lines_fail_even_with_rewritten_file_digest(self):
        target = self.mapping["procedures"][0]["commandAnchors"][0]["evidenceFile"]
        files = self.files.copy()
        files[target] = b"{}\n" + files[target]
        index = json.loads(files["index.json"])
        index["files"][target] = evidence.sha(files[target])
        run = next(r for r in index["runs"] if r["eventsFile"] == target)
        run["review"]["line"] += 1
        files["index.json"] = evidence.encode(index)
        with self.assertRaisesRegex(ValueError, "Anchor line"):
            evidence.verify_files(files)

    def test_reject_extra_json_fields(self):
        name = next(iter(self.streams))
        number = next(iter(self.streams[name]))
        lines = self.files[name].splitlines()
        event = json.loads(lines[number - 1])
        event["item"]["assistant"] = "stray field"
        lines[number - 1] = json.dumps(event).encode()
        with self.assertRaisesRegex(ValueError, "command fields"):
            evidence.parse_stream(b"\n".join(lines))


if __name__ == "__main__":
    unittest.main()
