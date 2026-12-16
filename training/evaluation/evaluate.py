"""Run a new pair of CoSQL evaluations against an existing local 9B server."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sqlite3
import statistics
import sys
import time
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

if __package__:
    from . import holdout as data
else:
    import holdout as data

from lab.live import SQL_MODELS, LocalModel
from lab.sql import compare, extract

MODES = ("reference", "own")
SETTINGS = {
    "temperature": 0.0,
    "max_tokens": 512,
    "stream": False,
    "chat_template_kwargs": {"enable_thinking": False},
}


class Endpoint(LocalModel):
    """Use the packaged loopback transport. Keep truncation separate from parse errors."""

    def generate(self, messages):
        start = time.monotonic()
        response = self._request(
            "chat/completions",
            {
                "model": self.model,
                "messages": messages,
                **SETTINGS,
            },
        )
        ms = round(1000 * (time.monotonic() - start))
        data.require(response.get("model") == self.model, "Unexpected response model")
        try:
            (choice,) = response["choices"]
            message = choice["message"]
            finish = choice["finish_reason"]
            text = message.get("content")
            usage = response.get("usage") or {}
            counts = {key: usage.get(key) for key in ("prompt_tokens", "completion_tokens")}
        except (KeyError, TypeError, ValueError, AttributeError) as exc:
            raise ValueError("Invalid local completion envelope") from exc
        data.require(
            finish in ("stop", "length")
            and not message.get("tool_calls")
            and not message.get("function_call"),
            "Expected text only",
        )
        data.require(
            isinstance(text, str)
            and len(text) <= 24_000
            and all(t is None or type(t) is int and t >= 0 for t in counts.values()),
            "Invalid completion or token usage",
        )
        return {"text": text, "finish": finish, "ms": ms, **counts}


def grade(answer, brief, conn, key):
    expected, ref_error, ordered = key
    sql = parse_error = sql_error = actual = None
    generated_error = None if answer["finish"] == "stop" else "truncated"
    if not generated_error:
        try:
            sql = extract(answer["text"], brief=brief)
        except ValueError:
            parse_error = "invalid_format"
        else:
            actual, sql_error = data.execute(conn, sql)
            if sql_error == "multiple_statements":
                sql, parse_error, sql_error = None, sql_error, None
    # A missing answer key is unscorable. A bad prediction on a valid key is a miss.
    scores = {"value": None, "strict": None}
    if expected is not None:
        scores = (
            compare(actual, expected, ordered=ordered)
            if actual is not None
            else {"value": False, "strict": False}
        )
    return {
        "generated_sql": sql,
        "generation_error": generated_error,
        "parse_error": parse_error,
        "execution_error": sql_error,
        "reference_error": ref_error,
        "ordered": ordered,
        "reference_empty": None if expected is None else not expected["rows"],
        "returned_rows": None if actual is None else len(actual["rows"]),
        **scores,
    }


def dialogue(dialog, mode, arm, generate, conn, keys):
    """Only system/user text and preceding SQL cross the model boundary."""
    data.require(mode in MODES, "Unexpected history mode")
    history = [{"role": "system", "content": dialog.system}]
    missing = 0
    for i, question in enumerate(dialog.questions):
        uid = dialog.turn_id(i)
        history.append({"role": "user", "content": question})
        prompt = [dict(message) for message in history]
        prompt_hash = data.references.digest(prompt)
        answer = generate(prompt)
        result = grade(answer, arm == "brief", conn, keys[uid])
        yield {
            "new_evaluation": True,
            "arm": arm,
            "history": mode,
            "turn_id": uid,
            "dialog_id": dialog.uid,
            "database_id": dialog.database,
            "turn_index": i,
            "missing_prior_sql": missing,
            "prompt_sha256": prompt_hash,
            "reply_sha256": data.sha(answer["text"].encode()),
            **{
                name: answer[name]
                for name in ("finish", "ms", "prompt_tokens", "completion_tokens")
            },
            **result,
        }
        # Keep the original question sequence even after an unusable reply.
        # An empty assistant slot preserves role alternation without teacher rescue.
        previous = dialog.keys[i] if mode == "reference" else result["generated_sql"]
        missing += int(previous is None)
        history.append({"role": "assistant", "content": previous or ""})


def counts(rows):
    return {
        "turns": len(rows),
        "scorable": sum(r["reference_error"] is None for r in rows),
        "value_matches": sum(r["value"] is True for r in rows),
        "strict_matches": sum(r["strict"] is True for r in rows),
    }


def summarize(rows):
    groups = defaultdict(list)
    for row in rows:
        groups[row["dialog_id"]].append(row)
    elapsed = sorted(r["ms"] for r in rows)
    return {
        **counts(rows),
        "follow_ups": counts([r for r in rows if r["turn_index"] > 0]),
        "dialogs": {
            "total": len(groups),
            "fully_scorable": sum(
                all(r["reference_error"] is None for r in g) for g in groups.values()
            ),
            **{
                f"{k}_matches": sum(all(r[k] is True for r in g) for g in groups.values())
                for k in ("value", "strict")
            },
        },
        "empty_references": sum(r["reference_empty"] is True for r in rows),
        "turns_missing_prior_sql": sum(r["missing_prior_sql"] > 0 for r in rows),
        **{
            key + "s": dict(Counter(r[key] for r in rows if r[key]))
            for key in ("generation_error", "parse_error", "execution_error", "reference_error")
        },
        "latency_ms": {
            "median": statistics.median(elapsed),
            "p95": elapsed[math.ceil(0.95 * len(rows)) - 1],
        },
        **{
            key: sum(r[key] for r in rows) if all(r[key] is not None for r in rows) else None
            for key in ("prompt_tokens", "completion_tokens")
        },
    }


def paired(reference, own):
    outcomes = dict.fromkeys(("both", "reference_only", "own_only", "neither", "unscorable"), 0)
    for left, right in zip(reference, own, strict=True):
        data.require(
            left["turn_id"] == right["turn_id"]
            and left["reference_error"] == right["reference_error"],
            "Paired turn mismatch",
        )
        if left["turn_index"] == 0:
            data.require(left["prompt_sha256"] == right["prompt_sha256"], "First prompt differs")
        label = "unscorable"
        if not left["reference_error"]:
            label = ("neither", "own_only", "reference_only", "both")[
                2 * left["value"] + right["value"]
            ]
        outcomes[label] += 1
    return outcomes


def private_file(path):
    return open(path, "x", encoding="utf-8", opener=lambda name, flags: os.open(name, flags, 0o600))


def write_run(out, dialogs, dbs, keys, edition, arm, client, *, fixture=False):
    """Write progress incrementally. A complete run alone has a summary.json."""
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    data.require(not out.stat().st_mode & 0o077, "Choose a private Linux filesystem for --out")
    source = "scripted_cpu_fixture" if fixture else "loopback_http"
    metrics = {
        "new_evaluation": True,
        "source": source,
        "arm": arm,
        "model": client.model,
        "started_utc": datetime.now(timezone.utc).isoformat(),
        "sqlite": sqlite3.sqlite_version,
        "prepared_edition": edition,
        "split": data.HOLDOUT,
        "input_sha256": data.EXPECTED[edition][data.HOLDOUT],
        "archive_sha256": data.read("case_sources")["cosql_archive_sha256"],
        "settings": None if fixture else SETTINGS,
        "unscorable": [{"turn_id": uid, "reason": key[1]} for uid, key in keys.items() if key[1]],
        "result_files_sha256": {},
    }
    results = {}
    for mode in MODES:
        rows = []
        with private_file(out / (mode + ".jsonl")) as stream:
            for index, dialog in enumerate(dialogs, 1):
                for row in dialogue(dialog, mode, arm, client.generate, dbs[dialog.database], keys):
                    stream.write(
                        json.dumps({**row, "source": source, "model": client.model}) + "\n"
                    )
                    rows.append(row)
                stream.flush()
                if not fixture and index % 20 == 0:
                    print(f"{mode}: {index}/{len(dialogs)} dialogues", file=sys.stderr, flush=True)
        ids = data.references.digest([r["turn_id"] for r in rows])
        expected = data.read("sft")["endpoint_identity"]["reference"]["split_eval_turn_ids_sha256"]
        data.require(ids == expected, "Result IDs differ from the original holdout")
        metrics["turn_ids_sha256"] = ids
        filename = mode + ".jsonl"
        with (out / filename).open("rb") as stream:
            metrics["result_files_sha256"][filename] = hashlib.file_digest(
                stream, "sha256"
            ).hexdigest()
        metrics[mode] = summarize(rows)
        results[mode] = rows
    metrics["paired_values"] = paired(results["reference"], results["own"])
    metrics["finished_utc"] = datetime.now(timezone.utc).isoformat()
    with private_file(out / "summary.tmp") as stream:
        json.dump(metrics, stream, indent=2)
        stream.write("\n")
    (out / "summary.tmp").rename(out / "summary.json")
    return metrics


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--prepared", type=Path, required=True, help="Output of reproduction/prepare.py")
    p.add_argument("--archive", type=Path, required=True, help="Original CoSQL 1.0 ZIP")
    p.add_argument(
        "--out", type=Path, required=True, help="New private result directory outside the checkout"
    )
    p.add_argument("--arm", choices=("base", "direct", "brief"), required=True)
    p.add_argument(
        "--schema",
        choices=("historical", "fixed"),
        default="historical",
        help="Use fixed to include the repaired schema with base/direct prompts",
    )
    p.add_argument("--port", type=int, default=18135)
    p.add_argument("--model", help="Exact name advertised by the local server")
    p.add_argument("--timeout", type=float, default=180)
    args = p.parse_args()
    try:
        root = Path(__file__).resolve().parents[2]
        data.require(
            not args.out.resolve().is_relative_to(root),
            "Save private results outside this checkout",
        )
        data.require(not args.out.exists(), "Use a fresh --out directory")
        edition = (
            "brief" if args.arm == "brief" else "fixed" if args.schema == "fixed" else "direct"
        )
        client = Endpoint(args.port, args.model or SQL_MODELS[args.arm], args.timeout)
        data.limit_heap()
        dialogs = data.load_dialogs(args.prepared, edition)
        with data.databases(args.archive) as dbs:
            keys = data.answer_keys(dialogs, dbs)
            client.check()
            print(
                json.dumps(
                    write_run(args.out, dialogs, dbs, keys, edition, args.arm, client), indent=2
                )
            )
    except (ValueError, KeyError, OSError, sqlite3.Error, zipfile.BadZipFile) as exc:
        p.exit(1, f"Evaluation stopped. {exc}\n")


if __name__ == "__main__":
    main()
