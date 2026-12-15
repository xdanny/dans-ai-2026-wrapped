# Qwen4 and Quail on the Mac

The presentation, recorded runs and browser SQL need no model. This setup is for **new generations and new reviews**. The build jobs use headless Codex with a local Responses endpoint. Review jobs run SQL through the pinned [Quail submodule](https://github.com/xdanny/quail-mlx/tree/3a1436a707ec43ea179206013c2fa6618e1c5a4c). Both paths load Qwen4 directly with native Splash, one engine at a time.

## Prepare a machine

The trace study ran on an Apple Silicon Mac with 64 GB unified memory and macOS 26. The pinned engine binary targets that platform. Use a recent Git, uv, Python 3.12, Xcode Command Line Tools, Rust via rustup and Codex CLI. The recorded student client was `codex-cli 0.177.4`. The ten teacher jobs require access to `gpt-6.2-sol`. The local student gets a fresh client home and a per-job loopback token.

1. From the project root run `git submodule update --init vendor/quail-mlx`. No global installation of Quail is used.
2. Follow [Weights and tokenizer](weights/README.md) to assemble or check the two target shards and DFlash2. Keep the two exported directory variables in the same shell.
3. Run the following in a terminal. The setup downloads [Splash 1.8.0](https://github.com/incoai/splash/releases/tag/1.8.0), verifies its SHA-256, installs a language-only assembly in `.local/`, prepares the locked Quail Python environment and installs the dbt toolchain. It leaves the system Splash installation alone.

~~~sh
bash native/setup.sh
python3 native/runtime.py check
(cd pipeline && .venv/bin/python transfer.py verify)
~~~

The [lock file](lock.json) contains the file digests, commit, protocol and serving flags. Quail at this revision and this engine use wire protocol 18. The study loads UD-Q6_K_XL with a BF16 engram, DFlash2 and no LoRA. The string `qwen4-35b-oq6e-mtp` in review metadata identifies a Quail planning profile. The file hashes and server identity describe the loaded weights. The adapter lab is a separate MLX experiment.

## Choose a job

Unload other large local models before using the live path. The launcher checks for a native engine and coordinates access via the Quail lock. It refuses to displace an existing model. The first job owns a temporary, authenticated loopback endpoint on port 8317 until the command exits. The second job lets Quail start its own native process after the first one closes.

~~~sh
# One new build on the synthetic fixture, outside the transfer study.
python3 native/runtime.py agent pipeline/.venv/bin/python pipeline/pilot.py

# Inspect completed builds with Quail. Use a separate output per experiment.
python3 native/runtime.py review vendor/quail-mlx/.venv-splash/bin/python \
    pipeline/review_traces.py pipeline/.demo/new-pilot --out .local/pilot-review.json
python3 pipeline/review_traces.py pipeline/.demo/new-pilot --verify --out .local/pilot-review.json
~~~

If you want to test the optional SQLite appendix instead, start `python3 native/runtime.py agent python3 lab.py --qwen --open`. Only a fixed question and one of the recorded conditions can be submitted. Stop that process before starting the [full study](../pipeline/README.md).

The build harness lets a model write and execute a project. Use a development account without sensitive files or inherited production credentials. Workspace isolation is limited. The historical verifier also executes submitted dbt projects. Review unfamiliar code before rebuilding it.
