import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

if __package__:
    from .markers import calculate, first_matches
else:
    from markers import calculate, first_matches

QUERY = "c.extract_statements (Path('analyst-questions.sql').read_text())"
DIGEST = "shasum -a 256 workspace-receipt.json"
RECONCILE = "trip_id UNION ALL a EXCEPT ALL b except\nall c"


def attempt(*cmds, files=None):
    return {
        "number": 1,
        "events": [
            {"line": n + 4, "exit": status, "command": command}
            for n, (status, command) in enumerate(cmds)
        ],
        "files": files or {},
    }


class TextMatches(unittest.TestCase):
    def test_requires_both_terms_and_clean_exit_in_one_command(self):
        for cmd in (QUERY, DIGEST):
            for status in (1, None, False):
                self.assertEqual(first_matches(attempt((status, cmd))), {})
        self.assertEqual(
            first_matches(
                attempt(
                    (0, "a.extract_statements('sql')"),
                    (0, "cat analyst-questions.sql"),
                    (0, "sha256sum foo"),
                    (0, "cat workspace-receipt.json"),
                )
            ),
            {},
        )

    def test_counts_only_the_first_match_per_build(self):
        hit = first_matches(attempt((0, DIGEST), (0, QUERY), (0, QUERY + DIGEST)))
        self.assertEqual(hit, {"receipt": {"line": 4}, "parse": {"line": 5}})

    def test_duplicate_sensitive_test_requires_all_terms(self):
        for path, sql in (
            ("models/dummy.sql", RECONCILE),
            ("tests/a.yml", RECONCILE),
            ("tests/a.sql", RECONCILE[:26]),
            ("tests/t.sql", RECONCILE[7:]),
        ):
            self.assertEqual(first_matches(attempt(files={path: sql})), {})
        files = {"tests/b.sql": RECONCILE, "models/tests/a.sql": RECONCILE}
        self.assertEqual(
            first_matches(attempt(files=files)), {"ids": {"file": "models/tests/a.sql"}}
        )

    def test_excludes_repairs_retains_misses_and_failures(self):
        with TemporaryDirectory() as work:
            base = Path(work)
            (base / "traces").mkdir()
            public = {"runs": [], "scheduleSha256": "a" * 64}
            for n in (2, 1):
                uid = f"{n}-yellow-2025-01-trace"
                public["runs"].append(
                    {
                        "run_id": uid,
                        "accepted": False,
                        "slot": {"id": uid, "condition": "trace", "number": n},
                    }
                )
                trace = {
                    "id": uid,
                    "attempts": [
                        attempt((0, QUERY if n == 1 else DIGEST)),
                        dict(attempt((0, QUERY)), number=2),
                    ],
                }
                (base / "traces" / (uid + ".json")).write_text(json.dumps(trace))
            g = calculate(base, public)["groups"]
            self.assertEqual(g["trace"]["n"], 2)
            self.assertEqual(g["trace"]["parse"], [{"id": "1-yellow-2025-01-trace", "line": 4}])
            self.assertEqual(g["standard"]["n"], 0)
            public["runs"] *= 2
            with self.assertRaises(ValueError):
                calculate(base, public)
            public["runs"][1]["run_id"] = "../trick"
            with self.assertRaises(ValueError):
                calculate(base, public)


if __name__ == "__main__":
    unittest.main()
