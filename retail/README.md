# Reproducing the skill distillation pilot

This revision keeps the research code together. The default branch serves the three browser demos. You only need these tools to generate new runs or audit the original inputs.

## What changed between the two tasks

Ten fresh headless GPT-6.2 Sol agents at `high` built a Taxi data product concurrently. [The extraction script](runtime/extract.py) sent their [146 completed commands, exit codes and output excerpts](runtime/teachers.json) to a separate Sol session at `high`. It returned [five steps with source citations](runtime/derived.json). The retail assignment already existed. The prompt omitted it, and Sol used no tools during extraction. [Quail on Splash](runtime/review.py) sent only command tags and exit codes to Qwen4 at `xhigh`. Its [review notes](runtime/reviews.json) stayed outside extraction and scoring.

The [new assignment](brief/assignment.md) asks for a retail ledger, exceptions, a daily cashbook and product rankings. The inputs come from [UCI Online Retail](https://doi.org/10.24432/C5BW33), Daqing Chen, 2015, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [manifest](data/manifest.json) records the aliases, omitted columns, rounding and file hashes.

I excluded the prompt-only runs and a pilot that used low reasoning effort for Qwen4. The [frozen pilot](runtime/plan.json) uses the next two unused files in the shuffled order, covering 39,980 lines in March and August 2011. Each gets two fresh attempts per condition, reversing the order on the repeat. All 16 attempts count, including timeouts.

| Condition | Project skill | Request |
| --- | --- | --- |
| Qwen4 alone | None | Retail assignment |
| Qwen4 with distilled skill | [Taxi procedures](runtime/distilled/dbt-duckdb/SKILL.md) | `Invoke $dbt-duckdb.` then the assignment |
| Qwen4 with control skill | [General dbt practice](runtime/general/dbt-duckdb/SKILL.md) | Same invocation and assignment |
| Headless Sol | None | Retail assignment |

I set Qwen4 to `xhigh` and headless Sol to `high`. Both use a 500,000-token context window. The [relay](runtime/harness.py) checks the reasoning effort before forwarding each local request to Splash. On the first request it also checks skill delivery. The complete skill message must match the name, path and bytes of the staged file. The two skills have the same metadata and token count. The baseline must send no skill. Sol goes directly to its hosted service. The [protocol](runtime/protocol.md) explains the grading rules and limits of a two-file sample.

## Verify the inputs

Run from the root of this revision. The offline checks use Python 3.12 and the locked dependencies. The last two commands check the 300-trip reconstruction and rebuild the original Qwen3.8 dbt project on macOS with the toolchain described below.

```sh
(cd pipeline && uv sync --frozen --all-groups)
pipeline/.venv/bin/python -B -m retail.runtime.extract check
pipeline/.venv/bin/python -B -m retail.runtime.trial
pipeline/.venv/bin/python -B -m retail.runtime.browser_sql .local/retail-sql
pipeline/.venv/bin/python -B -m retail.runtime.august --check
pipeline/.venv/bin/python -B -m retail.runtime.taxi_sql .local/august-sql
```

The 16-build plan has SHA-256 `f3013a154fe5a31d284c19a022679f4e989e1e4f46398fd8ec26e4b2c064b858`. Keep the original line endings and use a new output directory for each database.

## Run on an Apple Silicon Mac

Use a development account without unrelated credentials. The agents execute commands and the verifier runs their dbt projects. The recorded client was `codex-cli 0.177.4`. Four hosted builds require Sol access and account quota. The [native setup](../native/README.md) uses [local weights](../native/weights/README.md), Splash 1.8.0 and the pinned Quail submodule. Set `QWEN_DIR` and `DRAFT_DIR` first. Leave room for one active model.

```sh
git submodule update --init vendor/quail-mlx
bash native/setup.sh
python3 -B native/runtime.py check
pipeline/.venv/bin/python -B -m retail.preflight .local/reference.json
cmp retail/preflight.json .local/reference.json
caffeinate -i pipeline/.venv/bin/python -Bu -m retail.runtime.trial --run .local/pilot > .local/pilot.log 2>&1
```

To regenerate the teachers separately, run these commands from the same revision. They make ten hosted teacher calls, one hosted distillation call and a local Quail review. They write new records into a private directory. New outputs may differ. To test a different skill, start a separate experiment and freeze its control, skill hashes, tokenizer lengths, citations and schedule before grading.

```sh
pipeline/.venv/bin/python -Bu -m retail.runtime.teachers .local/fresh/runs
pipeline/.venv/bin/python -B -m retail.runtime.extract collect .local/fresh/runs .local/fresh
pipeline/.venv/bin/python -B -m retail.runtime.extract derive .local/fresh/teachers.json .local/fresh/skill
PYTHONPATH=. python3 -B native/runtime.py review vendor/quail-mlx/.venv-splash/bin/python -B -m retail.runtime.review .local/fresh/runs --out .local/fresh/reviews.json
pipeline/.venv/bin/python -B -m retail.runtime.review .local/fresh/runs --out .local/fresh/reviews.json --verify
```

The launcher starts Splash itself. Rerunning the command skips completed builds and resumes grading saved submissions. Preserve any interrupted launches and log segments. Only repeat a client failure with no model output or usage. Keep workspaces, credentials and raw logs private.

The [August replay](runtime/august.py) is a separate attempt. It checks the original prompt hash, the workspace receipt for 19 files and the original verifier. It uses Qwen4 at `xhigh` on Splash in place of Qwen3.8 on LM Studio. The 73-second December build used 1,000 trips and only the two base skills.

```sh
caffeinate -i pipeline/.venv/bin/python -Bu -m retail.runtime.august --run .local/august
pipeline/.venv/bin/python -B -m retail.runtime.august --verify .local/august
pipeline/.venv/bin/python -B -m retail.runtime.results .local/pilot .local/review \
  --log .local/pilot.log --august .local/august
pipeline/.venv/bin/python -B -m retail.runtime.taxi_sql .local/paired-sql --replay .local/august
```

The last command packages the five Qwen4 Parquet exports beside the original Qwen3.8 tables for the browser. It requires the original input hashes and a passing independent audit. The comparison query checks rows in both directions with `EXCEPT ALL`, so it also catches duplicate rows.

The exporter requires the complete study. It verifies prompts, file receipts, tool wrappers, activation records and grade consistency before computing paired results. Supply `--log` once per segment in time order. The browser shows Splash input and output token counts and approximate request times from whole-second timestamps. These are descriptive diagnostics. They have no effect on a grade. Review the exported JSON for private details before sharing. New model runs can differ from the recording.

## Source records for the other demos

The [post-training results](../training/data/), [RTX 5090 reconstruction plan](../training/reproduction/README.md) and [Hyperplane workflow](../hyperplane/docs/WORKFLOW.md) also live in this revision.

```sh
python3 -B site/training/_checks/derive.py
python3 -B site/workflows/checks/extract.py --write
node site/workflows/checks/archive.mjs
node --test site/workflows/checks/workflow.test.mjs
```
