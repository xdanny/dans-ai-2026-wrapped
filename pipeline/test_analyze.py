"""Synthetic, offline checks. Run python3 -B pipeline/test_analyze.py from the repo root."""

from __future__ import annotations

import contextlib
import copy
import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path

if __package__:
    from . import analyze
else:
    import analyze

PLAN = Path(__file__).resolve().parent / "study/schedule.json"
DESIGN = json.loads(PLAN.read_bytes())["design"]
SIGNATURE = hashlib.sha256(PLAN.read_bytes()).hexdigest()
SLOTS = {s["id"]: s for s in DESIGN["slots"]}


def receipt(key, passed=True, repaired=False):
    """Make one synthetic record with the real assignment and prompt identities."""
    slot = copy.deepcopy(SLOTS[key])
    condition = slot["condition"]
    skills = ["dbt-data-product", "duckdb-analysis"]
    if condition != "standard":
        skills.append("taxi-data-product-delivery")
    attempts = []
    for i, decision in enumerate([True] if passed else [False, repaired], 1):
        attempts.append(
            {
                "attempt": i,
                "accepted": decision,
                "independent": decision,
                "receiptIntact": True,
                "timeout": False,
                "exit_code": 0,
                "elapsed_seconds": 10 * i,
                "commands": 3 * i,
                "usage": {
                    "input_tokens": 100 * i,
                    "cached_input_tokens": 40 * i,
                    "output_tokens": 10 * i,
                },
                "budget": [300, 120][i - 1],
                "promptSha256": DESIGN["prompts"][condition][i - 1],
                "events_file": f"attempt-{i}.events.jsonl",
                "workspace_snapshot": f"attempt-{i}.workspace",
                "verification_file": f"attempt-{i}.verification.json",
                "findings": [] if decision else ["missing export"],
            }
        )
    cell = f"{slot['dataset']}-{condition}"
    return {
        "schema_version": 1,
        "scheduleSha256": SIGNATURE,
        "slot": slot,
        "run_id": key,
        "provider": "splash",
        "model": DESIGN["model"],
        "selected_skills": skills,
        "started_at": "2026-12-15T20:20:00+00:00",
        "finished_at": "2026-12-15T20:28:00+00:00",
        "input_receipt_sha256": hashlib.sha256(cell.encode()).hexdigest(),
        "accepted": attempts[-1]["accepted"],
        "attempts": attempts,
    }


def payload(*runs):
    return {"schema": 1, "scheduleSha256": SIGNATURE, "runs": list(runs)}


