"""Tests for held-out pairing, evidence integrity and recovery without an LLM."""

import asyncio
import itertools
from collections import Counter
from unittest.mock import patch

import pytest

import transfer as study
from codex_taxi_distillation_demo.domain import Usage, read_json
from codex_taxi_distillation_demo.splash_client import client_settings


def test_each_month_repeated_once_with_reversed_order():
    slots = study.schedule()
    assert len({s["id"] for s in slots}) == len(slots) == 144
    assert [s["number"] for s in slots] == list(range(1, 145))
    for service in ("yellow", "green"):
        order = {}
        for rep in (1, 2):
            order[rep] = {}
            for m in range(1, 13):
                subset = [
                    s for s in slots if s["dataset"] == f"{service}-2025-{m:02}" and s["rep"] == rep
                ]
                assert [s["position"] for s in subset] == [1, 2, 3]
                order[rep][m] = tuple(s["condition"] for s in subset)
            assert Counter(order[rep].values()) == {
                p: 2 for p in itertools.permutations(study.CONDITIONS)
            }
        assert order[1] == {month: seq[::-1] for month, seq in order[2].items()}


def test_qwen_receives_only_skill_delta_and_never_a_solution(tmp_path):
    inputs = {}
    for s in study.schedule()[:3]:
        root = tmp_path / s["id"]
        r = study.stage(root, s)
        cond = s["condition"]
        inputs[cond] = {
            k: v for k, v in r["files"].items() if "taxi-data-product-delivery/" not in k
        }
        assert not any(
            (root / p).exists() for p in ("target", "models", "serving.duckdb", "exports")
        )
        assert not list(root.rglob("*.jsonl"))
        assert not list(root.rglob("evidence-map.json"))
        assert not list(root.rglob("verify.py"))
        third = root / ".codex/skills/taxi-data-product-delivery/SKILL.md"
        assert third.exists() == (cond != "standard")
        for repair in (False, True):
            prompt = study.request(cond, repair)
            if third.exists():
                assert prompt.endswith(third.read_text())
            assert s["dataset"] not in prompt
    assert inputs["standard"] == inputs["general"] == inputs["trace"]
    text = (study.STUDY / "teaching/taxi-data-product-delivery/SKILL.md").read_text()
    assert (
        text.split(" See [release checklist]")[0] + "\n"
        == (study.STUDY / "interventions/trace/SKILL.md").read_text()
    )


def test_not_possible_to_redirect_runner(monkeypatch):
    monkeypatch.setenv("TAXI_PORT", "9999")
    with pytest.raises(ValueError):
        client_settings()


def test_check_all_preflight_inputs():
    results = read_json(study.HELDOUT / "manifest.json")
    assert results["n"] == 4096 and len(results["datasets"]) == 24
    assert len({r["files"]["taxi_trips.parquet"]["sha256"] for r in results["datasets"]}) == 24


def test_resume_preserves_failed_first_and_uses_same_grader_feedback(tmp_path):
    folder = tmp_path / "runs/test"
    slot = study.schedule()[0]
    calls = []

    async def client(**kw):
        calls.append(kw["budget"])
        if len(calls) == 2:
            raise ConnectionError("transport interrupted")
        if len(calls) == 3:
            assert (kw["workspace"] / "verifier-findings-1.json").exists()
            assert (kw["workspace"] / "my-result.txt").read_text() == "first attempt"
        (kw["workspace"] / "my-result.txt").write_text("first attempt")
        kw["events_file"].write_text("{}\n")
        return 0, 1.3, Usage(20, 0, 9)

    with (
        patch.object(study, "invoke_codex", client),
        patch.object(
            study,
            "verify_candidate",
            side_effect=[
                {"accepted": False, "findings": [{"pass": False, "name": "no product"}]},
                {"accepted": True, "findings": []},
            ],
        ) as grader,
        patch.object(study.recheck, "check_candidate", return_value={"pass": False}),
    ):
        with pytest.raises(ConnectionError):
            asyncio.run(study.run_slot(slot, folder, "test"))
        record = asyncio.run(study.run_slot(slot, folder, "test"))
        assert [x["accepted"] for x in record["attempts"]] == [False, True]
        assert grader.call_count == 2
        assert calls == [300, 120, 120]
        with pytest.raises(FileExistsError):
            asyncio.run(study.run_slot(slot, folder, "test"))


def test_interrupted_grader_does_not_repeat_generation(tmp_path):
    slot = study.schedule()[0]
    folder = tmp_path / "runs/foo"

    async def client(**kw):
        kw["events_file"].write_text("{}\n")
        return 0, 1.0, Usage(21, 5, 8)

    with (
        patch.object(study, "invoke_codex", side_effect=client) as engine,
        patch.object(
            study,
            "verify_candidate",
            side_effect=[OSError("dbt missing"), {"accepted": True, "findings": []}],
        ),
        patch.object(study.recheck, "check_candidate", return_value={"pass": True}),
    ):
        with pytest.raises(OSError):
            asyncio.run(study.run_slot(slot, folder, "test"))
        restored = asyncio.run(study.run_slot(slot, folder, "test"))
        assert restored["accepted"] and engine.call_count == 1


@pytest.mark.parametrize("code", [0, 1, 124])
def test_no_generation_is_an_interruption_not_a_score(tmp_path, code):
    async def empty(**kw):
        kw["events_file"].write_text('{"type":"turn.started"}\n')
        return code, 1.0, Usage()

    with (
        patch.object(study, "invoke_codex", empty),
        pytest.raises(RuntimeError, match="No response"),
    ):
        asyncio.run(study.submit(study.schedule()[0], tmp_path, tmp_path, 1))
    assert not list(tmp_path.glob("*.result.json"))
