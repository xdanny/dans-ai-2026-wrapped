"""Offline checks for procedure exposure, rule coverage and launch diagnostics."""

from __future__ import annotations

import hashlib
import json

import pytest

if __package__:
    from . import closeout as c
    from .test_analyze import receipt
else:
    import closeout as c
    from test_analyze import receipt


def test_all_released_files_and_overlapping_rules():
    measured = c.measure()
    assert measured["total"] == {
        "trips": 98304,
        "accepted": 96332,
        "excluded": 1972,
        "multiple": 0,
        "valid_same_minute": 1670,
        "invalid_duration": 778,
        "unknown_pickup_zone": 0,
        "unknown_dropoff_zone": 0,
        "negative_distance": 0,
        "negative_fare": 1194,
    }
    assert len(measured["byFile"]) == 24
    assert min(row["valid_same_minute"] for row in measured["byFile"].values()) == 23


def test_no_teacher_code_in_staging_and_identical_primary_inputs():
    run = {k: receipt("1-green-2025-02-" + k) for k in ("standard", "general", "trace")}
    files = {k: c.files_for(r, {})["files"] for k, r in run.items()}
    assert files["trace"].keys() - files["standard"].keys() == {c.SKILL}
    assert files["trace"].pop(c.SKILL) != files["general"].pop(c.SKILL)
    assert files["trace"] == files["general"] == files["standard"]
    assert c.SKILL not in c.BASE
    assert not any(k.startswith(("examples/", "study/", "exports/", "models/")) for k in c.BASE)


def simulate(root, events, external, exit_code, change=False):
    model = "test"
    prompt = "Same assignment"
    digest = hashlib.sha256(prompt.encode()).hexdigest()
    a = {"attempt": 1, "promptSha256": digest, "exit_code": exit_code, "timeout": exit_code == 124}
    cmd = [
        "exec",
        "--ephemeral",
        "--ignore-user-config",
        "--json",
        "--cd",
        "workspace",
        "http://127.0.0.1:8317/v1",
    ]
    req = {
        "model": model,
        "provider": "splash",
        "sandbox": "workspace-write",
        "command": cmd,
        "workingDirectory": "workspace",
        "prompt": prompt + ("!" if change else ""),
        "promptSha256": digest,
    }
    v = {"findings": [{"name": "outside dbt build passed", "evidence": external}]}
    (root / "attempt-1.request.json").write_text(json.dumps(req))
    (root / "attempt-1.verification.json").write_text(json.dumps(v))
    (root / "attempt-1.events.jsonl").write_text(
        "\n".join(json.dumps(ev, ensure_ascii=False) for ev in events)
    )
    flags = set()
    assert c.request_checks(root, {"model": model}, a, flags) == "workspace"
    return flags


def test_separates_metadata_warning_and_generation_errors(tmp_path):
    warning = (
        "Model metadata for `test` not found. Defaulting to fallback metadata; "
        "this can degrade performance and cause issues."
    )
    events = [
        {"type": "turn.started", "text": "value\u0085still the same JSON record"},
        {"type": "item.completed", "item": {"type": "error", "message": warning}},
        {"type": "turn.completed"},
    ]
    assert simulate(tmp_path, events, {"exitCode": 0}, 0) == {"metadataFallback"}
    events[-1] = {"type": "turn.failed"}
    assert simulate(tmp_path, events, {"error": "dbt not found"}, 1) == {
        "metadataFallback",
        "generationError",
        "outsideMissing",
        "unexpectedExit",
        "missingTurnCompletion",
    }
    assert simulate(tmp_path, events[:1], {"error": "dbt timed out after 180s"}, 124) == {
        "outsideTimeout"
    }
    with pytest.raises(ValueError, match="Unexpected student request"):
        simulate(tmp_path, events, {"exitCode": 0}, 0, change=True)
