# Reconstruct the SQL adapters on the RTX 5090

**Training is deferred.** Recover and check the original adapters first using [the checkpoint guide](../LIVE.md). The [interactive 5090 checklist](../rebuild/index.html) is the companion plan. This folder contains original source files, a CPU data builder, integrity checks and the commands for a future, explicitly started run. It contains no adapter or base weights.

> **Use the [new SQLite evaluator](../evaluation/README.md) for all live answers.** The historical evaluation code in `source/` and `earlier/` is preserved byte for byte to reproduce the training inputs. It can execute model SQL against writable databases without a statement limit. Keep it away from valuable files. The new evaluator uses restricted, in-memory copies and reports reference errors separately.

## What we recovered

| Evidence | Direct SQL | Brief → SQL |
|---|---|---|
| Input unit | One full dialogue | One target turn with prior dialogue prefix |
| Training population | 2,159 CoSQL dialogues with 7,343 assistant turns | 7,343 target rows from the same 2,159 dialogues |
| Schema context in reconstructed training input | 0 / 2,159 dialogues | 2,159 / 2,159 source dialogues |
| Training length | 3 epochs, 1,620 optimizer steps | 1,620-step cap |
| Logged loss | 0.3610 | 0.1068 |
| Logged runtime | 6,162 s | 8,991 s |
| Validation during training | 100 already-seen development dialogues | No full-run evaluation-data flag published |
| Checkpoint proof | Final weights and config digests | Final weights digest only |

Different record lengths, instructions, visible context and targets make the two training losses unsuitable as a direct quality comparison. At four examples per update, the brief cap corresponds to about 6,480 training examples before any batching effects. Three passes over 7,343 rows would be a different experiment.

