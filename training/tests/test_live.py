"""A short-lived loopback stub tests HTTP plumbing only. It is not model evidence."""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import tempfile
import threading
import unittest
import zipfile
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import patch

from lab import ROOT, read
from lab.checkpoints import (
    MODULES,
    inspect_config,
    verify_brief_manifests,
    verify_weights,
)
from lab.live import (
    CODE_MODEL,
    SQL_MODELS,
    LocalModel,
    initial_prompt,
    live_code,
    live_sql,
    verify_expression,
)
from lab.readout import render


@contextmanager
def local_stub(model, answers, response_model=None, finish="stop", status=200):
    requests = []

    class Stub(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass

        def send_json(self, value):
            data = json.dumps(value).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if self.path != "/v1/models":
                return self.send_error(404)
            self.send_json({"data": [{"id": model}]})

        def do_POST(self):
            if self.path != "/v1/chat/completions":
                return self.send_error(404)
            data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append(data)
            self.send_json(
                {
                    "model": response_model or model,
                    "choices": [
                        {
                            "message": {"content": answers[len(requests) - 1]},
                            "finish_reason": finish,
                        }
                    ],
                    "usage": {"completion_tokens": 9},
                }
            )

    with HTTPServer(("127.0.0.1", 0), Stub) as server:
        worker = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01})
        worker.start()
        try:
            yield LocalModel(server.server_port, model, 5), requests
        finally:
            server.shutdown()
            worker.join(timeout=3)


class LiveTests(unittest.TestCase):
    def test_only_own_history(self):
        answers = ["SELECT 412 AS wrong", "SELECT 413", "SELECT missing_column FROM swimmer"]
        case = read("cases")["swimming"]
        with local_stub(SQL_MODELS["base"], answers) as (client, requests):
            report = live_sql(client, "swimming", "base")
        self.assertEqual(len(report["turns"]), 3)
        for i, body in enumerate(requests):
            messages = body["messages"]
            sent = json.dumps(messages)
            self.assertEqual(
                [m["content"] for m in messages if m["role"] == "assistant"], answers[:i]
            )
            for t in case["turns"]:
                self.assertNotIn(t["reference"], sent)
                self.assertNotIn(t["target"], sent)
            for future in case["turns"][i + 1 :]:
                self.assertNotIn(future["question"], sent)
            self.assertEqual(body["chat_template_kwargs"], {"enable_thinking": False})
            self.assertFalse(body["stream"])
            self.assertEqual(body["temperature"], 0)
        self.assertIn("error", report["turns"][-1]["result"])

    def test_brief_keeps_only_generated_sql(self):
        answers = ["QUERY_BRIEF:\nintent: example\nSQL:\nSELECT 6", "malformed"]
        with local_stub(SQL_MODELS["brief"], answers) as (client, requests):
            report = live_sql(client, "swimming", "brief")
        self.assertEqual(requests[1]["messages"][2], {"role": "assistant", "content": "SELECT 6"})
        self.assertTrue(report["turns"][0]["result"]["value"])
        self.assertIn("stopped", report)
        self.assertEqual(len(requests), 2)

    def test_repair_is_seeded(self):
        with local_stub(SQL_MODELS["base"], ["SELECT 404"]) as (client, req):
            report = live_sql(client, "repair", "base", prompt="roles")
        c = read("cases")["repair"]
        self.assertEqual(req[0]["messages"], c["prompts"]["alias_column_validity"])
        self.assertNotIn(c["turns"][0]["reference"], json.dumps(req[0]["messages"]))
        self.assertEqual(report["history"], "fixed failed seed")
        with self.assertRaises(ValueError):
            initial_prompt(c, "brief", "roles")

    def test_bad_archive_fails_before_the_first_call(self):
        with tempfile.TemporaryDirectory() as d, local_stub("test", []) as (client, requests):
            path = Path(d) / "invalid.zip"
            path.write_bytes(b"invalid")
            with self.assertRaisesRegex(ValueError, "original CoSQL"):
                live_sql(client, "swimming", "base", archive=path)
            with zipfile.ZipFile(path, "w") as archive:
                archive.writestr("cosql_dataset/database/swimming/swimming.sqlite", b"incorrect")
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                live_sql(client, "swimming", "base", archive=path)
            with self.assertRaisesRegex(ValueError, "only the pet and swimmer"):
                live_sql(client, "repair", "base", archive=path)
            self.assertEqual(len(requests), 0)

    def test_original_context_keeps_labels_out(self):
        for name in ("swimming", "pets"):
            case = read("cases")[name]
            system, questions = initial_prompt(case, "brief", None, full_context=True)
            self.assertEqual(system, [{"role": "system", "content": read("prompts")["brief"]}])
            self.assertEqual(
                questions[0], case["context"] + "\n\nQuestion:\n" + case["turns"][0]["question"]
            )
            for i, t in enumerate(case["turns"]):
                self.assertNotIn(t["reference"], "".join(questions))
                self.assertNotIn(t["question"], "".join(questions[:i]))

    def test_proxy_new_run_uses_own_sql(self):
        with local_stub(SQL_MODELS["proxy"], ["SELECT 61", "SELECT 62", "SELECT 63"]) as (
            client,
            req,
        ):
            live_sql(client, "pets", "proxy")
        self.assertEqual(req[1]["messages"][2]["content"], "SELECT 61")
        self.assertTrue(req[1]["messages"][-1]["content"].startswith("Question:\n"))
        self.assertEqual((req[0]["max_tokens"], req[0]["seed"]), (160, 730))

    def test_reject_model_mismatch_and_request_failure(self):
        with local_stub("other", []) as (client, req):
            client.model = "not-listed"
            with self.assertRaisesRegex(ValueError, "advertise"):
                live_sql(client, "pets", "base")
            self.assertEqual(req, [])
        for kw in [{"response_model": "wrong"}, {"finish": "length"}, {"status": 302}]:
            with local_stub("test", ["SELECT 1"], **kw) as (client, req):
                with self.assertRaises(ValueError):
                    live_sql(client, "pets", "base")
        with self.assertRaises(ValueError):
            LocalModel(0, "test")
        with self.assertRaises(ValueError):
            LocalModel(8000, "invalid\nmodel")

    def test_local_code_plumbing(self):
        with local_stub(CODE_MODEL, ["(n + size - 1) // size"]) as (client, req):
            report = live_code(client)
        self.assertEqual(report["verifier"], {"reward": 1, "passed": 72, "tests": 72})
        self.assertEqual(req[0]["reasoning_effort"], "off")
        self.assertNotIn("tools", req[0])

    def test_expression_interpreter_never_executes_code(self):
        self.assertEqual(verify_expression("-(-n // size)")["reward"], 1)
        for text in [
            "n // size",
            "n + size",
            "n / size",
            "import os",
            "__import__('os')",
            "n.bit_length()",
            "(x for x in [])",
            "10**100",
            "n//0",
            "n" * 250,
        ]:
            self.assertEqual(verify_expression(text)["reward"], 0)


