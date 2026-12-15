# Does pass four use the previous state?

Open [the interactive readout](index.html) offline and select passes 2, 3 and 4. Each bar shows how much the adapter’s output changed when we reversed the previous state and held the current input fixed. The entry to pass four changed by **3.54% of the input’s root mean square (RMS)**. All four mixers also responded.

This is a numerical test of the released adapter on synthetic vectors. It measures the effect of those vectors on the adapter. The probe generates no tokens and produces no task score.

## Did those updates help on four coding tasks?

[Compare the recorded Mac replies](policy.html) offline. The base (T=1) and the adapter (T=4) each scored **0/4**. All eight replies failed to parse before the first case ran. The scorer required one Python Boolean expression.

Try **Remove outer backticks**. This separate formatting check edits seven saved replies and leaves the prose answer alone. The same Python scorer then awards the base 3/4 and the adapter 2/4. Open **Night shift** to see how the adapter’s `? :` syntax still blocks every test. This check changes no recorded score and runs no model.

Use Python 3.12 from this directory to check the embedded data or rebuild it after a change. The verifier compares Python’s exact error messages, which vary across versions. [The Mac run guide](runtime/README.md) covers the pinned model, adapter and decoding settings.

```sh
uv run --no-project --python 3.12 python build_replay.py --check
uv run --no-project --python 3.12 python -m unittest -v test_replay
uv run --no-project --python 3.12 python build_replay.py
```

For an offline check with the prepared runtime, substitute `runtime/.venv/bin/python` for `uv run --no-project --python 3.12 python`. With Chrome and Playwright installed, `node test_replay.cjs` checks keyboard control, reply text and individual test results at four widths. The test serves a simulated project path entirely inside the browser.

## Run the probe

You need Python 3.12, NumPy and two files from the [pinned MLX release](https://huggingface.co/xdannys9/Qwen4-35B-A3B-looped-pi-adapted/tree/ee59ca2638fe87bc66453389f6cec050f54ccdbc/mlx/default_t4). The probe runs entirely on CPU. It never contacts a model server.

If the adapter is already on disk, set `T4_DIR` to the directory containing `loop_adapter_mlx.json` and `loop_adapter_mlx.safetensors`. Otherwise, from this folder, run the following commands to fetch only the two adapter files (about 31 MB).

```sh
export T4_DIR="$HOME/.cache/team-ai-lab/mlx/default_t4"
uvx --from huggingface-hub hf download xdannys9/Qwen4-35B-A3B-looped-pi-adapted \
  --revision ee59ca2638fe87bc66453389f6cec050f54ccdbc \
  --include 'mlx/default_t4/*' --local-dir "$HOME/.cache/team-ai-lab"
```

Run the checks and compare the result with [the recorded JSON](probe.json).

```sh
uv run --no-project --python 3.12 --with numpy==2.5.5 python probe_t4.py "$T4_DIR"
uv run --no-project --python 3.12 --with numpy==2.5.5 python -m unittest -v test_probe_t4
```

With a prepared environment, use `python probe_t4.py "$T4_DIR"` and `python -m unittest -v test_probe_t4` offline. Omitting `T4_DIR` skips the release test. The browser shows an embedded copy of the recorded values. The test checks it against the JSON.

## What the experiment checks

- The probe checks the SHA-256 digests of the manifest and tensor file before decoding the 86 tensors. The policy records three training passes and four inference passes. The middle 16 layers repeat, so 40 physical layers produce 88 visits.
- For each extra pass, the probe tests the entry and the four mixers independently. Each site receives fixed synthetic vectors `x` and `s`, then `x` and `−s`. The chart shows `100 × RMS(f(x,s) − f(x,−s)) / RMS(x)`. The synthetic inputs isolate the local effect of carrying state. The probe does not run the full sequence of 88 visits.
- The 20 Pi projection pairs each produced a nonzero update. The exporter folds the scale into matrix B, so the probe calculates `B @ (A @ x)` without applying that scale again. The test independently recomputes one projection with scalar arithmetic.
- Each result from the 32-bit calculation agreed with the 64-bit calculation within `atol=1e-5` and `rtol=2e-4`. The 64-bit results supply the chart. The precision check covers the same CPU equations at two precisions. It cannot establish full-model parity with MLX or vLLM.

The [frozen experiment manifest](https://github.com/xdanny/qwen4-looped-pi/blob/320add0988d36d42b5d6d4289031f602258acd20/results/frozen_winner_manifest.json) records the source checkpoint’s separate loop and Pi files. The [exporter](https://github.com/xdanny/qwen4-looped-pi/blob/320add0988d36d42b5d6d4289031f602258acd20/scripts/export_release_artifacts.py#L130-L160) combines and reformats the weights for deployment. The probe verifies the published MLX export. It does not reconstruct the training files from it.

The adapter’s [entry and mixer equations](https://github.com/xdanny/qwen4-looped-pi/blob/320add0988d36d42b5d6d4289031f602258acd20/mlx_qwen4_loop/looped_qwen4_mlx.py#L84-L127) follow Jason Titus’s looped Qwen4 design. The [Pi projections](https://github.com/xdanny/qwen4-looped-pi/blob/320add0988d36d42b5d6d4289031f602258acd20/mlx_qwen4_loop/projections.py#L9-L29) apply on the final visit to layers 15, 19, 23 and 27 and at layer 31. See [the upstream notices](NOTICES.md).
