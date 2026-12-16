# Live inference on a local machine

The [replay](index.html) is ready without a model. This guide is for a **new** generation. Run commands from the training directory unless a step says otherwise. The client uses Python 3.11+ and the standard library. The servers have their own environments.

## 1. Recover the exact SQL adapter

Dan’s original 9B SQL adapters were saved on his RTX desktop. The public evidence names local outputs. No public release of these SQL tensors was located. The similarly named Pi adapters are different models.

When the desktop is available, copy the following **two files together** from one original final directory into a private folder outside this repository. Preserve the originals.

| Arm | Original path relative to the project | Required files |
|---|---|---|
| Brief → SQL | `outputs/experiments/structured_brief_sql/full_20260602/final/` | `adapter_config.json` and `adapter_model.safetensors` |
| Direct SQL | `outputs/experiments/direct_sql_full/final/` | Same two files |

Set `BRIEF_DIR` or `DIRECT_DIR` to the copied directory. For example, these checks assume two separate folders under the user’s private model storage.

```bash
export BRIEF_DIR="$HOME/models/sql-brief"
export DIRECT_DIR="$HOME/models/sql-direct"
python3 -B demo.py weights brief "$BRIEF_DIR"
python3 -B demo.py weights direct "$DIRECT_DIR"
```

Run only the check for the arm you recovered. The verifier hashes the files without deserializing weights. It checks the PEFT type, Qwen3.5 9B base, rank 32, alpha 64 and the seven target projections in the configuration. If the check fails, inspect the original files before using the historical label. A config saved with a different base alias may need manual review.

| File | Expected SHA-256 |
|---|---|
| Brief weights | `21b972883e395bfb917ab4d642e3c2170664b78eb1e294d973170d94e6025d92` |
| Brief config | No published digest. A structural check cannot establish byte identity. |
| Direct weights | `906347d66bb05c1668a8cc82979433c1c1b2056adfcd48f31ae0026a4a7ecdaf` |
| Direct config | `052708860183e527c8a91c4e6c16e7db0b17182c929ccae32d4335d6ef573afc` |

