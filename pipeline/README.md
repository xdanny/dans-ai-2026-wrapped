# Can Qwen4 reuse a skill from ten Sol builds?

The original Taxi assignment asks an agent to turn two files into a working dbt project. The deliverable is five DuckDB tables, five matching Parquet exports and three answers an analyst can reproduce. This study asks what happens when a stronger model writes a short procedure for the same assignment and a local model receives it in a new project with different data.

## Start here

From the repository root, run `python3 lab.py --open`. Start with **A skill from ten builds**. The browser replays recorded evidence without inference.

1. [Try four trips](lesson/index.html). A trip that lasted 56 seconds can have a minute count of zero.
2. [Run the analyst queries](timing/index.html) in the original database from the 73.03-second December pilot. That pilot used the two standard skills on synthetic data. The [August record](examples/qwen-skill/evidence/provenance.json) used a different model, runtime, skill and fixture. Comparing the times cannot identify a cause.
3. [Inspect the paired results](studio/index.html#results). Compare the guide with standard skills and the similarly sized general checklist. Open the underlying commands, dbt files and checks. Choose an event to annotate. Notes stay in your browser and can be exported as JSON.
4. [See how the guide was written](studio/index.html#teaching). Follow any of its 27 citations. For the command-line error, look at lines 16 and 18 of Sol 01.
5. [Try the handover check](studio/pairs.html). Switch between the original result and the independent rebuild for all 48 pairs. Select a month to inspect both projects, then compare the same file on a fresh repetition.

## What changes in the experiment

Ten fresh headless GPT-6.2 Sol agents worked concurrently on the **1,000-row synthetic** fixture. All ten delivered accepted projects. A separate Sol call read their observable evidence and wrote a guide. See [teacher provenance](study/teaching/ORIGIN.md), [recordings](study/teaching/README.md) and [the generated skill](study/teaching/taxi-data-product-delivery/SKILL.md).

The student is Qwen4-35B-A3B-UD-Q6_K_XL on native Splash. The weights never change. Qwen starts over for each of the 24 new NYC Green and Yellow Taxi samples, with two repetitions of three conditions. Each 4,096-trip sample is a different service and month in 2025. None is the teacher fixture.

| One new project per condition | Extra instruction |
| --- | --- |
| Standard | The original dbt and DuckDB skills alone |
| General | [A 624-token engineering checklist](study/interventions/general/SKILL.md) |
| From traces | [A 635-token guide distilled from the teacher runs](study/interventions/trace/SKILL.md) |

Both extra skills also appear in full in the prompt. This tests the effect of supplying the instructions. It leaves autonomous skill discovery open. The primary comparison uses the original verifier’s first-attempt decision after its dbt rerun. A successful product at the time limit counts. Only a rejected submission gets a separate 120-second repair. The [protocol](study/PROTOCOL.md) and [schedule](study/schedule.json) were frozen in commit `ab63eb7` before student evaluation.

All 24 new samples contain the clock-minute edge case. The samples have bad durations and negative fares but no unknown zones, negative distances or rows breaking more than one rule. Results cover the same engineering contract on those samples. [TLC source records](https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page) and the [sample manifest](study/heldout/manifest.json) identify the original files and checksums.

## What happened

The original verifier accepted **34/48** first projects with standard skills, **41/48** with the checklist and **42/48** with the trace guide. The guide led standard skills in both repetitions. Its margin over the checklist changed from three more passes to two fewer. A clean rebuild from empty storage passed for **29**, **33** and **36** projects respectively. [Read the full findings](study/FINDINGS.md), including the exact comparisons, uncertainty, timeouts, an example of a missing input and a check of the techniques Qwen used.

## Check the records offline

From the repository root, use a standard Python interpreter for the clocks, citations and published scores. The last two commands write a new summary to a scratch directory and compare it with the one the browser uses.

~~~sh
python3 -B pipeline/evidence.py verify-pilot
python3 -B pipeline/teacher_evidence.py verify
python3 -B pipeline/analyze.py --out .local/summary.json
cmp .local/summary.json pipeline/study/results/summary.json
~~~

For a full data check, install the locked Python 3.12 environment once. Later runs can use `uv sync --offline --frozen --all-groups` with a populated cache.

~~~sh
cd pipeline
uv sync --frozen --all-groups --python 3.12
.venv/bin/python -B transfer.py verify
.venv/bin/python -B lesson/check_evidence.py
.venv/bin/python -B reading.py --check
.venv/bin/python -B release_checks.py
.venv/bin/python -B closeout.py
.venv/bin/python -B rebuild.py 1-green-2025-02-standard
uv run --frozen --all-groups python -B -m pytest -q -p no:cacheprovider tests test_*.py
~~~

The test suite invokes dbt in child processes. Running it with `uv run` puts dbt on their search path. To use the environment directly, first run `source .venv/bin/activate` in the same shell.

The [analysis guide](ANALYSIS.md) defines the matched denominators, 12 month clusters, timing and repairs. [Export inspection](REBUILD.md) recalculates table values and ordered answers from the original inputs without running model-generated code. It covers rejected attempts too, so checking every product can return a nonzero exit even when the evidence itself is intact. [Browser engine](browser-build/README.md) documents the offline WebAssembly build.

`closeout.py` re-creates the staged input receipt for each assignment from the saved hashes. It also recomputes rule coverage from every row. The launch diagnostics come from the private request and event records. Codex’s fallback metadata message concerns its client-side model catalog. The requested model identifier, weight hashes and native engine are recorded separately.

To sample again from the original monthly files, run `.venv/bin/python -m codex_taxi_distillation_demo.tlc study/heldout --reproduce` from this directory. This optional step downloads all 24 full monthly files into the ignored source cache and checks that regeneration in a temporary directory yields the same manifest. A publisher revision can change the bytes.

## Run new generations

The checked-in recordings work without credentials or model weights. Live runs execute generated code and need an isolated development account, headless Codex and the [pinned native setup](../native/README.md). Run each command block from the **repository root**. Keep long-lived model servers out of the way. Only one local model job can own the engine at a time.

### Repeat the frozen comparison

Start with one new slot. Omitting `--limit` resumes from the first unfinished slot in the same output directory. Finished runs are never overwritten. Choose another directory for a separate experiment.

~~~sh
python3 native/runtime.py agent pipeline/.venv/bin/python -u pipeline/transfer.py run --out pipeline/.demo/new-study --limit 1
python3 native/runtime.py agent pipeline/.venv/bin/python -u pipeline/transfer.py run --out pipeline/.demo/new-study
~~~

Each run gets a new conversation, client home and working directory. We staged only the assigned skills and project inputs. The Mac itself was shared. Some runs looked for DuckDB extensions or dbt settings in the home directory. A fresh workspace does not prevent reads elsewhere on the host. For a stronger isolation test, run each project in its own disposable account or VM. Keep private logs out of Git.

### Review and analyze a new cohort

Wait until the direct Splash job exits. The [Quail review](TRACE_REVIEW.md) runs only after grading. The model sees command categories, signals and exit codes. A suggestion can be wrong and cannot change a score.

~~~sh
runs=pipeline/.demo/new-study/runs
reviews=.local/new-study-reviews.json
python3 native/runtime.py review vendor/quail-mlx/.venv-splash/bin/python -u pipeline/review_traces.py "$runs" --out "$reviews"
python3 pipeline/review_traces.py "$runs" --out "$reviews" --verify
pipeline/.venv/bin/python -B pipeline/evidence.py study --source "$runs" --reviews "$reviews" --out .local/new-study
pipeline/.venv/bin/python -B pipeline/closeout.py --raw "$runs" --root .local/new-study --report .local/new-study-execution.json
pipeline/.venv/bin/python -B pipeline/release_checks.py --root .local/new-study
~~~

The package requires every scheduled slot, verified review anchors and screened files. For private inspection only, run `pipeline/.venv/bin/python -B pipeline/evidence.py study --source "$runs" --partial --out .local/new-partial`. Use an unused output path. Private intermediates stay outside the release. Any new publication still needs human and automated privacy review.

### Extract a different skill from ten fresh teachers

This step makes hosted Codex calls, requires access to GPT-6.2 Sol, and is independent of rerunning the frozen comparison. It starts another experiment in `pipeline/.demo/`. The historical teaching files and the registered student schedule stay intact.

~~~sh
cd pipeline
.venv/bin/taxi-demo start
.venv/bin/taxi-demo prepare
.venv/bin/taxi-demo teachers --teacher sol --count 10 --parallel 10 --repairs 1
.venv/bin/taxi-demo distill
~~~

Look in the active experiment’s `artifacts/distilled-skill/` directory. The distiller requires at least two accepted teachers of one model. It validates links to commands and source files. A newly generated guide will differ, so use a separate design and schedule before evaluating that guide.

## Historical tools

[The August guide](HISTORICAL.md) documents the prior standalone demo and its LM Studio commands. [Inspecting the old examples](docs/INSPECTING_OUTPUTS.md) covers the original preserved products. The December study uses native Splash, a different model and a fixed paired evaluation. The [SQLite appendix](../distill/README.md) is a separate, smaller exercise.
