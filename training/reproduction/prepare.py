# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = [
#   "datasets==5.2.0", "huggingface-hub==2.7.0", "numpy==2.5.5", "openai==3.69.1",
#   "pandas==3.1.2", "pyyaml==6.0.5", "sqlglot==30.8.0",
# ]
# ///
"""Rebuild the four historical data paths on CPU. This tool cannot launch training."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sqlite3
import subprocess
import sys
import urllib.request
import zipfile
from contextlib import closing
from pathlib import Path

HERE = Path(__file__).resolve().parent
TRAIN = "cosql_train_v1"
PROXY = "cosql_dev_100_proxy_seen_v1"
HOLDOUT = "cosql_dev_clean_holdout_v1"
SPLITS = {
    TRAIN: ("train", 2159, 7343),
    PROXY: ("proxy_dev_seen", 100, 327),
    HOLDOUT: ("clean_local_holdout", 193, 680),
}
PREP = Path("data/processed/direct_sql_full")
BRIEF = Path("outputs/experiments/structured_brief_sql")
CONFIG = "configs/direct_sql_full_non_oracle.yaml"


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


PINS = load(HERE / "sources.json")
EXPECTED = load(HERE / "inputs.json")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def copy_verified(raw, expected, dest):
    require(sha(raw) == expected, f"Source hash mismatch for {dest.name}")
    dest.parent.mkdir(exist_ok=True, parents=True)
    with dest.open("xb") as writer:
        writer.write(raw)


def unpack(archive, target):
    """Read three known files by name. Ignore all other archive members."""
    with zipfile.ZipFile(archive) as z:
        for name, digest in EXPECTED["raw"].items():
            entry = "cosql_dataset/" + name
            require(z.getinfo(entry).file_size < 40_000_000, "Unexpected input size")
            copy_verified(z.read(entry), digest, target / "data/raw" / entry)
    for edition, source in PINS.items():
        for name, spec in source["files"].items():
            copy_verified(
                (HERE / spec["file"]).read_bytes(), spec["sha256"], target / edition / name
            )


def recorded_root():
    # The original manifest's hash includes the argument string for --source-root.
    # Read that one argument from its published run card. Never write or print it.
    rev = PINS["fixed"]["commit"]
    url = (
        "https://raw.githubusercontent.com/xdanny/multiturn-sql-finetuning/"
        f"{rev}/docs/training_runs/planner_schema_context_repair_20260531.json"
    )
    with urllib.request.urlopen(url, timeout=30) as f:
        raw = f.read(500_000)
    require(sha(raw) == EXPECTED["context_repair_file_sha256"], "Unexpected repair run card")
    argv = json.loads(raw)["prepared_command"]
    return argv[argv.index("--source-root") + 1]


def recorded_hash(manifest, root):
    data = {**manifest, "command": list(manifest["command"])}
    i = data["command"].index("--source-root") + 1
    data["command"][i] = root
    return sha((json.dumps(data, sort_keys=True, indent=2) + "\n").encode())


def run(cwd, module, *args):
    if module == "train.finetune":
        require("--validate-data-only" in args, "Only CPU data checks are allowed")
    elif module not in {"data.prepare_split", "data.structured_brief_training_rows"}:
        raise ValueError("Unknown preparation step")
    env = {
        **os.environ,
        "PYTHONPATH": str(cwd),
        "PYTHONDONTWRITEBYTECODE": "1",
        "HF_HUB_OFFLINE": "1",
        "HF_DATASETS_OFFLINE": "1",
        "CUDA_VISIBLE_DEVICES": "",
        "WANDB_DISABLED": "true",
    }
    subprocess.run([sys.executable, "-B", "-m", module, *args], cwd=cwd, env=env, check=True)


def rows(path):
    with path.open(encoding="utf-8") as f:
        for row in f:
            yield json.loads(row)


def validate_file(edition, split, source):
    with source.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    require(digest == EXPECTED[edition][split], f"JSONL mismatch for {edition} / {split}")
    return digest


def prepare_dialogues(work, edition, root):
    cwd = work / edition
    checks = {}
    saved = load(HERE.parent / "data/sft.json")["direct_inputs"]
    for split, (role, n, turns) in SPLITS.items():
        path = PREP / (split + ".jsonl")
        manifest = PREP / (split + ".manifest.json")
        # Intentionally keep raw inputs one directory ABOVE each source root.
        # This is what exposes the old tables-path lookup in the direct control.
        run(
            cwd,
            "data.prepare_split",
            "--split-id",
            split,
            "--output",
            path,
            "--manifest-output",
            manifest,
            "--source-root",
            "..",
        )
        meta = load(cwd / manifest)
        digest = validate_file(edition, split, cwd / path)
        require(
            meta["output_sha256"] == digest
            and meta["row_count"] == n
            and meta["assistant_turn_count"] == turns,
            "Unexpected prepared population",
        )
        context = 0
        for row in rows(cwd / path):
            require(
                row["split_role"] == role
                and not row["uses_oracle_planning_hints"]
                and not row["semantic_context_pruned_by_oracle_labels"],
                "Invalid data boundary",
            )
            context += "Schema/context:" in row["messages"][1]["content"]
        require(context == (0 if edition == "direct" else n), "Unexpected schema coverage")
        checks[split] = {"jsonl": digest, "dialogs": n, "turns": turns, "schema_dialogs": context}
        if edition == "direct" and root is not None:
            original = recorded_hash(meta, root)
            require(original == saved[role], "Historical direct manifest did not match")
            checks[split]["original_manifest"] = original
    return checks


def prepare_briefs(work, edition):
    cwd = work / edition
    checks = {}
    for split in EXPECTED[edition]:
        start = Path("../fixed") / PREP / (split + ".jsonl")
        output = BRIEF / (split + ".structured_brief.jsonl")
        manifest = BRIEF / (split + ".structured_brief.manifest.json")
        options = ["--mode", "eval"] if split == HOLDOUT else []
        run(
            cwd,
            "data.structured_brief_training_rows",
            "--input",
            start,
            "--output",
            output,
            "--manifest-output",
            manifest,
            *options,
        )
        meta = load(cwd / manifest)
        digest = validate_file(edition, split, cwd / output)
        require(
            meta["output_sha256"] == digest
            and meta["input_sha256"] == EXPECTED["fixed"][split]
            and meta["reference_sql_visible_to_model_prompt"] is False
            and meta["scorer_labels_visible_to_model_prompt"] is False
            and meta["split_roles"] == {SPLITS[split][0]: 7343 if split == TRAIN else 193},
            "Brief input or label boundary mismatch",
        )
        checks[split] = {"jsonl": digest, "rows": meta["row_count"]}
    return checks


def check_targets(work):
    path = BRIEF / (TRAIN + ".structured_brief.jsonl")
    labels = rows(work / "preflight" / path)
    rebuilt = rows(work / "brief" / path)
    count = 0
    for old, new in zip(labels, rebuilt, strict=True):
        messages = new["messages"]
        require(
            old["messages"][1:] == messages[1:] and old["id"] == new["id"],
            "Training target changed between formatters",
        )
        require(
            messages[0]["role"] == "system"
            and messages[-2]["role"] == "user"
            and messages[-1]["role"] == "assistant"
            and messages[-1]["content"].startswith("QUERY_BRIEF:")
            and "\nSQL:\n" in messages[-1]["content"]
            and new["split_role"] == "train"
            and new["reference_sql_visible_to_model_prompt"] is False
            and new["scorer_labels_visible_to_model_prompt"] is False,
            "Invalid assistant target or split",
        )
        count += 1
    require(count == 7343, "Missing targets")
    return count


def check_holdout(work):
    """Match ordered endpoint IDs and every reference across the reconstructed arms."""
    direct = work / "direct" / PREP
    fixed = work / "fixed" / PREP
    brief = work / "brief" / BRIEF / (HOLDOUT + ".structured_brief.jsonl")
    published = load(HERE.parent / "data/sft.json")["endpoint_identity"]

    def roster(path):
        result = []
        for record in rows(path):
            identity = tuple(
                record[k] for k in ("split_id", "split_role", "split_row_id", "database_id")
            )
            references = [m["content"] for m in record["messages"] if m["role"] == "assistant"]
            for index, sql in enumerate(references):
                result.append((*identity, index, sql))
        return result

    def digest(values):
        return sha(json.dumps(values, sort_keys=True, separators=(",", ":")).encode())

    checks = {}
    for split, panel in [(PROXY, "proxy"), (HOLDOUT, "reference")]:
        name = split + ".jsonl"
        items = roster(direct / name)
        require(items == roster(fixed / name), "Context repair changed the SQL targets")
        if split == HOLDOUT:
            require(items == roster(brief), "Brief targets differ on the holdout")
        ids = list(dict.fromkeys(t[2] for t in items))
        turn_ids = [f"{t[2]}:{t[4]}" for t in items]
        require(len(set(turn_ids)) == len(turn_ids), "Duplicate turn IDs")
        require(digest(ids) == published[panel]["split_row_ids_sha256"], "Dialogue IDs changed")
        require(
            digest(turn_ids) == published[panel]["split_eval_turn_ids_sha256"], "Turn IDs changed"
        )
        checks[panel] = {
            "dialogs": len(ids),
            "turns": len(items),
            "databases": len({t[3] for t in items}),
            "references_sha256": digest(items),
        }
    return checks


def check_cases(work, archive):
    """Compare the public training labels, prompts and full-source SQLite results."""
    cases = load(HERE.parent / "data/cases.json")
    catalog = load(HERE.parent / "data/case_sources.json")
    brief_path = work / "brief" / BRIEF / (TRAIN + ".structured_brief.jsonl")
    case = cases["swimming"]
    labels = [r for r in rows(brief_path) if r["split_row_id"] == case["id"]]
    require([r["id"] for r in labels] == catalog["swimming"]["turn_ids"], "Swimmer ID mismatch")
    require(
        [r["messages"][-1]["content"] for r in labels] == [t["target"] for t in case["turns"]],
        "Swimmer labels changed",
    )
    count = 0
    for name, split, db_id in [("swimming", TRAIN, "swimming"), ("pets", PROXY, "pets_1")]:
        case = cases[name]
        prepared = work / "fixed" / PREP / (split + ".jsonl")
        messages = next(
            row["messages"] for row in rows(prepared) if row["split_row_id"] == case["id"]
        )
        require(len(messages) == 1 + 2 * len(case["turns"]), "Lost dialogue turns")
        filename = db_id + ".sqlite"
        entry = "cosql_dataset/database/" + db_id + "/" + filename
        with zipfile.ZipFile(archive) as z:
            require(z.getinfo(entry).file_size < 1_000_000, "Unexpected database size")
            raw = z.read(entry)
        require(
            sha(raw) == catalog["original_databases_sha256"][filename], "CoSQL database mismatch"
        )
        with closing(sqlite3.connect(":memory:")) as db:
            db.deserialize(raw)
            db.execute("PRAGMA query_only=ON")
            db.execute("PRAGMA trusted_schema=OFF")
            for i, turn in enumerate(case["turns"]):
                prefix = "" if i else case["context"] + "\n\n"
                require(
                    messages[1 + 2 * i]["content"] == prefix + "Question:\n" + turn["question"],
                    "Demo question or context mismatch",
                )
                require(
                    messages[2 + 2 * i]["content"].strip() == turn["reference"].strip(),
                    "Reference SQL mismatch",
                )
                for query, answer in [("reference", "expected"), ("generated", "result")]:
                    if query not in turn:
                        continue
                    cursor = db.execute(turn[query])
                    require(
                        [list(row) for row in cursor] == turn[answer]["rows"]
                        and [d[0] for d in cursor.description] == turn[answer]["columns"],
                        "Reduced tables differ from full CoSQL results",
                    )
                    count += 1
    return count


def validate(work):
    for edition in ("direct", "fixed"):
        run(
            work / edition,
            "train.finetune",
            "--config",
            CONFIG,
            "--data",
            PREP / (TRAIN + ".jsonl"),
            "--eval-data",
            PREP / (PROXY + ".jsonl"),
            "--validate-data-only",
        )
    for edition in ("preflight", "brief"):
        run(
            work / edition,
            "train.finetune",
            "--config",
            CONFIG,
            "--data",
            BRIEF / (TRAIN + ".structured_brief.jsonl"),
            "--max-steps",
            "1620",
            "--validate-data-only",
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True, type=Path, help="Local CoSQL 1.0 ZIP")
    parser.add_argument("--out", required=True, type=Path, help="A new, non-existing directory")
    parser.add_argument(
        "--verify-origin",
        action="store_true",
        help="Also verify original direct manifests via one pinned public run card",
    )
    args = parser.parse_args()
    require(args.archive.is_file(), "Supply the original CoSQL ZIP")
    root = recorded_root() if args.verify_origin else None
    work = args.out.resolve()
    work.mkdir(parents=True, exist_ok=False)
    unpack(args.archive, work)
    audit = {key: prepare_dialogues(work, key, root) for key in ("direct", "fixed")}
    audit.update({key: prepare_briefs(work, key) for key in ("preflight", "brief")})
    audit["unchanged_targets"] = check_targets(work)
    audit["endpoint_rosters"] = check_holdout(work)
    audit["full_sqlite_comparisons"] = check_cases(work, args.archive)
    validate(work)
    audit["training_started"] = False
    (work / "audit.json").write_text(json.dumps(audit, indent=2) + "\n", encoding="utf-8")
    print("Validated 9 data files and 7,343 unchanged training targets. No model was loaded.")
    if args.verify_origin:
        print("All 3 direct input manifests match the recorded SHA-256 digests.")


if __name__ == "__main__":
    main()
