"""Offline tests for Taxi trace review. No live model or listening server."""

import io
import json
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import review_traces as review


def command(text="dbt build", output="Running with dbt=1.12", code=0):
    return {
        "type": "item.completed",
        "item": {
            "id": "secret-event-id",
            "type": "command_execution",
            "command": text,
            "aggregated_output": output,
            "exit_code": code,
        },
    }


def fixture(root, name="secret-run", attempts=None):
    path = root / name
    path.mkdir()
    manifest = {
        "schema_version": 1,
        "run_id": name,
        "model": "secret-model",
        "arm": "qwen-skill",
        "accepted": False,
        "attempts": [],
    }
    for number, events in enumerate(attempts if attempts is not None else [[command()]], 1):
        file = f"attempt-{number}.events.jsonl"
        (path / file).write_text("".join(json.dumps(evt) + "\n" for evt in events))
        manifest["attempts"].append(
            {
                "attempt": number,
                "events_file": file,
                "accepted": False,
                "findings": [{"reason": "secret-finding"}],
            }
        )
    (path / "run.json").write_text(json.dumps(manifest))
    return path


def response(anchor="A1C0"):
    return json.dumps(
        {
            "anchor": anchor,
            "category": "dbt",
            "recommendation": "Rebuild five tables and check the row counts against the inputs.",
        }
    )


def reviewer(rows, *, model, sql):
    assert isinstance(rows, list) and len(rows) == 1
    return {"0": response()}, {
        "backend": "splash",
        "protocol": review.quail_bridge.LOCK["wire"],
        "quail_revision": review.quail_bridge.LOCK["quail"],
        "requests": 1,
        "server_model": model,
        "query": sql,
    }


