import json
import threading
import unittest
from http.client import HTTPConnection

from lab import byte_range, make_server, web_path


class LocalLab(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = make_server(0)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def fetch(self, path, body=None, headers=None):
        port = self.server.server_port
        conn = HTTPConnection("127.0.0.1", port, timeout=10)
        default = {
            "Content-Type": "application/json",
            "Origin": f"http://127.0.0.1:{port}",
        }
        try:
            conn.request(
                "GET" if body is None else "POST",
                path,
                body=json.dumps(body) if body else None,
                headers={**default, **(headers or {})},
            )
            resp = conn.getresponse()
            return resp.status, resp.read()
        finally:
            conn.close()

    def test_denies_traversal_and_non_demo_files(self):
        for path in [
            "/.git/config",
            "/%2e%2e/foo",
            "/distill/%2e%2e/.local/plan.json",
            "/.local/complete.log",
            "/distill/quail_bridge/.venv/pyvenv.cfg",
            "/lab.py",
            "/training/%00rebuild.html",
            "/assets/../../README.md",
            "/distill/node_modules/thing.js",
        ]:
            self.assertIsNone(web_path(path))

    def test_rejects_foreign_hosts_and_cross_origin_model_requests(self):
        body = {"task": "hold-01", "condition": "skill"}
        self.assertEqual(
            self.fetch("/api/mode", headers={"Host": "wrong.test"})[0], 403
        )
        self.assertEqual(
            self.fetch("/api/generate", body, {"Origin": "https://wrong.test"})[0], 403
        )

    def test_cannot_send_arbitrary_sql_or_model_prompts(self):
        body = {"task": "hold-01", "condition": "skill", "sql": "select 1"}
        self.assertEqual(self.fetch("/api/replay", body)[0], 400)
        self.assertEqual(self.fetch("/api/generate", body)[0], 400)

    def test_inference_disabled_and_replay_runs_sql(self):
        body = {"task": "hold-01", "condition": "skill"}
        self.assertEqual(self.fetch("/api/generate", body)[0], 403)
        status, payload = self.fetch("/api/replay", body)
        self.assertEqual(status, 200)
        result = json.loads(payload)
        self.assertEqual(result["mode"], "replay")
        self.assertEqual(len(result["checks"]), 3)
        row = next(r for r in self.server.records if r["id"] == "hold-01-skill")
        self.assertEqual(result["passed"], row["passed"])
        self.assertEqual(result["actual"], row["actual"])

    def test_head_and_range_support(self):
        status, body = self.fetch(
            "/distill/study/runs.json", headers={"Range": "bytes=0-9"}
        )
        self.assertEqual((status, len(body)), (206, 10))
        self.assertEqual(byte_range("bytes=-12", 100), (88, 100))
        self.assertEqual(byte_range("bytes=77-", 100), (77, 100))
        for value in ["bytes=100-", "bytes=34-2", "bytes=-0", "bytes=2-3,6-8"]:
            with self.assertRaises(ValueError):
                byte_range(value, 100)