class PresentationTests(unittest.TestCase):
    def invoke(self, client, dest, *action):
        return subprocess.run(
            [
                sys.executable,
                "-B",
                str(ROOT / "demo.py"),
                *action,
                "--model",
                client.model,
                "--port",
                str(client.port),
                "--html",
                str(dest),
            ],
            text=True,
            capture_output=True,
            timeout=10,
            check=False,
        )

    def test_local_response_is_escaped_and_existing_readout_preserved(self):
        replies = ["SELECT 412", "SELECT '<script>no</script>' AS answer", "bad response"]
        with (
            tempfile.TemporaryDirectory() as d,
            local_stub("test-only", replies) as (client, requests),
        ):
            dest = Path(d) / "run.html"
            result = self.invoke(client, dest, "live-sql", "swimming")
            self.assertEqual(result.returncode, 0, result.stderr)
            recorded = json.loads(result.stdout)
            self.assertEqual(recorded["source"], "local HTTP completion")
            self.assertEqual(len(recorded["turns"]), 3)
            html = dest.read_text(encoding="utf-8")
            self.assertIn("SELECT 412", html)
            self.assertNotIn("<script>", html)
            self.assertIn("&lt;script&gt;no&lt;/script&gt;", html)
            self.assertIn("No usable SQL", html)
            self.assertIn("Could not extract SQL for the next turn", html)
            self.assertIn("#turn-2", html)
            self.assertNotIn("file:/", html)
            again = self.invoke(client, dest, "live-sql", "swimming")
            self.assertNotEqual(again.returncode, 0)
            self.assertIn("already exists", again.stderr)
            self.assertEqual(len(requests), 3)
            self.assertEqual(dest.read_text(encoding="utf-8"), html)

    def test_failed_calls_and_archived_runs_cannot_generate_presentations(self):
        with (
            tempfile.TemporaryDirectory() as d,
            local_stub("test", [], status=503) as (client, req),
        ):
            dest = Path(d) / "run.html"
            result = self.invoke(client, dest, "live-code")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("503", result.stderr)
            self.assertFalse(dest.exists())
        with self.assertRaises(ValueError):
            render({"source": "Training labels", "turns": []})

    def test_code_presentation_shows_verifier_in_context(self):
        with tempfile.TemporaryDirectory() as d, local_stub("test", ["n // size"]) as (client, req):
            dest = Path(d) / "run.html"
            result = self.invoke(client, dest, "live-code")
            self.assertEqual(result.returncode, 0, result.stderr)
            counts = json.loads(result.stdout)["verifier"]
            self.assertLess(counts["passed"], 72)
            html = dest.read_text(encoding="utf-8")
            self.assertIn(f"{counts['passed']} / 72", html)
            self.assertIn("Binary reward</h2><strong>0", html)
            self.assertIn("Outside the historical benchmarks", html)