class TraceReviewTests(unittest.TestCase):
    def setUp(self):
        work = TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.out = self.root / "review.json"

    def run_review(self, *paths, **kwargs):
        with redirect_stdout(io.StringIO()):
            review.run(paths, self.out, **kwargs)
        return json.loads(self.out.read_text())

    def test_projection_exposes_only_fixed_observations_and_correct_ordinals(self):
        events = [
            {"type": "item.started", "item": command()["item"]},
            {"type": "item.completed", "item": {"type": "reasoning", "text": "secret-reasoning"}},
            {"type": "item.completed", "item": {"type": "agent_message", "text": "secret-answer"}},
            command("cat .codex/skills/secret/SKILL.md", "secret-method"),
            command("dbt build", "Done. PASS=4 WARN=0 ERROR=1 secret", 1),
        ]
        repair = [command("cat verifier-findings-1.json", "Compilation Error: secret")]
        path = fixture(self.root, attempts=[events, repair])
        run_id, rows = review.project(path)
        self.assertEqual(run_id, "secret-run")
        self.assertEqual([row["anchor"] for row in rows], ["A1C0", "A1C1", "A2C0"])
        self.assertNotIn("secret", json.dumps(rows))
        self.assertNotIn("skill", json.dumps(rows))
        self.assertEqual(rows[1]["mentions"], ["dbt build"])
        self.assertEqual(rows[1]["exit"], 1)
        self.assertIn("dbt reports errors", rows[1]["signals"])
        self.assertEqual(rows[2]["signals"], [])
        self.assertEqual(review.parse_note(response("A2C0"), rows)["command"], 0)

    def test_missing_commands_never_invent_an_anchor(self):
        path = fixture(self.root, attempts=[[]])
        _, rows = review.project(path)
        review.validate_rows(rows)
        self.assertIsNone(review.parse_note(response("A1NONE"), rows)["command"])
        with self.assertRaises(ValueError):
            review.parse_note(response("A1C0"), rows)

    def test_project_only_and_failed_verification_do_not_request_inference(self):
        fixture(self.root)
        with patch.object(review.quail_bridge, "review") as engine:
            book = self.run_review(self.root, project_only=True)
            self.assertEqual(book["reviews"]["secret-run"]["status"], "pending")
            with self.assertRaisesRegex(ValueError, "still needs"):
                self.run_review(check=True)
            engine.assert_not_called()

    def test_changed_observation_or_review_rejects_reuse(self):
        path = fixture(self.root)
        with patch.object(review.quail_bridge, "review", side_effect=reviewer):
            book = self.run_review(path)
        entry = book["reviews"]["secret-run"]
        entry["command"] = 1
        with self.assertRaisesRegex(ValueError, "Inconsistent"):
            review.verify(book, {})
        (path / "attempt-1.events.jsonl").write_text(json.dumps(command(code=1)))
        with self.assertRaisesRegex(ValueError, "Projection changed"):
            self.run_review(path, check=True)

    def test_escaped_event_path_is_rejected(self):
        path = fixture(self.root)
        manifest = json.loads((path / "run.json").read_text())
        manifest["attempts"][0]["events_file"] = "../outside.jsonl"
        (path / "run.json").write_text(json.dumps(manifest))
        with self.assertRaisesRegex(ValueError, "invalid attempt"):
            review.project(path)

    def test_resume_only_reviews_unfinished_traces_and_can_append(self):
        first, second = fixture(self.root, "one"), fixture(self.root, "two")
        replies = iter([True, False])

        def interrupt(*args, **kwargs):
            if not next(replies):
                raise ConnectionError
            return reviewer(*args, **kwargs)

        with (
            patch.object(review.quail_bridge, "review", side_effect=interrupt),
            self.assertRaises(ConnectionError),
        ):
            self.run_review(self.root, first)
        saved = json.loads(self.out.read_text())["reviews"]
        self.assertEqual(saved["one"]["status"], "reviewed")
        self.assertEqual(saved["two"]["status"], "pending")
        with patch.object(review.quail_bridge, "review", side_effect=reviewer) as engine:
            self.run_review(first, second)
            self.run_review(self.root)
            self.assertEqual(engine.call_count, 1)
            third = fixture(self.root, "three")
            self.run_review(third)
            self.assertEqual(engine.call_count, 2)
            self.run_review(self.root, check=True)
            self.run_review(check=True)
            self.assertEqual(engine.call_count, 2)

    def test_can_resume_an_individual_pending_run(self):
        first, second = fixture(self.root, "one"), fixture(self.root, "two")
        self.run_review(self.root, project_only=True)
        with patch.object(review.quail_bridge, "review", side_effect=reviewer):
            self.run_review(second)
            with self.assertRaisesRegex(ValueError, "still needs"):
                self.run_review(check=True)
            self.run_review(first)
            self.run_review(check=True)

    def test_rejects_hallucinated_anchor_then_accepts_valid_retry(self):
        path = fixture(self.root)

        def reply(*args, **kwargs):
            answer, audit = reviewer(*args, **kwargs)
            if kwargs["sql"] == review.query():
                answer["0"] = response("A9C0")
            return answer, audit

        with patch.object(review.quail_bridge, "review", side_effect=reply) as engine:
            entry = self.run_review(path)["reviews"]["secret-run"]
            self.assertEqual(engine.call_count, 2)
            self.assertNotIn("secret", json.dumps(engine.call_args.args[0]))
            self.assertEqual(entry["anchor"], "A1C0")
            self.assertEqual(len(entry["audit"]["rejected"]), 1)

    def test_two_invalid_responses_leave_a_retryable_gap_and_continue(self):
        fixture(self.root, "a")
        fixture(self.root, "b")
        replies = iter(["unstructured", response("A99C0"), response()])

        def reply(*args, **kwargs):
            _, audit = reviewer(*args, **kwargs)
            return {"0": next(replies)}, audit

        with (
            patch.object(review.quail_bridge, "review", side_effect=reply),
            self.assertRaises(ValueError),
        ):
            self.run_review(self.root)
        entries = json.loads(self.out.read_text())["reviews"]
        self.assertEqual(entries["a"]["status"], "pending")
        self.assertEqual(entries["b"]["status"], "reviewed")
        self.assertNotIn("unstructured", self.out.read_text())
        with patch.object(review.quail_bridge, "review", side_effect=reviewer) as engine:
            self.run_review(self.root)
            self.assertEqual(engine.call_count, 1)

    def test_native_map_receives_only_one_anonymous_document(self):
        path = fixture(self.root, attempts=[[command("dbt build", "secret-output")]])
        with patch.object(review.quail_bridge, "review", side_effect=reviewer) as engine:
            entry = self.run_review(path)["reviews"]["secret-run"]
        self.assertEqual(engine.call_count, 1)
        prompt = engine.call_args.args[0][0]["document"]
        self.assertIn("dbt build", prompt)
        self.assertIn("A1C0", prompt)
        self.assertNotIn("secret", prompt)
        self.assertNotIn("qwen-skill", prompt)
        self.assertEqual(entry["audit"]["backend"], "splash")


if __name__ == "__main__":
    unittest.main()
