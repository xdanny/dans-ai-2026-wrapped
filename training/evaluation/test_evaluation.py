"""CPU-only fixtures. Never send prompts, run tools or start a model."""

import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

if __package__:
    from . import evaluate as ev
else:
    import evaluate as ev


def reply(text, finish="stop"):
    return {
        "text": text,
        "finish": finish,
        "ms": 0,
        "prompt_tokens": None,
        "completion_tokens": None,
    }


def brief(sql):
    return "QUERY_BRIEF:\nSynthetic example\nSQL:\n" + sql


class Fixture(unittest.TestCase):
    def setUp(self):
        guard = patch.object(
            ev.LocalModel, "_request", side_effect=AssertionError("No HTTP in tests")
        )
        guard.start()
        self.addCleanup(guard.stop)
        self.conn = sqlite3.connect(":memory:")
        self.addCleanup(self.conn.close)
        self.conn.executescript("CREATE TABLE t(x INTEGER); INSERT INTO t VALUES (1), (2), (2);")
        ev.data.restrict(self.conn)

    def test_only_prior_sql_enters_the_history(self):
        d = ev.data.Dialog(
            "fixture",
            "t",
            "system",
            ("first", "next", "last"),
            ("SELECT 111", "SELECT 222", "SELECT 333"),
        )
        keys = {
            d.turn_id(i): (ev.data.query(self.conn, sql), None, False)
            for i, sql in enumerate(d.keys)
        }
        for mode in ev.MODES:
            prompts = []
            replies = iter([brief("SELECT 999"), "no usable answer", brief("SELECT 333")])

            def generate(messages, prompts=prompts, replies=replies):
                prompts.append(messages)
                return reply(next(replies))

            rows = list(ev.dialogue(d, mode, "brief", generate, self.conn, keys))
            expected = ["system", "first"]
            for i, prompt in enumerate(prompts):
                self.assertEqual([m["content"] for m in prompt], expected)
                self.assertEqual(prompt[-1]["role"], "user")
                self.assertTrue(all(set(m) == {"role", "content"} for m in prompt))
                if i < 2:
                    prior = d.keys[i] if mode == "reference" else ["SELECT 999", ""][i]
                    expected += [prior, d.questions[i + 1]]
            self.assertEqual([r["value"] for r in rows], [False, False, True])
            self.assertEqual(rows[1]["parse_error"], "invalid_format")
            self.assertEqual(rows[2]["missing_prior_sql"], int(mode == "own"))

    def test_compare_values_aliases_duplicates_order_and_empty(self):
        def check(sql, reference, ordered=False):
            key = ev.data.query(self.conn, reference), None, ordered
            return ev.grade(reply(sql), False, self.conn, key)

        alias = check("SELECT x AS y FROM t", "SELECT x FROM t")
        self.assertTrue(alias["value"])
        self.assertFalse(alias["strict"])
        self.assertFalse(check("SELECT DISTINCT x FROM t", "SELECT x FROM t")["value"])
        self.assertTrue(check("SELECT x FROM t ORDER BY x DESC", "SELECT x FROM t")["value"])
        self.assertFalse(
            check("SELECT x FROM t ORDER BY x DESC", "SELECT x FROM t ORDER BY x", True)["value"]
        )
        self.assertTrue(check("SELECT x FROM t WHERE 0", "SELECT x FROM t WHERE 0")["strict"])
        self.assertFalse(check("SELECT x, x FROM t WHERE 0", "SELECT x FROM t WHERE 0")["value"])
        self.assertTrue(ev.data.ordered("SELECT x FROM t LIMIT 2"))
        self.assertFalse(ev.data.ordered("SELECT 'limit' FROM (SELECT x FROM t ORDER BY x)"))

    def test_errors_are_distinct_and_never_receive_string_credit(self):
        key = ev.data.query(self.conn, "SELECT 1"), None, False
        self.assertEqual(
            ev.grade(reply("SELECT 1", "length"), False, self.conn, key)["generation_error"],
            "truncated",
        )
        self.assertEqual(
            ev.grade(reply("SELECT 1"), True, self.conn, key)["parse_error"], "invalid_format"
        )
        self.assertEqual(
            ev.grade(reply("SELECT 1; SELECT 2"), False, self.conn, key)["parse_error"],
            "multiple_statements",
        )
        self.assertEqual(
            ev.grade(reply("SELECT bogus FROM t"), False, self.conn, key)["execution_error"],
            "unknown_column",
        )
        invalid = ev.grade(reply("SELECT )"), False, self.conn, (None, "sqlite_syntax", False))
        self.assertEqual(invalid["execution_error"], invalid["reference_error"])
        self.assertIsNone(invalid["value"])
        self.assertIsNone(invalid["strict"])

    def test_read_only_and_bounded(self):
        for blocked in ("DELETE FROM t", "PRAGMA query_only=OFF", "ATTACH 'file' AS other"):
            with self.assertRaises(ValueError):
                ev.data.query(self.conn, blocked)
        for sql in ("WITH a AS (SELECT 1) DELETE FROM t", "SELECT randomblob(8)"):
            self.assertEqual(ev.data.execute(self.conn, sql), (None, "denied"))
        prefix = "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n) "
        self.assertEqual(
            ev.data.execute(self.conn, prefix + "SELECT i FROM n"), (None, "result_limit")
        )
        self.assertEqual(
            ev.data.execute(self.conn, prefix + "SELECT sum(i) FROM n"), (None, "operation_limit")
        )
        self.assertEqual(ev.data.query(self.conn, "SELECT count(*) FROM t")["rows"], [(3,)])

    def test_wrong_archive_and_mispaired_turns_stop(self):
        with self.assertRaisesRegex(ValueError, "ZIP SHA-256"), ev.data.databases(Path(__file__)):
            self.fail("An unverified database was opened")
        with self.assertRaisesRegex(ValueError, "Paired"):
            ev.paired([{"turn_id": "a"}], [{"turn_id": "b"}])

    def test_local_response_envelope_with_a_stub_transport(self):
        client = ev.Endpoint(18135, "brief-9b")
        sample = {"role": "assistant", "content": brief("SELECT 1")}
        wire = {
            "model": "brief-9b",
            "choices": [{"message": sample, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 15, "completion_tokens": 10},
        }
        with patch.object(client, "_request", return_value=wire) as stub:
            prompt = [{"role": "user", "content": "fixture"}]
            self.assertEqual(client.generate(prompt)["completion_tokens"], 10)
            stub.assert_called_once_with(
                "chat/completions", {"model": "brief-9b", "messages": prompt, **ev.SETTINGS}
            )
            sample["tool_calls"] = [{"name": "unavailable"}]
            with self.assertRaisesRegex(ValueError, "text only"):
                client.generate(prompt)
            wire["model"] = "different"
            with self.assertRaisesRegex(ValueError, "Unexpected response model"):
                client.generate(prompt)

    @unittest.skipUnless(
        os.getenv("WORK") and os.getenv("ARCHIVE"), "Set WORK and ARCHIVE for the full CPU run"
    )
    def test_all_1360_slots_without_a_model(self):
        class Script:
            model = "constant-sql-fixture"
            calls = 0
            marker = "SELECT 987654321 AS fixture"

            def generate(self, prompt):
                self.calls += 1
                assert prompt[-1]["role"] == "user"
                if self.calls > 680:
                    assert all(m["content"] == self.marker for m in prompt[2::2])
                return reply(brief(self.marker))

        work, archive = Path(os.environ["WORK"]), Path(os.environ["ARCHIVE"])
        dialogs = ev.data.load_dialogs(work, "brief")
        for edition in ("direct", "fixed"):
            rebuilt = ev.data.load_dialogs(work, edition)
            self.assertEqual([(d.uid, d.keys) for d in dialogs], [(d.uid, d.keys) for d in rebuilt])
        client = Script()
        with ev.data.databases(archive) as dbs, tempfile.TemporaryDirectory() as tmp:
            keys = ev.data.answer_keys(dialogs, dbs)
            self.assertEqual(sum(bool(v[2]) for v in keys.values()), 114)
            out = Path(tmp) / "fixture"
            report = ev.write_run(out, dialogs, dbs, keys, "brief", "brief", client, fixture=True)
            self.assertEqual(client.calls, 1360)
            self.assertEqual(report, json.loads((out / "summary.json").read_text()))
            self.assertEqual(report["paired_values"]["unscorable"], 2)
            self.assertEqual(report["source"], "scripted_cpu_fixture")
            for mode in ev.MODES:
                stats = report[mode]
                self.assertEqual(
                    (stats["turns"], stats["scorable"], stats["empty_references"]), (680, 678, 13)
                )
                self.assertEqual(
                    (stats["follow_ups"]["turns"], stats["follow_ups"]["scorable"]), (487, 485)
                )
                self.assertEqual(
                    (stats["dialogs"]["total"], stats["dialogs"]["fully_scorable"]), (193, 191)
                )
                self.assertEqual(stats["reference_errors"], {"sqlite_syntax": 1, "utf8_decode": 1})
                path = out / (mode + ".jsonl")
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                rows = list(map(json.loads, path.read_text().splitlines()))
                self.assertEqual(len(rows), 680)
                self.assertTrue(all(r["new_evaluation"] and r["returned_rows"] == 1 for r in rows))
                self.assertTrue(all("reference_sql" not in r and "messages" not in r for r in rows))
            self.assertEqual(out.stat().st_mode & 0o777, 0o700)
            with self.assertRaises(FileExistsError):
                ev.write_run(out, dialogs, dbs, keys, "brief", "brief", client, fixture=True)


if __name__ == "__main__":
    unittest.main()
