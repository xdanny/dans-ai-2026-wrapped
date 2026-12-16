"""Audit public inputs and reproduce the compact score data without model weights.

By default, compare against data/*.json. Use --online for pinned public files, or
--sql and --loop for local copies of the two published source trees. Never saves
source logs, trajectories, machine paths or raw model-request payloads.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from lab import DATA, read  # noqa: E402
from lab.outcomes import binary, summarize  # noqa: E402

REPOS = {
    "sql": ("xdanny/multiturn-sql-finetuning", "c66e9708b7cdce6f5804b76ab37a008487d95621"),
    "loop": ("xdanny/qwen4-looped-pi", "320add0988d36d42b5d6d4289031f602258acd20"),
}
SPLITS = {
    "selection": ("external_dev_24", "phase1_baseline_ext24_off", "phase4b_ext24_lp0001_t4"),
    "gate": ("external_gate_16", "phase4c_gate16_B0_t1", "phase4c_gate16_lp0001_t4"),
    "deep": ("deepswe_113", "phase5_deepswe113_B_off", "phase5_deepswe113_LP_u01_t4"),
}
EMPTY_PATCH = hashlib.sha256(b"").hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def take(d, *keys):
    return {k: d[k] for k in keys}


class Sources:
    def __init__(self, args):
        self.roots = {"sql": args.sql, "loop": args.loop}
        self.online = args.online
        self.catalog = {
            k: {"repo": repo, "revision": sha, "files": {}} for k, (repo, sha) in REPOS.items()
        }

    def get(self, project, name):
        repo, sha = REPOS[project]
        if self.online:
            url = f"https://raw.githubusercontent.com/{repo}/{sha}/{name}"
            with urllib.request.urlopen(url, timeout=60) as response:
                raw = response.read(25_000_001)
            require(len(raw) <= 25_000_000, "Unexpectedly large public file")
        else:
            raw = (self.roots[project] / name).read_bytes()
        self.catalog[project]["files"][name] = hashlib.sha256(raw).hexdigest()
        return json.loads(raw) if name.endswith((".json", ".jsonl")) else raw.decode()

    def sql(self, name):
        return self.get("sql", f"docs/training_runs/{name}.json")

    def loop(self, name):
        return self.get("loop", f"docs/results/{name}.json")


def score(name, d, n, dialogs, prefix=""):
    """Recover counts only when the published rate implies a unique integer."""
    item = {"name": name}
    for key, suffix in [
        ("value", "value_execution_accuracy"),
        ("strict", "strict_execution_accuracy"),
        ("syntax", "syntax_accuracy"),
        ("whole", "interaction_match_rate"),
    ]:
        rate = d.get(prefix + suffix)
        if rate is None:
            continue
        count = rate * (dialogs if key == "whole" else n)
        require(abs(count - round(count)) < 1e-8, f"Unexpected rounding in {name}")
        item[key] = round(count)
    latency = d.get(prefix + "mean_latency_ms", d.get(prefix + "mean_generation_latency_ms"))
    if latency is not None:
        item["ms"] = round(latency, 3)
    return item


def sql_data(src):
    train = src.sql("direct_sql_full_lora_20260531")
    brief = src.sql("structured_brief_full_20260602")
    compare = src.sql("structured_brief_clean_holdout_comparison_20260602")["comparison"]
    eval_run = src.sql("direct_sql_full_eval_20260531")
    direct = eval_run["result_manifests"]
    recover = src.sql("generated_history_recovery_clean_holdout_comparison_20260603")
    transfer = src.sql("hosted_transfer_openrouter_sonnet_4_6_20260603")
    context = [
        src.sql("semantic_context_transfer_" + key + "_local_20260604")
        for key in ("raw_qwen", "structured_brief")
    ]
    preliminary = src.sql("structured_brief_train_data_path_20260602")["generated_manifest"]
    src.sql("semantic_context_transfer_cp10_limit12_preflight_20260604")
    src.sql("gpu_finetuning_evidence")
    semantic = src.sql("semantic_value_pruned_full_20260602")
    dsl = src.sql("metric_dsl_clean_holdout_comparison_20260602")
    for name in ("behavior_recovery", "behavior_recovery_direct_sql"):
        example = src.get("sql", "docs/data_artifacts/" + name + "_training_rows.jsonl")
        require(
            example["messages"][-1]["content"] == read("cases")["repair"]["turns"][0]["reference"],
            "Unexpected repair training target",
        )
    for path in [
        "eval/run_eval.py",
        "eval/result_compare.py",
        "eval/ragas_metrics.py",
        "serve/serve_vllm.sh",
        "configs/direct_sql_full_non_oracle.yaml",
    ]:
        src.get("sql", path)
    cases = read("cases")["repair"]
    for entry in cases["variants"]:
        sample = src.sql(entry["run"])[entry["field"]][0]
        require(entry["generated"] == sample["generated_sql"], "Changed repair output")
        for key in ("value", "strict"):
            require(entry["result"][key] == sample[key + "_execution_score"], "Scorer mismatch")
        prompt = entry["prompt"]
        raw = src.get("sql", "docs/data_artifacts/" + prompt + "_rollout_inputs.jsonl")
        require(raw["messages"][:-1] == cases["prompts"][prompt], "Repair prompt mismatch")
        require(
            raw["messages"][-1]["content"] == cases["turns"][0]["reference"], "Reference mismatch"
        )
    metrics = brief["metrics"]
    require(compare["comparable_turns"] == metrics["comparable_turns"] == 680, "Unpaired SQL rows")
    require("reference_sql" in compare["row_identity_fields"], "Unexpected matching policy")
    require(
        transfer["local_same_row_identity_verified"]
        and transfer["comparable_row_count"] == recover["comparable_row_count"] == 43,
        "Unexpected transfer population",
    )
    for key in ("value_execution_accuracy", "strict_execution_accuracy"):
        require(
            direct["lora_clean_holdout"][key]
            == compare["direct_sql_control"][key]
            == metrics["direct_sql_" + key],
            "Published direct counts disagree",
        )
        require(
            metrics["structured_brief_" + key] == compare["structured_brief"][key],
            "Published brief counts disagree",
        )
        require(
            transfer["local_" + key] == recover["behavior_recovery_" + key], "Recovery mismatch"
        )
    panels = {}
    identity = {}
    for panel, source, n, dialogs in [
        ("reference", "clean_holdout", 680, 193),
        ("generated", "generated_history_rollout", 680, 193),
        ("proxy", "proxy_dev_seen", 327, 100),
    ]:
        rows = []
        for fmt, name in [("base", "Base 9B"), ("lora", "Direct SQL")]:
            result = direct[fmt + "_" + source]
            require(result["row_count"] == n, "Unexpected SQL denominator")
            if panel != "generated":
                ids = take(result, "split_row_ids_sha256", "split_eval_turn_ids_sha256")
                require(identity.setdefault(panel, ids) == ids, "Mismatched baseline SQL IDs")
            rows.append(score(name, result, n, dialogs))
        panels[panel] = {"turns": n, "dialogs": dialogs, "rows": rows}
    panels["reference"]["rows"].append(score("Brief → SQL", metrics, 680, 193, "structured_brief_"))
    panels["recovery"] = {
        "turns": 43,
        "dialogs": 12,
        "rows": [
            score("Base 9B", transfer, 43, 12, "local_base_qwen_"),
            score("Direct · 5 steps", recover, 43, 12, "direct_sql_"),
            score("Repair · 5 steps", recover, 43, 12, "behavior_recovery_"),
            score("Sonnet 4.6", transfer, 43, 12, "hosted_"),
        ],
    }
    rows = []
    for model, result in zip(("Base", "Brief"), context, strict=True):
        require((result["row_count"], result["dialog_count"]) == (43, 12), "Unexpected CP10 counts")
        for suffix, key in [("schema", "normal_context"), ("enhanced", "semantic_context")]:
            require(
                result[key]["input_sha256"] == context[0][key]["input_sha256"], "Input mismatch"
            )
            rows.append(score(model + " · " + suffix, result[key], 43, 12))
    panels["context"] = {"turns": 43, "dialogs": 12, "rows": rows}
    return {
        "panels": panels,
        "pruned": {
            "model": semantic["inputs"]["model_name"],
            "n": 680,
            "direct": score("Direct prompt", semantic["metrics"], 680, 193, "direct_"),
            "augmented": score("Value retrieval", semantic["metrics"], 680, 193, "semantic_"),
            "flips": take(
                semantic["paired_flip_analysis"],
                "direct_only_value_correct",
                "semantic_only_value_correct",
            ),
        },
        "dsl": take(
            dsl,
            "comparable_row_count",
            "direct_sql_model_name",
            "metric_dsl_model_name",
            "metric_dsl_parse_rate",
            "metric_dsl_compile_rate",
            "direct_sql_value_execution_accuracy",
            "metric_dsl_value_execution_accuracy",
        ),
        "endpoint_identity": identity,
        "direct_result_hashes": {
            k: take(v, "output_sha256", "manifest_sha256") for k, v in direct.items()
        },
        "error_counts": eval_run["failure_analysis"]["primary_error_counts"],
        "brief_preflight": take(
            preliminary,
            "input_sha256",
            "output_sha256",
            "dialog_count",
            "database_count",
            "row_count",
        ),
        "direct": take(
            train["training"],
            "global_step",
            "final_epoch",
            "train_loss",
            "logged_train_runtime_seconds",
            "eval_loss",
        ),
        "brief": brief["training"],
        "brief_tokens": metrics["structured_brief_mean_completion_tokens"],
        "direct_inputs": {k: v["manifest_sha256"] for k, v in train["input_artifacts"].items()},
        "brief_inputs": {k: v["sha256"] for k, v in brief["input_artifacts"].items()},
        "weights": {
            "direct": take(
                train["output_artifacts"],
                "final_adapter_sha256",
                "final_adapter_config_sha256",
                "final_output_dir",
            ),
            "brief": brief["model_artifact"],
        },
    }


def compact(task):
    return {
        **take(task, "reward", "classification"),
        **{k: task.get(k) for k in ("turns", "primitive_ops", "output_tokens")},
        "patch": task["patch_sha256"] != EMPTY_PATCH if task.get("patch_sha256") else None,
    }


def loop_data(src):
    protocol = src.get("loop", "configs/eval_protocol.json")
    freeze = src.loop("frozen_winner_manifest")
    history = src.loop("rlvr_v42_iterations_history")
    for path in [
        "src/qwen4_looped_pi/eval_runner.py",
        "src/qwen4_looped_pi/training_rlvr.py",
    ]:
        src.get("loop", path)
    data = {
        "protocol": take(
            protocol,
            "dataset",
            "revision",
            "rendered_revision",
            "deepswe_revision",
            "train_family_count",
            "bootstrap_seed",
            "bootstrap_resamples",
        ),
        "pool_count": len(protocol["train_pool"]),
        "freeze": take(
            freeze,
            "winning_arm",
            "frozen_at_utc",
            "loop_adapter_sha256",
            "pi_adapter_sha256",
            "inference_overrides",
            "ext24_ablation_scoreboard",
        ),
        "updates": [],
        "panels": {},
    }
    # The log reports these speeds in prose. No raw timing trace is packaged.
    log_path = "docs/LEARNING_LOG.md"
    log = src.get("loop", log_path)
    number, entry = next(
        (i, line) for i, line in enumerate(log.splitlines(), 1) if "Engine unlock on vLLM" in line
    )
    speeds = re.findall(r"T=(\d+)(?: \([^)]*\))? at ([\d.]+) tok/s", entry.replace(chr(96), ""))
    require(
        "A100-80GB" in entry and "RTX PRO 6000 Blackwell 96 GB" in entry,
        "Unexpected decode hardware",
    )
    require(sorted(k for k, _ in speeds) == ["1", "3", "4", "5"], "Missing reported speed")
    data["reported_decode"] = {
        "source": f"{log_path}#L{number}",
        "tokens_per_second": {k: float(v) for k, v in sorted(speeds)},
        "device": {
            k: "A100 80 GB" if k == "3" else "RTX PRO 6000 Blackwell 96 GB"
            for k, _ in sorted(speeds)
        },
    }
    data["warmup"] = {}
    for key in ("spec", "1b"):
        log = src.get("loop", "logs/colab/stage1_v42_" + key + ".log")
        tail = json.loads(log.splitlines()[-1])
        data["warmup"][key] = {
            **take(tail, "steps", "pi_steps", "ce_windows", "dev_windows"),
            **take(tail["carry"], "scored_tokens", "nll_t3", "gate_passed", "carry_gain_t3"),
        }
    for h in history:
        u = h["update_stats"]
        b = h["block_stats"]
        require(
            u["groups"] == b["selected_groups"] and u["attempts"] == 4 * u["groups"],
            "Unexpected update grouping",
        )
        data["updates"].append(
            {
                **take(h, "iteration", "pi_lr", "loop_lr"),
                **take(
                    b,
                    "tasks_attempted",
                    "completed_groups",
                    "mixed_groups",
                    "all_solved_groups",
                    "all_failed_groups",
                ),
                **take(
                    u,
                    "optimizer_steps",
                    "step",
                    "groups",
                    "attempts",
                    "solves",
                    "mean_kl",
                    "mean_prog_gain_rl",
                    "kl_beta",
                    "grad_norm",
                    "v42b_shaping",
                    "lam_prog_rl",
                    "clip_bounds",
                    "shaping_only_zero_groups",
                ),
                "dev8": h["eval_ext8"]["solves"] if h["eval_ext8"] else None,
            }
        )
    for name in ["lp0001_d1_t4", "lp0001_t3", "lp0001_t5", "p0_t1", "s1a_t4"]:
        arm = src.loop("phase4b_ext24_" + name)
        recorded = freeze["ext24_ablation_scoreboard"][arm["arm"]]
        require(
            (arm["solves"], arm["n_tasks"]) == (recorded["solves"], recorded["n"]),
            "Scoreboard drift",
        )
    for label, (split, stock_name, loop_name) in SPLITS.items():
        a, b = src.loop(stock_name), src.loop(loop_name)
        ids = {x["task_id"] for x in protocol[split]}
        require(ids == set(a["tasks"]) == set(b["tasks"]), "Roster mismatch")
        tasks = []
        for row in protocol[split]:
            uid = row["task_id"]
            x, y = a["tasks"][uid], b["tasks"][uid]
            if binary(x) is not None and binary(y) is not None:
                for field in ("base_commit", "image", "sampling", "seed", "budget", "effort"):
                    require(x[field] == y[field], "Mismatched paired run settings")
                require(x["seed"] == 42 and x["effort"] == "off", "Changed sampling regime")
                for key in ("budget", "sampling"):
                    require(data.setdefault(key, x[key]) == x[key], "Unexpected regime change")
            tasks.append(
                {
                    "id": uid,
                    **take(row, "repo", "language", "family"),
                    "stock": compact(x),
                    "loop": compact(y),
                    "earlier_panel": uid in protocol["deepswe_panel_24"],
                }
            )
        summary = summarize(tasks)
        require(
            (summary["stock"], summary["loop"]) == (a["solves"], b["solves"]),
            "A published solve is missing from complete pairs",
        )
        data["panels"][label] = {
            "files": [stock_name, loop_name],
            "models": [a["model"], b["model"]],
            "summary": summary,
            "tasks": tasks,
        }
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--online", action="store_true", help="Read pinned GitHub sources")
    parser.add_argument("--sql", type=Path)
    parser.add_argument("--loop", type=Path)
    parser.add_argument("--write", action="store_true", help="Regenerate derived JSON")
    args = parser.parse_args()
    if not args.online and not (args.sql and args.loop):
        parser.error("Choose --online or specify both --sql and --loop.")
    src = Sources(args)
    files = {"sft": sql_data(src), "loop": loop_data(src), "sources": src.catalog}
    for name, result in files.items():
        if args.write:
            (DATA / (name + ".json")).write_text(
                json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
            )
        else:
            require(read(name) == result, "Source audit failed for " + name)
        print(name, "written" if args.write else "verified")


if __name__ == "__main__":
    main()