class CoverageTests(unittest.TestCase):
    def test_explicit_partial_zero_coverage(self):
        with self.assertRaisesRegex(ValueError, "Missing 144"):
            analyze.analyze(payload())
        result = analyze.analyze(payload(), partial=True)
        coverage = result["coverage"]
        self.assertFalse(result["complete"])
        self.assertEqual(coverage["missing"], list(SLOTS))
        self.assertEqual(coverage["emptyBlocks"], 48)
        self.assertEqual(coverage["completed"], 0)
        trace = result["conditions"]["trace"]["first"]
        self.assertIsNone(trace["pct"])
        self.assertIsNone(trace["seconds"]["median"])
        self.assertIsNone(trace["tokens"]["input"])
        diff = result["comparisons"]["trace-standard"]["first"]
        self.assertEqual(diff["pairs"], 0)
        self.assertIsNone(diff["deltaPp"])
        self.assertIsNone(diff["uncertainty"])
        self.assertEqual(len(diff["months"]), 12)
        self.assertTrue(all(m["deltaPp"] is None for m in diff["months"]))

    def test_one_missing_slot_and_complete_primary_pairs_still_no_inference(self):
        omitted = "1-green-2025-01-general"
        data = payload(*(receipt(k) for k in SLOTS if k != omitted))
        with self.assertRaisesRegex(ValueError, "Missing 1 of 144"):
            analyze.analyze(data)
        result = analyze.analyze(data, partial=True)
        self.assertEqual(result["coverage"]["missing"], [omitted])
        self.assertEqual(result["coverage"]["completeBlocks"], 47)
        self.assertEqual(result["coverage"]["partialBlocks"], 1)
        self.assertEqual(result["comparisons"]["trace-general"]["first"]["pairs"], 47)
        first = result["comparisons"]["trace-standard"]["first"]
        self.assertEqual(first["pairs"], 48)
        self.assertIsNone(first["uncertainty"])

    def test_partial_matches_within_service_month_and_repetition_only(self):
        data = payload(
            receipt("1-green-2025-01-standard", False),
            receipt("1-green-2025-01-trace"),
            receipt("1-green-2025-02-standard"),
            receipt("1-yellow-2025-02-trace", False),
            receipt("2-green-2025-02-trace", False),
            receipt("1-yellow-2025-02-general"),
        )
        report = analyze.analyze(data, partial=True)
        first = report["comparisons"]["trace-standard"]["first"]
        self.assertEqual((first["pairs"], first["deltaPp"]), (1, 100))
        self.assertEqual(first["byRep"]["2"]["pairs"], 0)
        self.assertEqual(first["byService"]["green"]["gains"], 1)
        self.assertEqual(first["byServiceRep"]["yellow"]["1"]["pairs"], 0)
        self.assertEqual(report["comparisons"]["trace-general"]["first"]["deltaPp"], -100)
        self.assertEqual(report["conditions"]["trace"]["stability"]["first"]["pairs"], 0)
        data["runs"].reverse()
        self.assertEqual(report, analyze.analyze(data, partial=True))

    def test_unknown_duplicate_and_smoke_slots_fail_even_in_partial_mode(self):
        run = receipt(next(iter(SLOTS)))
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            analyze.analyze(payload(run, run), partial=True)
        run["run_id"] = "synthetic-smoke"
        with self.assertRaisesRegex(ValueError, "Unknown"):
            analyze.analyze(payload(run), partial=True)

    def test_bad_schedule_identity_or_schema(self):
        for data in [
            None,
            [],
            {"schema": 1},
            {**payload(), "schema": True},
            {**payload(), "scheduleSha256": "0" * 64},
            {**payload(), "runs": {}},
        ]:
            with self.subTest(data=data), self.assertRaises(ValueError):
                analyze.analyze(data, partial=True)

    def test_malformed_runs_cannot_change_denominator(self):
        for field, value in [
            ("model", "different"),
            ("provider", "other"),
            ("scheduleSha256", "0" * 64),
            ("slot", {}),
            ("selected_skills", []),
            ("input_receipt_sha256", "bad"),
            ("finished_at", "2024-01-01T04:05:06Z"),
            ("started_at", "bad"),
            ("accepted", False),
            ("schema_version", 2),
            ("attempts", []),
        ]:
            run = receipt(next(iter(SLOTS)))
            run[field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                analyze.analyze(payload(run), partial=True)

    def test_malformed_attempts_fail(self):
        for field, value in [
            ("promptSha256", "0" * 64),
            ("attempt", True),
            ("budget", 120),
            ("commands", -1),
            ("commands", True),
            ("timeout", True),
            ("exit_code", 124),
            ("exit_code", "0"),
            ("elapsed_seconds", -1),
            ("elapsed_seconds", float("nan")),
            ("elapsed_seconds", True),
            ("elapsed_seconds", float("inf")),
            ("independent", 0),
            ("accepted", "true"),
            ("receiptIntact", None),
            ("usage", {"input_tokens": -1}),
            ("findings", ["error"]),
        ]:
            run = receipt(next(iter(SLOTS)))
            run["attempts"][0][field] = value
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                analyze.analyze(payload(run), partial=True)

    def test_repairs_require_one_first_failure_and_matching_prompt(self):
        key = next(iter(SLOTS))
        missing = receipt(key, False)
        extra = receipt(key)
        extra["attempts"].append(missing["attempts"].pop())
        stale = receipt(key, False)
        stale["attempts"][1]["promptSha256"] = stale["attempts"][0]["promptSha256"]
        for run in (missing, extra, stale):
            with self.assertRaises(ValueError):
                analyze.analyze(payload(run), partial=True)

    def test_receipt_must_be_stable_within_a_repeated_condition(self):
        a = receipt("1-yellow-2025-01-standard")
        b = receipt("2-yellow-2025-01-standard")
        b["input_receipt_sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "receipt changed"):
            analyze.analyze(payload(a, b), partial=True)


class AnalysisTests(unittest.TestCase):
    def test_all_losses_all_ties_and_repair_recovery(self):
        # Standard passes at once. Both extra skills succeed only after a repair.
        data = payload(*(receipt(k, s["condition"] == "standard", True) for k, s in SLOTS.items()))
        report = analyze.analyze(data)
        self.assertTrue(report["complete"])
        self.assertEqual(report["coverage"]["attempts"], 240)
        primary = report["comparisons"]["trace-standard"]
        first = primary["first"]
        self.assertEqual((first["pairs"], first["losses"], first["deltaPp"]), (48, 48, -100))
        self.assertEqual(first["uncertainty"]["ci95Pp"], [-100, -100])
        self.assertEqual(first["uncertainty"]["signFlipP"], 2 / 4096)
        self.assertEqual(primary["final"]["bothAccepted"], 48)
        self.assertNotIn("uncertainty", primary["final"])
        tied = report["comparisons"]["trace-general"]["first"]
        self.assertEqual(tied["bothRejected"], 48)
        self.assertEqual(tied["uncertainty"]["signFlipP"], 1)
        self.assertEqual(tied["uncertainty"]["ci95Pp"], [0, 0])
        self.assertEqual(report["conditions"]["trace"]["repair"]["n"], 48)
        self.assertEqual(report["conditions"]["standard"]["repair"]["n"], 0)

    def test_month_bootstrap_and_exact_sign_flips(self):
        # The four integer differences within each month have these known sums.
        nets = [4, 3, 2, 1, -1, -2, -3, 0, 0, 0, 0, 0]
        runs = []
        for key, slot in SLOTS.items():
            service, _, month = slot["dataset"].split("-")
            net = nets[int(month) - 1]
            i = (2 if service == "yellow" else 0) + slot["rep"] - 1
            winner = "trace" if net > 0 else "standard"
            runs.append(receipt(key, i < abs(net) and slot["condition"] == winner))
        data = payload(*runs)
        primary = analyze.analyze(data)["comparisons"]["trace-standard"]["first"]
        self.assertEqual([m["deltaPp"] for m in primary["months"]], [x * 25 for x in nets])
        self.assertEqual((primary["gains"], primary["losses"], primary["ties"]), (10, 6, 32))
        self.assertAlmostEqual(primary["deltaPp"], 100 * 4 / 48, places=5)
        u = primary["uncertainty"]
        self.assertEqual((u["bootstrapSamples"], u["seed"]), (20000, 26001215))
        # Reference interval uses inclusive statistics.quantiles. Exact counts use
        # convolution of sign distributions, including each zero month twice.
        self.assertEqual(u["ci95Pp"], [-18.75, 35.416667])
        self.assertEqual((u["extremeAssignments"], u["signAssignments"]), (2752, 4096))
        self.assertEqual(u["signFlipP"], 2752 / 4096)
        data["runs"].reverse()
        self.assertEqual(analyze.analyze(data)["comparisons"]["trace-standard"]["first"], primary)

    def test_repeat_stability_by_input(self):
        first = receipt("1-green-2025-01-trace", False, True)
        second = receipt("2-green-2025-01-trace")
        third = receipt("1-yellow-2025-01-trace")
        fourth = receipt("2-yellow-2025-01-trace", False)
        data = payload(first, second, third, fourth)
        stats = analyze.analyze(data, partial=True)["conditions"]["trace"]["stability"]
        self.assertEqual((stats["first"]["gains"], stats["first"]["losses"]), (1, 1))
        self.assertEqual((stats["final"]["bothAccepted"], stats["final"]["losses"]), (1, 1))
        self.assertEqual(stats["first"]["changedInputs"], ["green-2025-01", "yellow-2025-01"])
        self.assertEqual(stats["final"]["changedInputs"], ["yellow-2025-01"])

    def test_timeout_counts_do_not_treat_repair_as_a_second_project(self):
        run = receipt("1-yellow-2025-08-general", False, True)
        run["attempts"][0].update(timeout=True, exit_code=124, elapsed_seconds=300.25)
        for attempt in run["attempts"]:
            attempt["usage"] = dict.fromkeys(attempt["usage"], 0)
        report = analyze.analyze(payload(run), partial=True)
        counts = report["coverage"]
        self.assertEqual((counts["completed"], counts["attempts"], counts["timeouts"]), (1, 2, 1))
        stats = report["conditions"]["general"]
        self.assertEqual(stats["first"]["normal"], 0)
        self.assertEqual(stats["first"]["timeouts"], 1)
        self.assertEqual(stats["repair"]["normalAccepted"], 1)
        self.assertEqual(stats["final"]["n"], 1)
        self.assertEqual(stats["final"]["timeouts"], 0)
        self.assertEqual(stats["final"]["hadTimeout"], 1)
        self.assertEqual(stats["final"]["seconds"]["median"], 320.25)
        self.assertEqual(stats["final"]["tokens"]["missing"], 2)
        self.assertIsNone(stats["final"]["tokens"]["input"])

    def test_timing_usage_exit_and_audit_diagnostics(self):
        a = receipt("1-green-2025-01-trace")
        b = receipt("1-green-2025-02-trace", False, True)
        c = receipt("1-green-2025-03-trace", False)
        d = receipt("1-green-2025-04-trace")
        a["attempts"][0].update(independent=False, receiptIntact=False)
        b["attempts"][0].update(elapsed_seconds=20, usage=None)
        c["attempts"][0].update(elapsed_seconds=30, exit_code=1)
        del c["attempts"][0]["usage"]
        d["attempts"][0].update(
            elapsed_seconds=300.125,
            timeout=True,
            exit_code=124,
            usage={"input_tokens": 0, "cached_input_tokens": 0, "output_tokens": 0},
        )
        report = analyze.analyze(payload(a, b, c, d), partial=True)
        trace = report["conditions"]["trace"]
        first = trace["first"]
        self.assertEqual(
            first["seconds"],
            {
                "min": 10,
                "p25": 17.5,
                "median": 25,
                "p75": 97.53125,
                "max": 300.125,
                "total": 360.125,
            },
        )
        self.assertEqual(
            first["tokens"],
            {
                "reported": 1,
                "missing": 3,
                "input": 100,
                "cachedInput": 40,
                "output": 10,
            },
        )
        self.assertEqual((first["accepted"], first["pct"], first["normalAccepted"]), (2, 50, 1))
        self.assertEqual(
            (first["timeouts"], first["timeoutAccepted"], first["otherExits"]), (1, 1, 1)
        )
        self.assertEqual((first["commands"], trace["final"]["commands"]), (12, 24))
        self.assertEqual(trace["repair"]["pct"], 50)
        self.assertEqual(trace["final"]["pct"], 75)
        self.assertEqual(trace["final"]["seconds"]["total"], 400.125)
        self.assertEqual(trace["final"]["tokens"]["reported"], 3)
        self.assertEqual(trace["final"]["tokens"]["missing"], 3)
        self.assertEqual(first["independent"], 1)
        self.assertEqual(first["disagreements"], 1)
        diag = report["diagnostics"]
        self.assertEqual(diag["receiptChanges"], [{"id": a["run_id"], "attempt": 1}])
        self.assertEqual(diag["auditDisagreements"][0]["accepted"], True)
        self.assertEqual(diag["otherExits"][0]["id"], c["run_id"])

    def test_cli_writes_only_after_validation(self):
        with tempfile.TemporaryDirectory() as work:
            source = Path(work) / "runs.json"
            output = Path(work) / "child/summary.json"
            source.write_text(json.dumps(payload()), encoding="utf-8")
            args = ["--in", str(source), "--out", str(output)]
            with contextlib.redirect_stdout(io.StringIO()):
                analyze.main(["--partial", *args])
            self.assertEqual(
                json.loads(output.read_text()), analyze.analyze(payload(), partial=True)
            )
            original = output.read_bytes()
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                analyze.main(args)
            self.assertEqual(output.read_bytes(), original)
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                analyze.main(["--in", str(source), "--out", str(source), "--partial"])
            self.assertEqual(json.loads(source.read_text()), payload())


if __name__ == "__main__":
    unittest.main()