The [brief record](https://github.com/xdanny/multiturn-sql-finetuning/blob/c66e9708b7cdce6f5804b76ab37a008487d95621/docs/training_runs/structured_brief_full_20260602.json) and [direct record](https://github.com/xdanny/multiturn-sql-finetuning/blob/c66e9708b7cdce6f5804b76ab37a008487d95621/docs/training_runs/direct_sql_full_lora_20260531.json) provide these hashes. Do not select the 50-step smoke adapter in the old server defaults.

If available, also preserve the two original `*.structured_brief.manifest.json` files in `outputs/experiments/structured_brief_sql/`. Run `python3 -B demo.py brief-inputs "$MANIFEST_DIR"` on that directory. It checks both original manifest hashes and compares their internal input and output digests to the rebuilt data. A mismatch in the reconstructed output is evidence of a preparation difference. It does not change the adapter’s own hash.

## 2. Serve Qwen3.5 9B

The historical machine was a single RTX 5090 with 32 GB VRAM under WSL. Use a working Linux CUDA environment with a visible Blackwell GPU and a C compiler for Triton. The original vLLM version and exact base revision were not recorded. Prefer the working environment on the desktop. For a fresh inference-only environment, follow the [vLLM GPU installation guide](https://docs.vllm.ai/en/stable/getting_started/installation/gpu/) and [LoRA loading guide](https://docs.vllm.ai/en/stable/features/lora/).

```bash
uv venv --python 3.12 "$HOME/models/sql-serve-env"
source "$HOME/models/sql-serve-env/bin/activate"
uv pip install vllm huggingface-hub --torch-backend=auto
uv run --active --no-project python -c "import torch; print(torch.__version__, torch.cuda.get_device_name(), torch.cuda.get_device_capability())"
```

The explicit reproduction pin is [unsloth/Qwen3.5-9B](https://huggingface.co/unsloth/Qwen3.5-9B/tree/005429cee5cb648998cf2b70eebdd83175989c9a). Its four tensor shards total 19,306,310,880 bytes. Use an existing cache where possible. The download below is needed only for a local inference machine.

```bash
export BASE=unsloth/Qwen3.5-9B
export REV=005429cee5cb648998cf2b70eebdd83175989c9a
BASE_DIR="$(hf download "$BASE" --revision "$REV")"
python3 -B demo.py weights sql-base "$BASE_DIR"
export HF_HUB_OFFLINE=1
export VLLM_USE_FLASHINFER_SAMPLER=0
```

**Serve one verified adapter at a time.** Set `ARM=brief` for the plan-first model or `ARM=direct` for the direct control. Use a free loopback port. The base ID is also available on the same server.

```bash
ARM=brief
case "$ARM" in
  brief)  ADAPTER="$BRIEF_DIR";  NAME=structured_brief_sql_full_20260602 ;;
  direct) ADAPTER="$DIRECT_DIR"; NAME=direct_sql_full_non_oracle_lora ;;
  *) echo "Choose brief or direct" >&2; exit 1 ;;
esac
python3 -B demo.py weights "$ARM" "$ADAPTER" &&
vllm serve "$BASE" --revision "$REV" --host 127.0.0.1 --port 18135 \
  --dtype bfloat16 --tensor-parallel-size 1 \
  --enable-lora --lora-modules "$NAME=$ADAPTER" --max-loras 1 --max-lora-rank 64 \
  --max-model-len 4096 --gpu-memory-utilization 0.82 --max-num-seqs 64
```

For a **base-only** test before the adapters arrive, run just the `vllm serve` command, omitting the entire `--enable-lora` line. The serving limits follow the [historical launcher](https://github.com/xdanny/multiturn-sql-finetuning/blob/c66e9708b7cdce6f5804b76ab37a008487d95621/serve/serve_vllm.sh). Those flags are a documented starting point. The GPU path has not been exercised on the CPU-only packaging host.

## 3. Ask the same questions

In a second terminal run any applicable command. The first call checks `/v1/models`. Each question then goes to `/v1/chat/completions` on `127.0.0.1` only. No credentials, proxy, redirects, automatic retries or saved-answer fallback are used.

```bash
python3 -B demo.py live-sql swimming --arm base
python3 -B demo.py live-sql swimming --arm brief
python3 -B demo.py live-sql pets --arm direct
python3 -B demo.py live-sql repair --arm base --prompt recovery
python3 -B demo.py live-sql repair --arm base --prompt roles
```

For a talk, add `--html` with a new filename. The command still prints JSON. When generation ends, open the saved page and use **Next question**. The page shows one turn at a time, the returned query, the SQLite result and the answer key. Expand the details to inspect the full response or the prior SQL. The answer key is used only after generation.

```bash
python3 -B demo.py live-sql swimming --arm brief --html "$HOME/swimming-run.html"
```

The file is a snapshot of the local server’s response. It contains model text and the advertised model ID. Check it before sharing. The client refuses to overwrite an existing file. If the server is unavailable it fails without creating a replay.

For the **complete original CoSQL tables** and the recorded schema and semantic text, pass the ZIP from [the preparation guide](reproduction/README.md). The client reads one small database directly into memory. It verifies the SHA-256 before sending any model request. No data-preparation packages are required. The swimmer prompt for the first turn then matches the reconstructed brief training prefix. Later turns carry the model’s own SQL. This example was in training and cannot establish generalization.

```bash
export ARCHIVE="$HOME/Downloads/cosql_dataset.zip"
python3 -B demo.py verify --archive "$ARCHIVE"
python3 -B demo.py live-sql swimming --arm brief --archive "$ARCHIVE" --html "$HOME/full-swimming.html"
```

* Each SQL request uses temperature 0, thinking disabled and a 512-token cap unless the proxy settings below apply. By default the model receives the reduced schema and the visible conversation. The `--archive` and proxy modes use the full recorded context. The brief arm must return `QUERY_BRIEF:` and a single `SQL:` section. Only generated SQL is carried forward. Unparseable output ends the conversation. A query that fails execution stays in history. Current reference SQL, expected answers, labels and future questions stay with the scorer.
* The repair case is deliberately seeded with the failed query and its empty result. `recovery` uses the shared diagnostic prompt. `schema`, `value` and `roles` select the three recorded prompt treatments. Running these against base or the full direct model is a new test. Neither is one of the May five-step adapters. The role prompt includes explicit guidance learned from the fixture failure.
* The November cache experiment used [Qwen/Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B/tree/c202236235762e1c871ad0ccb60c8ee5ba337b9a). On a separate server for that ID, `python3 -B demo.py live-sql pets --arm proxy` uses its full recorded schema text, original SQL-only instruction, seed 730 and cap 160. It deliberately carries its own SQL forward. The archive used previous reference SQL. Add `--archive "$ARCHIVE"` for validation on all original columns. Otherwise only the projected columns are available. The two base pins share all four LFS tensor digests. Their model configurations differ.
* `--port`, `--model` and `--timeout` override the defaults. An advertised name cannot prove which weights are loaded. Keep the startup command and digest receipt. The client emits JSON with the returned text, query, measured wall time, token count if supplied, and SQLite checks. A failed model answer can still be a successful HTTP request. Inspect `result.value`, `result.strict` and `result.error`.

## 4. Try Qwen4 Looped Pi on Apple Silicon

Use the [integrated adapter lab](adapter/index.html) for the native runtime and numerical probe. The bundled server lives in [adapter/runtime](adapter/runtime/README.md). Run it only when the Mac is free of other large inference jobs. A public fallback is the [same MLX source at 320add0](https://github.com/xdanny/qwen4-looped-pi/tree/320add0988d36d42b5d6d4289031f602258acd20/mlx_qwen4_loop). Set `RUNTIME` to a directory containing `mlx_qwen4_loop/`. The native runtime is supplied once, in the companion lab.

The [released T4 sidecar](https://huggingface.co/xdannys9/Qwen4-35B-A3B-looped-pi-adapted/tree/ee59ca2638fe87bc66453389f6cec050f54ccdbc/mlx/default_t4) needs a compatible Qwen4 base and tokenizer. The Pi-only PEFT export omits the recurrence. The `unsloth-dynamic` preset targets macOS 14+ on Apple Silicon with 32–48 GB unified memory, SSD-backed Engram mapping and about 31.67 GiB of **text** weights on disk. Allow additional room for the runtime, tokenizer and caches. The preset pins [MLX weights](https://huggingface.co/unsloth/Qwen4-35B-A3B-MLX-4bit/tree/a24adf00bacd9ff46c46471bc98c6985fca48b9d) and the [official tokenizer](https://huggingface.co/Qwen/Qwen4-35B-A3B/tree/849378c8db0d4537b7c6731738147378729d8920). The first launch may download those base files if uncached.

```bash
export RUNTIME="$PWD/adapter/runtime"
export MLX_ENV="$HOME/models/qwen4-mlx-env"
export RELEASE_DIR="$HOME/models/qwen4-pi"
uv venv --python 3.12 "$MLX_ENV"
uv pip install --python "$MLX_ENV/bin/python" -r "$RUNTIME/requirements.txt"
"$MLX_ENV/bin/hf" download xdannys9/Qwen4-35B-A3B-looped-pi-adapted \
  --revision ee59ca2638fe87bc66453389f6cec050f54ccdbc \
  --include 'mlx/default_t4/*' --local-dir "$RELEASE_DIR"
python3 -B demo.py weights mlx-t4 "$RELEASE_DIR/mlx/default_t4"
```

After checking the digests, launch from the runtime root.

```bash
cd "$RUNTIME" &&
"$MLX_ENV/bin/python" -m mlx_qwen4_loop.serve_mlx \
  --preset unsloth-dynamic --sidecar "$RELEASE_DIR/mlx/default_t4" \
  --host 127.0.0.1 --port 18142 --context 8192 --max-tokens 1024 --metrics
```

Back in the training directory, run the following command.

```bash
python3 -B demo.py live-code --port 18142 --model qwen4-loop-pi --html "$HOME/batches-run.html"
```

This is a new arithmetic smoke test. The model must repair an expression that undercounts partial batches. A bounded syntax-tree interpreter checks 72 cases without executing model-authored Python. A passing answer earns 1. There is no shell, tool agent, repository, Docker verifier or training update. The test says nothing about DeepSWE accuracy. It uses greedy generation, effort off and at most 128 tokens. Historical evaluation used the Pi agent, nonzero sampling and larger budgets.

For a compatible NVIDIA system, the [published unified runtime instructions](https://huggingface.co/xdannys9/Qwen4-35B-A3B-looped-pi-adapted/blob/ee59ca2638fe87bc66453389f6cec050f54ccdbc/README.md) require the custom loop plugin, the pinned FP8 base and both `adapter.safetensors` and `profile_t4.json`. Check those two files with `python3 -B demo.py weights unified-t4 "$UNIFIED_DIR"`. This is a separate runtime from SQL LoRA serving. All revision and file pins are in [models.json](data/models.json).
