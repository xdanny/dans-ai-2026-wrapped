"""Synthetic verifier fixtures only. No inference and no recorded answers needed."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

if __package__:
    from . import verify_policy as audit
else:
    import verify_policy as audit


def fixture():
    # Deliberately use the same constant answer for both passes. Neither earns credit.
    rows = []
    for index, task in enumerate(audit.TASKS):
        tokens, fingerprint = audit.PROMPTS[task.name]
        for depth in ((1, 4) if index % 2 == 0 else (4, 1)):
            rows.append(dict(
                name=task.name, question=task.question, passes=depth,
                reply="False", promptTokenSha256=fingerprint, finish="stop",
                score=task.score("False"),
                usage=dict(prompt_tokens=tokens, completion_tokens=2, total_tokens=tokens + 2,
                           prompt_tokens_details={"cached_tokens": 0}),
                performance=dict(prompt_tokens=tokens, completion_tokens=2, cached_tokens=0,
                                 prompt_tok_s=tokens * 10, time_to_first_token_s=0.1, decode_tok_s=2.0,
                                 peak_process_rss_gib=1.0, peak_metal_gib=None, cached_token_fraction=0.0,
                                 prefix_cache_hit_rate=0.0),
            ))
    return dict(model=audit.MODEL, revision=audit.REVISION, policy=audit.POLICY,
                system=audit.SYSTEM, timestamp="2000-01-01T00:00:00+00:00", effort="off",
                budget=128, temperature=0, loadSeconds=1.0, runs=rows)


class PolicyAudit(unittest.TestCase):
    def test_paired_scores_are_recomputed_in_both_run_orders(self):
        record = fixture()
        self.assertEqual(audit.verify(record)["ties"], 4)
        for i, reply in [(1, "a<b and c<d and a<d and c<b"), (3, "(m-start)%1440 < (end-start)%1440")]:
            row = record["runs"][i]
            row.update(reply=reply, score=audit.TASKS[i // 2].score(reply))
        self.assertEqual(audit.verify(record), {
            "pairs": 4, "base_passes": 1, "adapter_passes": 1,
            "adapter_wins": 1, "adapter_losses": 1, "ties": 2,
        })

    def test_rejects_changes_to_pins_and_settings(self):
        for key, value in [("model", "different"), ("policy", "a" * 64), ("revision", "b" * 40),
                           ("system", ""), ("timestamp", "2026-01-01"), ("effort", "high"),
                           ("temperature", False), ("budget", 127), ("loadSeconds", float("inf"))]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                audit.verify({**fixture(), key: value})

    def test_missing_duplicate_reordered_and_wrong_pass(self):
        for order in [[0, 1], [0, 1, 2, 3, 4, 5, 6, 6], [1, 0, 2, 3, 4, 5, 6, 7]]:
            record = fixture()
            record["runs"] = [record["runs"][i] for i in order]
            with self.subTest(order=order), self.assertRaises(ValueError):
                audit.verify(record)
        for value in (True, 1.0, 3, 4):
            record = fixture()
            record["runs"][0]["passes"] = value
            with self.subTest(value=value), self.assertRaises(ValueError):
                audit.verify(record)

    def test_matching_but_incorrect_hashes_are_rejected(self):
        record = fixture()
        for row in record["runs"][:2]:
            row["promptTokenSha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "token hash"):
            audit.verify(record)

    def test_replies_and_sensitive_fields(self):
        for key, value in [("reply", ""), ("reply", "<think>x</think>"), ("reply", "True"),
                           ("reasoning_content", "invalid"), ("name", "extra"), ("question", "changed"),
                           ("finish", "length"), ("finish", "tool_calls")]:
            record = fixture()
            record["runs"][0][key] = value
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                audit.verify(record)

    def test_invalid_expression_is_a_recorded_failure(self):
        record = fixture()
        row = record["runs"][0]
        row.update(reply="call(x)", score=audit.TASKS[0].score("call(x)"))
        self.assertEqual(audit.verify(record)["base_passes"], 0)

    def test_rejects_altered_individual_checks_even_with_same_reward(self):
        for field, value in [("input", {}), ("expected", False), ("actual", 0), ("pass", 0)]:
            record = fixture()
            record["runs"][0]["score"]["tests"][0][field] = value
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, "stored checks"):
                audit.verify(record)
        record = fixture()
        record["runs"][1]["score"]["reward"] = 1
        with self.assertRaises(ValueError):
            audit.verify(record)

    def test_token_usage_and_performance_must_agree(self):
        for area, key, value in [
            ("usage", "total_tokens", 0), ("usage", "completion_tokens", 129),
            ("usage", "prompt_tokens_details", {"cached_tokens": 1}),
            ("performance", "cached_tokens", 1), ("performance", "completion_tokens", True),
            ("performance", "time_to_first_token_s", 4), ("performance", "decode_tok_s", -1),
            ("performance", "prompt_tok_s", float("nan")), ("performance", "cached_token_fraction", 0.1),
        ]:
            record = fixture()
            record["runs"][-1][area][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                audit.verify(record)

    def test_unreachable_calls_and_unknown_inputs_do_not_receive_credit(self):
        task = audit.TASKS[0]
        for branch in ("f(a)", "unknown", "a ** b"):
            reply = f"(a<b and c<d and a<d and c<b) or (False and {branch})"
            with self.subTest(branch=branch):
                result = task.score(reply)
                self.assertEqual(result["reward"], 0)
                self.assertIn("error", result)

    def test_completion_at_budget_is_retained_and_checked(self):
        record = fixture()
        row = record["runs"][0]
        row["finish"] = "length"
        row["usage"]["completion_tokens"] = 128
        row["usage"]["total_tokens"] = row["usage"]["prompt_tokens"] + 128
        row["performance"]["completion_tokens"] = 128
        self.assertEqual(audit.verify(record)["pairs"], 4)
        row["score"]["tests"].pop()
        with self.assertRaisesRegex(ValueError, "stored checks"):
            audit.verify(record)

    def test_strict_json_and_incorrect_sidecar(self):
        with TemporaryDirectory() as temp:
            path = Path(temp) / "loop_adapter_mlx.json"
            path.write_text('{"a":1,"a":2}', encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                audit.read_record(path)
            path.write_text(json.dumps({"T": 3}), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "default_t4"):
                audit.check_sidecar(path.parent)


if __name__ == "__main__":
    unittest.main()
