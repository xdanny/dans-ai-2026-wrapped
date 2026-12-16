# Compare the same four prompts on Qwen4 and Looped + Pi

Start with the [paired record](../policy.json). Each task asks for one Python boolean expression. The scorer checks overlapping bookings, shifts across midnight, byte sequence numbers and a clock that wraps around. A reply earns one point only if it passes every example for that task. There are four points available per model.

## Verify the record offline

From the repository root, use Python 3.12. Verification and unit tests need only the standard library. They work without MLX, model files or a running server.

```sh
cd training/adapter/runtime
python3 -m unittest -v test_reward test_policy
python3 verify_policy.py ../policy.json
```

The verifier checks all eight runs, the order of each pair, exact questions, system message, decoding settings, prompt token counts and hashes, model revision, adapter digest, uncached token accounting and timing consistency. It passes the public replies to [the restricted expression interpreter](reward.py), then compares every test input, expected value, actual value and reward. It never uses Python’s `eval` or `exec` on an answer.

The totals count tasks solved. A tie means both models passed or both failed. The JSON is a record of the run. The checks establish its internal consistency. They cannot authenticate the machine that produced it or prove the weights were loaded. Use the paired run below to generate fresh evidence.

## Prepare a Mac for live inference

Use Apple Silicon, macOS 14 or newer, Git, [uv](https://docs.astral.sh/uv/) and a local SSD. Plan for about 40 GiB of free disk space. The seven text shards occupy 31.67 GiB. The [upstream memory measurements](https://github.com/xdanny/qwen4-looped-pi/blob/320add0988d36d42b5d6d4289031f602258acd20/mlx_qwen4_loop/README.md) give 20.94 GiB of decoder weights plus a 10.73 GiB Engram lookup table for this preset. Memory mapping (`mmap`) reads table rows from disk as needed. macOS can keep hot pages resident. KV state, buffers, and other apps also use unified memory.

The upstream project recommends the Unsloth preset on 32–48 GB Macs. A 64 GB Mac has more headroom. Run only one large model engine at a time. If oMLX or Splash already holds another model, use the offline verifier now and run inference when the GPU is available.

Run the remaining commands from `training/adapter/runtime`. The [dependency list](requirements.txt) pins MLX and MLX Metal 0.32.5, tiktoken 0.14.0, Hugging Face Hub 2.6.0 and [MLX-LM at 3c5fda5c](https://github.com/ml-explore/mlx-lm/commit/3c5fda5c25b7a0822fbd5db7d4b9223a6f9a18ca).

```sh
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r requirements.txt
export T4_DIR="$HOME/.cache/team-ai-lab/mlx/default_t4"
.venv/bin/hf download xdannys9/Qwen4-35B-A3B-looped-pi-adapted \
  --revision ee59ca2638fe87bc66453389f6cec050f54ccdbc \
  --include 'mlx/default_t4/*' --local-dir "$HOME/.cache/team-ai-lab"
.venv/bin/python verify_policy.py ../policy.json --sidecar "$T4_DIR"
```

If you already have the two [released adapter files](https://huggingface.co/xdannys9/Qwen4-35B-A3B-looped-pi-adapted/tree/ee59ca2638fe87bc66453389f6cec050f54ccdbc/mlx/default_t4), point `T4_DIR` at their folder and skip that download. The extra check matches the manifest SHA-256, tensor digest, header and policy. The frozen export has 86 tensors, three training passes, four inference passes and final-pass Pi updates. Its tensor SHA-256 is `4c5461fefa801e26668e6ebd0f1542f5014ed3c765637e1543b4e471551805be`.

The runner fetches the [Unsloth base](https://huggingface.co/unsloth/Qwen4-35B-A3B-MLX-4bit/tree/a24adf00bacd9ff46c46471bc98c6985fca48b9d) and [Qwen tokenizer](https://huggingface.co/Qwen/Qwen4-35B-A3B/tree/849378c8db0d4537b7c6731738147378729d8920) on first use. To prepare them ahead of time, run these two downloads. The Hub cache stores them separately from the adapter. Keep the same cache location for the demo.

```sh
.venv/bin/hf download Qwen/Qwen4-35B-A3B \
  encoding_qwen4.py tiktoken.model tokenizer_config.json \
  --revision 849378c8db0d4537b7c6731738147378729d8920
.venv/bin/hf download unsloth/Qwen4-35B-A3B-MLX-4bit \
  config.json model.safetensors.index.json model-0000{1,2,3,4,5,6,7}-of-00007.safetensors \
  --revision a24adf00bacd9ff46c46471bc98c6985fca48b9d --max-workers 2
```

Use Bash or Zsh for the brace expansion. The text runner omits the vision shard. The tokenizer loader checks all three file digests before importing the pinned encoder. A GGUF checkpoint or a generic LoRA cannot replace this MLX base and its loop policy.

## Reproduce the pairs

The following command uses only cached files. For an automatic first download, omit `HF_HUB_OFFLINE=1`. Each invocation writes to a new directory and leaves the published record alone.

```sh
run_dir="$(mktemp -d)"
HF_HUB_OFFLINE=1 .venv/bin/python try_policy.py \
  --sidecar "$T4_DIR" --out "$run_dir/policy.json"
.venv/bin/python verify_policy.py "$run_dir/policy.json" --sidecar "$T4_DIR"
```

[The runner](try_policy.py) shares one loaded base between the two configurations. The base visits 40 layers. The adapter repeats the middle 16 layers four times, giving 88 visits. The comparison changes both loop depth and Pi updates. It cannot isolate the effect of reinforcement learning alone.

- The first task runs base first. The next starts with the adapter. The order alternates across the remaining pairs.
- Both use a 2,048-token context, 128-token prefill chunks, 128 output tokens, temperature zero, reasoning effort off, presence penalty 1.5, no prefix reuse and no projection fusion. The reported completion count includes the stop token when present.
- The verifier uses the SHA-256 of `json.dumps(prompt_token_ids).encode()` from the exact pinned encoder. To reproduce the four fingerprints independently, run the snippet below after preparing the tokenizer. It needs no model weights.
- Compare wins and losses as well as totals. Four small tasks illustrate a verifiable reward. They provide no estimate of repository repair accuracy. Device speed and memory peaks also depend on runtime state.

```sh
HF_HUB_OFFLINE=1 .venv/bin/python - <<'PY'
import hashlib, json
from mlx_qwen4_loop.serve_mlx import NativeChat
from verify_policy import PROMPTS, SYSTEM, TASKS
tokenizer = NativeChat()
for task in TASKS:
    messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": task.question}]
    ids = tokenizer.render(messages, [], "off", True)
    digest = hashlib.sha256(json.dumps(ids).encode()).hexdigest()
    assert PROMPTS[task.name] == (len(ids), digest)
    print(task.name, len(ids), digest)
PY
```

## Ask the four-pass model a new question

After the paired process exits, run the local Chat Completions server. It serves only the adapter. This copy restricts the server to IPv4 loopback because it accepts requests without authentication. This is a local change to the original CLI. The model and token generation logic are unchanged.

```sh
HF_HUB_OFFLINE=1 .venv/bin/python -m mlx_qwen4_loop.serve_mlx \
  --preset unsloth-dynamic --sidecar "$T4_DIR" --engram mmap \
  --host 127.0.0.1 --port 18142 --context 2048 --max-tokens 128 \
  --prefill-step-size 128 --no-prefix-cache --no-fuse-projections --metrics
```

In another terminal, confirm the served model ID and request a public reply.

```sh
curl -fsS http://127.0.0.1:18142/v1/models
curl -fsS http://127.0.0.1:18142/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"qwen4-loop-pi","messages":[{"role":"user","content":"Write a Python expression for whether an integer n is even. Return only the expression."}],"reasoning_effort":"off","temperature":0,"max_tokens":128}'
```

Press Ctrl+C in the server terminal when finished. To serve an existing offline MLX checkpoint outside the Hub cache, replace `--preset unsloth-dynamic` with `--base-model /path/to/indexed/model --tokenizer-dir /path/to/tokenizer`. The paired experiment always selects its pinned Hub identifiers.

## Source and credits

The five modules under [mlx_qwen4_loop](mlx_qwen4_loop/) come from [Dan’s Qwen4 Looped + Pi runtime at 320add0988d36d42b5d6d4289031f602258acd20](https://github.com/xdanny/qwen4-looped-pi/tree/320add0988d36d42b5d6d4289031f602258acd20/mlx_qwen4_loop). The loop bridge builds on Jason Titus’s [Looped Qwen4](https://github.com/jasontitus/loopedqwen). The [runtime MIT license](LICENSE) and [Titus MIT notice](Jason-Titus-MIT.txt) travel with the source. Model files remain separate and subject to their own terms.