class WeightsTests(unittest.TestCase):
    def test_published_input_manifest_and_rebuilt_data_have_distinct_checks(self):
        # Use test-only receipts. The actual manifest bodies stay on the original machine.
        inputs = json.loads((ROOT / "reproduction/inputs.json").read_text(encoding="utf-8"))
        hashes = {}
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            for key, split in (
                ("train_manifest", "cosql_train_v1"),
                ("eval_prepared_manifest", "cosql_dev_clean_holdout_v1"),
            ):
                edition = "preflight" if split == "cosql_train_v1" else "brief"
                body = json.dumps(
                    {
                        "command": ["do-not-export"],
                        "input_path": "private-file-name",
                        "input_sha256": inputs["fixed"][split],
                        "output_sha256": inputs[edition][split],
                    }
                ).encode()
                path = folder / (split + ".structured_brief.manifest.json")
                path.write_bytes(body)
                hashes[key] = hashlib.sha256(body).hexdigest()
            with patch("lab.checkpoints.read", return_value={"brief_inputs": hashes}):
                receipts = verify_brief_manifests(folder)
                train, evaluation = receipts["train_manifest"], receipts["eval_prepared_manifest"]
                self.assertTrue(
                    train["original_manifest_match"] and train["reconstructed_input_match"]
                )
                self.assertFalse(train["reconstructed_output_match"])
                self.assertTrue(train["reconstructed_preflight_match"])
                self.assertTrue(evaluation["reconstructed_output_match"])
                self.assertIsNone(evaluation["reconstructed_preflight_match"])
                self.assertNotIn("do-not-export", json.dumps(receipts))
                self.assertNotIn("private-file-name", json.dumps(receipts))
                path.write_bytes(b"{}")
                with self.assertRaisesRegex(ValueError, "differs from"):
                    verify_brief_manifests(folder)

    def test_release_checks_reject_incomplete_folders(self):
        with tempfile.TemporaryDirectory() as d:
            for profile in ("brief", "direct", "sql-base", "mlx-t4", "unified-t4"):
                with self.subTest(profile=profile), self.assertRaisesRegex(ValueError, "Missing"):
                    verify_weights(profile, Path(d))

    def test_unified_and_mlx_exports_have_separate_profiles(self):
        entries = read("models")["release"]["files"]
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            for profile in ("mlx-t4", "unified-t4"):
                wanted = {
                    Path(name).name: spec["sha256"]
                    for name, spec in entries.items()
                    if name.startswith("mlx/") == (profile == "mlx-t4")
                }

                # The files are intentionally absent. Only file selection and pin use are under test.
                def digest(path, expected=wanted):
                    return expected[path.name]

                with patch("lab.checkpoints.file_sha256", side_effect=digest):
                    result = verify_weights(profile, folder)
                self.assertEqual(len(result["files"]), 2)
                self.assertTrue(all(v["published_match"] for v in result["files"].values()))

    def test_semantics_and_fail_closed(self):
        valid = {
            "peft_type": "LORA",
            "base_model_name_or_path": "unsloth/Qwen3.5-9B",
            "target_modules": sorted(MODULES),
            "lora_alpha": 64,
            "r": 32,
        }
        inspect_config(valid)
        for change in ({"r": 1}, {"base_model_name_or_path": "other"}, {"target_modules": []}):
            with self.assertRaises(ValueError):
                inspect_config({**valid, **change})
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            with self.assertRaisesRegex(ValueError, "Missing"):
                verify_weights("brief", folder)
            (folder / "adapter_config.json").write_text(json.dumps(valid))
            (folder / "adapter_model.safetensors").write_bytes(b"test only")
            with self.assertRaisesRegex(ValueError, "mismatch"):
                verify_weights("brief", folder)
            known = {
                "weights": {
                    "brief": {"adapter_model_sha256": hashlib.sha256(b"test only").hexdigest()}
                }
            }
            with patch("lab.checkpoints.read", return_value=known):
                report = verify_weights("brief", folder)
            self.assertTrue(report["files"]["adapter_model.safetensors"]["published_match"])
            self.assertFalse(report["files"]["adapter_config.json"]["published_match"])


if __name__ == "__main__":
    unittest.main()
