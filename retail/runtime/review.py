"""Blind checks on ten first attempts, using Quail AI.MAP and native Splash.

From the research checkout, run
python3 -B native/runtime.py review vendor/quail-mlx/.venv-splash/bin/python \
    -B -m retail.runtime.review RUNS --out REVIEWS.json
Add --plan-only to inspect the route without loading a model. Use --verify
with the same inputs to recheck the saved anchors and digests offline.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
from collections import Counter
from dataclasses import replace
from pathlib import Path

from native import runtime
from pipeline import review_traces as trace

NAMES = tuple(f"sol-{i:02}" for i in range(1, 11))
PROFILE = "qwen4-35b-oq6e-mtp"
DEVICE = "apple-m5-pro-64gb"
PREFIX = (
    "<|im_start|>system\nReasoning effort is set to xhigh.<|im_end|>\n"
    "<|im_start|>system\nYou are an expert at text analysis. Return only the requested "
    "answer in plain text, without a heading, formatting, or explanation.<|im_end|>\n"
    "<|im_start|>user\nDOCUMENT:\n"
)
SUFFIX = "<|im_end|>\n<|im_start|>assistant\n<think>"
BUDGETS = (8192, 16384)


def project(path):
    if path.is_symlink() or path.parent.is_symlink() or not path.is_file():
        raise ValueError("Expected a regular teacher event file")
    rows, lines = [], []
    with path.open(encoding="utf-8") as events:
        for line, raw in enumerate(events, 1):
            if not raw.strip():
                continue
            event = json.loads(raw)
            item = event.get("item") or {}
            if (
                event.get("type") != "item.completed"
                or item.get("type") != "command_execution"
            ):
                continue
            command = item["command"]
            output = item.get("aggregated_output") or ""
            if re.search(
                r"verifier-findings|\.verification\.json", command, re.IGNORECASE
            ):
                output = ""
            rows.append(
                {
                    "anchor": f"A1C{len(rows)}",
                    "attempt": 1,
                    "command": len(rows),
                    "exit": item.get("exit_code"),
                    "mentions": trace.matches(command, trace.MENTIONS),
                    "signals": trace.matches(output, trace.SIGNALS),
                }
            )
            lines.append(line)
    if not rows:
        raise ValueError("A teacher has no completed commands")
    trace.validate_rows(rows)
    return rows, lines


def instruction(retry):
    return trace.INSTRUCTION + (
        ' Copy an existing anchor as a string. Return exactly "anchor", "category", '
        'and "recommendation" as a JSON object. No other keys or markdown.'
        if retry
        else ""
    )


def prompt(rows, retry):
    return PREFIX + trace.canonical(rows) + "\n\n" + instruction(retry) + SUFFIX


def receipt(task, answer, retry):
    rows, lines = task
    note = trace.parse_note(answer, rows)
    if re.search(
        r"[<>@/\\]|[A-Za-z0-9_-]{32,}|\b(?:sol[-_ ]?\d+|A\d+C\d+|item_\d+|"
        r"sk-|gh[pousr]_|github_pat_|api[-_ ]?key|token\s*[:=]|bearer\s+|password|secret)",
        note["recommendation"],
        re.IGNORECASE,
    ):
        raise ValueError("Unexpected identity or sensitive text in note")
    record = {
        **note,
        "line": lines[note["command"]],
        "projectionSha256": trace.digest(rows),
        "audit": {
            "backend": "splash",
            "quail": runtime.LOCK["quail"],
            "splash": runtime.LOCK["version"],
            "model": runtime.LOCK["model"],
            "effort": "xhigh",
            "context": 500000,
            "maxOutputTokens": BUDGETS[retry],
            "promptSha256": hashlib.sha256(prompt(rows, retry).encode()).hexdigest(),
        },
    }
    return {**record, "reviewSha256": trace.digest(record)}


def verify(book, cases, *, complete=True):
    if (
        not isinstance(book, dict)
        or set(book) - set(cases)
        or (complete and set(book) != set(cases))
    ):
        raise ValueError("Unexpected review roster")
    for name, saved in book.items():
        note = {k: saved[k] for k in ("category", "recommendation", "anchor")}
        retry = BUDGETS.index(saved["audit"]["maxOutputTokens"])
        if trace.canonical(saved) != trace.canonical(
            receipt(cases[name], trace.canonical(note), retry)
        ):
            raise ValueError("Review or projection changed")


def guard(client, expected):
    # The pinned Quail mapper appends ANSWER: even after the assistant opener.
    # Remove that one cue before Splash constructs the wire frame and computes
    # its fingerprint. No request may leave with a closed thinking block.
    submit = client._submit
    cue = tuple(client.tokenizer.encode("ANSWER:"))

    def checked(item, *args, **kwargs):
        if not cue or item.prompt[-len(cue) :] != cue:
            raise ValueError("Quail response cue changed")
        tokens = item.prompt[: -len(cue)]
        decoded = client.tokenizer.decode(tokens).decode("utf-8")
        if expected[decoded] < 1:
            raise ValueError("Unrecognized native xhigh request")
        expected[decoded] -= 1
        return submit(replace(item, prompt=tokens), *args, **kwargs)

    client._submit = checked


def session(expected):
    import quail

    if runtime.QUAIL.resolve() not in Path(quail.__file__).resolve().parents:
        raise ValueError("Use the pinned Quail submodule")
    model = runtime.check()
    if (
        Path(os.environ["QUAIL_SPLASH_MODEL_DIR"]).resolve() != model.resolve()
        or Path(os.environ["QUAIL_SPLASH_ROOT"]).resolve() != runtime.SPLASH.resolve()
    ):
        raise ValueError("Use native/runtime.py review to select Splash and Qwen4")
    os.environ["QUAIL_SPLASH_MAX_CONTEXT"] = "500000"
    registry = quail.ExtensionRegistry.with_built_ins()
    spec = replace(
        registry.model(PROFILE),
        name=PROFILE + "-xhigh",
        turn_prefix=PREFIX.removesuffix("DOCUMENT:\n"),
        turn_suffix=SUFFIX,
    )
    registry.register_model(spec)
    # This engine belongs to this registry only. Skip the two one-token warmups.
    engine = registry.backend("splash").engine
    boot = engine.boot

    def checked_boot(model, allowed_ids, **kwargs):
        settings, stats = boot(model, [], **kwargs)
        guard(settings["client"], expected)
        return settings, stats

    engine.boot = checked_boot
    config = quail.EngineConfig(model=spec.name, device=DEVICE, backend="splash")
    return quail.Session(config, registry=registry)


def review(cases, out, *, plan_only=False):
    import pyarrow as pa

    book = {} if plan_only or not out.exists() else json.loads(out.read_bytes())
    verify(book, cases, complete=False)
    if len(book) == len(cases):
        return
    expected = Counter()
    with session(expected) as engine:
        for retry, limit in enumerate(BUDGETS):
            pending = [name for name in cases if name not in book]
            records = [
                {
                    "row_key": str(i),
                    "document": trace.canonical(cases[name][0]),
                    "reviewable": True,
                }
                for i, name in enumerate(pending)
            ]
            expected.update(prompt(cases[name][0], retry) for name in pending)
            table = f"traces{retry}"
            engine.register(table, pa.Table.from_pylist(records), id_col="row_key")
            text = instruction(retry).replace("'", "''")
            query = engine.sql(
                f"SELECT t.row_key, AI.MAP(t.document, '{text}', {limit}) AS note "
                f"FROM {table} t WHERE t.reviewable"
            )
            plan = query.plan()
            if plan.backend != "splash" or plan.model != PROFILE + "-xhigh":
                raise ValueError("Unexpected physical plan")
            if plan_only:
                print(
                    f"Planned {len(records)} projections at xhigh through Quail AI.MAP"
                )
                return
            result = query.run()
            answers = result.collect().rename_columns(["row_key", "note"]).to_pylist()
            if (
                result.report["backend"] != "splash"
                or result.report["backend_metrics"]["requests"] != len(pending)
                or len(answers) != len(pending)
                or any(expected.values())
                or {r["row_key"] for r in answers} != {r["row_key"] for r in records}
            ):
                raise ValueError(
                    "Review row identities or checked request counts differ"
                )
            for row in answers:
                name = pending[int(row["row_key"])]
                # Persist only a validated final answer, never model reasoning.
                _, closed, answer = row["note"].rpartition("</think>")
                if not closed:
                    continue
                try:
                    book[name] = receipt(cases[name], answer, retry)
                except ValueError:
                    continue
            trace.checkpoint(out, book)
            print(f"{len(book)} of {len(cases)} anchored notes verified", flush=True)
            if len(book) == len(cases):
                break
    verify(book, cases)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runs", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--plan-only", action="store_true")
    mode.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    cases = {k: project(args.runs / k / "events.jsonl") for k in NAMES}
    if args.verify:
        verify(json.loads(args.out.read_bytes()), cases)
        print(f"Verified {len(cases)} blind trace annotations")
    else:
        review(cases, args.out, plan_only=args.plan_only)


if __name__ == "__main__":
    main()