The [May direct run](https://github.com/xdanny/multiturn-sql-finetuning/blob/c66e9708b7cdce6f5804b76ab37a008487d95621/docs/training_runs/direct_sql_full_lora_20260531.json) and [June brief run](https://github.com/xdanny/multiturn-sql-finetuning/blob/c66e9708b7cdce6f5804b76ab37a008487d95621/docs/training_runs/structured_brief_full_20260602.json) establish these totals. The June record documents the step cap, rows, model and final digest. It does **not** preserve the full training command, installed packages, starting model revision, final dataset bytes or every optimizer argument. The shared configuration below follows the [published preflight](https://github.com/xdanny/multiturn-sql-finetuning/blob/c66e9708b7cdce6f5804b76ab37a008487d95621/docs/training_runs/structured_brief_train_data_path_20260602.json). Treat it as the closest supported reconstruction.

## Rebuild and check the data now, on CPU

Start in the parent `training` directory. Obtain the [CoSQL Dataset ZIP from Yale](https://yale-lily.github.io/cosql) using its Dataset download link. The checked archive was 105,319,480 bytes with SHA-256 `0d6fc424ea914fcbb6728055b847685acc854e16c034b7831c4937bfe18d53bf`. The script accepts repackaging when the individual source digests and member names match. Keep the archive and working files outside the lab.

```bash
export LAB="$PWD"
export ARCHIVE="$HOME/Downloads/cosql_dataset.zip"
export WORK="$HOME/sql-5090-data"
uv run --python 3.12 reproduction/prepare.py \
  --archive "$ARCHIVE" --out "$WORK" --verify-origin
diff -u reproduction/verified.json "$WORK/audit.json"
python3 -B reproduction/references.py --archive "$ARCHIVE"
```

`--out` must be new. It holds about 143 MiB. The script materializes four isolated source versions, reads only the two source JSON files, table metadata and two small SQLite databases, then validates the resulting data. It installs no training stack. The first `uv` run resolves its pinned CPU dependencies. All preparation subprocesses have GPUs hidden and Hugging Face offline mode enabled. They can call `train.finetune` only with `--validate-data-only`.

`--verify-origin` reads one [public context-repair record](https://github.com/xdanny/multiturn-sql-finetuning/blob/8eb84a6a24f61af4a76962a7a1ced81b5a0d5e56/docs/training_runs/planner_schema_context_repair_20260531.json) to reconstruct the original command string in memory. All three May manifest digests include that machine-specific argument. The builder checks the card’s digest, uses the single argument for hashing and omits it from the receipt. For an offline rerun with cached dependencies, use `uv run --offline --python 3.12 reproduction/prepare.py --archive "$ARCHIVE" --out "$WORK"`. That omits the three `original_manifest` fields. All other checks still run.

The optional last command checks the 20 [full development databases](dev_databases.json) and runs the 1,007 reference queries. It requires Python 3.11+ with SQLite deserialization and reads one database into memory at a time. Compare its JSON with [the recorded audit](../data/references.json). With SQLite 3.45.1, 678 of 680 holdout keys and 326 of 327 proxy keys executed, including 13 and 5 empty results respectively. One holdout key had a syntax error. A text decoding error affected a second holdout key and one proxy key. The released results retain every turn in their denominators. This check executes answer keys only.

### Why there are four versions

[The source map](sources.json) records each immutable commit, relative filename and digest. [The main source](source/) includes the formatter, split definitions, preparation code, evaluation helpers and trainer. [Earlier files](earlier/) contain only changed versions. Identical files are stored once. The builder reconstructs each version before importing anything. No private checkout is needed.

| Work directory | Public revision | Purpose |
|---|---|---|
| `direct/` | [2c57a8d71a3bb7d56b7a50d443d33f69585dd489](https://github.com/xdanny/multiturn-sql-finetuning/tree/2c57a8d71a3bb7d56b7a50d443d33f69585dd489) | Recreate the direct inputs with raw data outside the source tree. The old table lookup stayed relative to the working directory. |
| `fixed/` | [8eb84a6a24f61af4a76962a7a1ced81b5a0d5e56](https://github.com/xdanny/multiturn-sql-finetuning/tree/8eb84a6a24f61af4a76962a7a1ced81b5a0d5e56) | Resolve tables against the source root. The corrected train data matches the brief preflight input. |
| `preflight/` | [f759e37a273265918f58bd95c0d056ac5ba3f735](https://github.com/xdanny/multiturn-sql-finetuning/tree/f759e37a273265918f58bd95c0d056ac5ba3f735) | Reproduce the published turn-level training JSONL exactly. |
| `brief/` | [77d5adcab543672b33bee7095c81af3a10a893cf](https://github.com/xdanny/multiturn-sql-finetuning/tree/77d5adcab543672b33bee7095c81af3a10a893cf) | Recreate the completed formatter’s explicit `QUERY_BRIEF:` and `SQL:` instruction, and its holdout preparation mode. |

The old direct table lookup explains why a default run from a source tree already containing raw tables may **not** reproduce the recorded manifests. Rebuilding with no tables in the checkout matches all three published direct input manifest hashes. The corresponding May 31 [endpoint summary](https://github.com/xdanny/multiturn-sql-finetuning/tree/2af31d63c9c91217f589d4d908950bec97f5d73d) records a model comparison. Input hashes establish what was prepared. They cannot reconstruct each missing inference payload.

### Verification contract

* [Input pins](inputs.json) cover the three raw JSON files and all nine prepared JSONL outputs. The original source-archive SHA and full database digests are in [case_sources.json](../data/case_sources.json). The [CPU receipt](verified.json) records the verified counts and SHA-256 values.
* The corrected train file matches `9439382f6114f7220bcf0b86d1733917a33a3da4446ad7543099f2fa961a3fc3`. The preflight turn file matches `3bfb1d144dd198f4883b3902d81b5a3d51e1a1318d6f2a1c821d76e156f6c5ca`. Both digests are in the published preflight record.
* The completed formatter produces `8e9064d7df6d619d70b02b98c1967545d038c30a14592a8ec4b75194bb2913bc` for train and `95637a6b30e68cdafea0bee3e211f57591178a6b4eeb1a51ee6bafb8f26273c2` for evaluation. These are **reconstructed file hashes**. All 7,343 assistant targets and non-system messages match preflight. The final run publishes only the preparation *manifest* digests `f8bfda02ce9846e7a93fbcfc791f9349063729c091e34f2be085ef32fbb1217e` and `bff9d0061c418d0dede442bb5e491b15ea914fe1410ee8634f8edfcf2c4cae3f`. Use `demo.py brief-inputs` if the original manifests are recovered.
* All 327 proxy and 680 holdout turn IDs reproduce the published base and direct reference-history ID hashes, in order. All 680 holdout references match between the rebuilt brief and direct arms. The builder also checks the three swimmer target labels, all six visible swimmer/pet questions and all nine resulting queries against the complete original databases.
* Split definitions use zero-based dialogue indices. Training covers train 0–2,158. Development 0–99 is a seen proxy for validation. Development 100–292 is the local holdout. Never use holdout rows for training, early stopping or prompt development. The packaged raw format can include scorer-only annotations. Only `messages` are formatted for training. At evaluation, pass just the prefix before the current assistant response. Keep the current target, expected rows, gold plans, answer-derived hints and future turns outside the model input.

## Original 5090 plan, for a later run

The following is a runbook. No training was run while preparing it. Stop after the CPU checks until the original machine and a deliberate training window are available.

### Record the environment first

1. Preserve original `final/` folders and the original `checkpoint-*/` directories. Direct saved checkpoints 1000, 1500 and 1620. The final PEFT files are sufficient for inference. They do not contain the optimizer, scheduler and random states needed for an exact resume. The shipped trainer calls `trainer.train()` without a resume flag. Its commands below start fresh adapters.
2. Prefer the original working WSL environment and capture its package versions separately. The [GPU check](https://github.com/xdanny/multiturn-sql-finetuning/blob/c66e9708b7cdce6f5804b76ab37a008487d95621/docs/training_runs/gpu_finetuning_evidence.json) reports PyTorch 2.10.0+cu128. The [full direct run](https://github.com/xdanny/multiturn-sql-finetuning/blob/c66e9708b7cdce6f5804b76ab37a008487d95621/docs/training_runs/direct_sql_full_lora_20260531.json) reports one RTX 5090, 32,607 MiB, driver 591.86 and CUDA 13.1 as displayed by the driver. This is different from the wheel’s CUDA runtime version. Triton needed a working C compiler. The original environment used a Zig-backed compiler and writable Zig caches.
3. For a replacement environment, consult the [pinned setup script](https://github.com/xdanny/multiturn-sql-finetuning/blob/77d5adcab543672b33bee7095c81af3a10a893cf/scripts/setup_5090.sh) and [project dependency ranges](https://github.com/xdanny/multiturn-sql-finetuning/blob/77d5adcab543672b33bee7095c81af3a10a893cf/pyproject.toml). The training core is CUDA PyTorch, Unsloth ≥ 2026.4.0, Transformers ≥ 5, TRL ≥ 0.12, PEFT ≥ 0.14, Accelerate ≥ 1.2, bitsandbytes ≥ 0.45.3, Datasets ≥ 3, PyYAML, sqlglot, sentencepiece and protobuf. The project recorded these constraints without a complete lockfile for the original environment. Keep vLLM in a separate environment.
4. Verify the base files using [the base pin and digests](../LIVE.md). The trainer loads `unsloth/Qwen3.5-9B` by name with no revision flag. Use the original verified cache if available. To pin a fresh run, point a **copy** of the YAML’s `model.name` at the verified local snapshot. Record that change and its digest, and leave the bundled source untouched.

From a shell with the training environment active, verify the device before proceeding.

```bash
nvidia-smi
export CC="$(command -v cc)"
test -x "$CC"
uv run --active --no-project python - <<'PY'
import torch
assert torch.cuda.is_available()
assert torch.cuda.device_count() == 1
assert torch.cuda.get_device_capability(0) == (12, 0)
assert torch.cuda.is_bf16_supported()
print(torch.__version__, torch.version.cuda, torch.cuda.get_device_name(0))
PY
```

### Reconstruct the intended launch

The [unchanged configuration](source/configs/direct_sql_full_non_oracle.yaml) uses BF16 16-bit loading, maximum sequence length 2,048, no packing, Unsloth gradient checkpointing, LoRA rank 32, alpha 64, dropout 0.05, no bias and no RSLoRA. The target modules are `q_proj`, `k_proj`, `v_proj`, `o_proj`, `gate_proj`, `up_proj` and `down_proj`. The schedule uses batch 1, accumulation 4, AdamW 8-bit, learning rate 0.0002, cosine decay, 100 warmup steps, weight decay 0.01, gradient clipping 1.0, TF32 enabled and seed 42. Save every 500 steps, retain three checkpoints. Set `--report-to none` to keep tracking local. The historical trainer formats the full chat. It does not explicitly request an assistant-only loss mask.

The following **future commands train models**. Each uses a fresh top-level output directory and leaves the original experiment paths alone. Reuse `WORK` from the CPU preparation. Both source trees include the same configuration. If pinning a local base snapshot, substitute the copied YAML in each command. For a model-loading preflight append `--dry-run`. That still requires the GPU, unlike `--validate-data-only`.

```bash
export NEW_RUN="$HOME/sql-5090-recreation"
mkdir "$NEW_RUN" || exit 1
export WANDB_DISABLED=true
export HF_HUB_OFFLINE=1

# Direct control. The original three epochs gave 1,620 optimizer steps.
cd "$WORK/direct" &&
uv run --active --no-project python -m train.finetune \
  --config configs/direct_sql_full_non_oracle.yaml \
  --data data/processed/direct_sql_full/cosql_train_v1.jsonl \
  --eval-data data/processed/direct_sql_full/cosql_dev_100_proxy_seen_v1.jsonl \
  --output-dir "$NEW_RUN/direct" --report-to none

# Brief reconstruction. Keep the explicit step cap. Never pass the holdout here.
cd "$WORK/brief" &&
uv run --active --no-project python -m train.finetune \
  --config configs/direct_sql_full_non_oracle.yaml \
  --data outputs/experiments/structured_brief_sql/cosql_train_v1.structured_brief.jsonl \
  --max-steps 1620 --output-dir "$NEW_RUN/brief" --report-to none
```

For every new run save the effective config, exact package versions, base and dataset digests, step count, loss, device, timing, checkpoint names and digests of the final config and tensors. Expect a new identity. A seed alone cannot ensure identical weights across kernels and package versions.

**A separate controlled test** would feed both methods the corrected schema, use matched per-turn records, equalize training and decoding budgets, then score both reference and own-history rollouts on a fresh untouched split. Label that comparison separately from the historical reconstruction. Do not select settings on the 680-turn panel again.
