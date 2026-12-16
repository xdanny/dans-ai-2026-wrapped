# Reproducing the dbt transfer pilot

This revision keeps the research code together. The default branch carries the three browser demos. No model is needed to inspect the recorded decisions.

## Design and inputs

[Sol’s five-step guide](skill/procedure.md) came from [ten taxi builds](../pipeline/study/teaching/traces/). A separate Sol session saw their 60 completed commands and outputs. The [extraction record](skill/derived.json) identifies the source lines. I saved the guide in [10888dc](https://github.com/xdanny/dans-ai-2026-wrapped/commit/10888dcd39df8438aa2fb91deb9967b09f6f582c) before writing the [retail assignment](brief/assignment.md).

The [protocol](protocol.md) and [original schedule](plan.json) were frozen in [d774894](https://github.com/xdanny/dans-ai-2026-wrapped/commit/d7748947eb3301e97ae474275d7d27558ca04adb). Compare local Qwen4 with and without the guide on the same file and repetition. The general checklist controls for length. Headless Sol runs the same task with the original prompt.

## Why the pilot has 64 builds

I reduced the scope to eight files for the team demo after 32 builds, before inspecting any scores. I selected the first eight complete groups in the original shuffled order. The first run of the ninth file was in progress when I stopped. I set it aside because its file is outside this sample. I kept all eight files for a second run in the order already assigned by the original plan. Each file has four conditions, with their order reversed on the second run. [The selection rule](pilot.py) reads only the original plan.

That gives 16 builds per condition on 178,151 distinct invoice lines. The prompts, input files, grader, tools and time limits stay fixed. Report paired passes, losses, ties, changes between runs and rebuild checks. Also show the comparison without the interrupted pair described below. These are descriptive results for eight files. The planned confidence interval and sign test for the full year do not apply.

[Online Retail](https://doi.org/10.24432/C5BW33) by Daqing Chen, UCI, 2015, is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [input manifest](data/manifest.json) records every transformation and checksum. The 24 files omit customer IDs, product descriptions and times of day. The original workbook is unnecessary.

## Verify the frozen source

Run these commands from the root of this revision with Python 3.12. They check the evidence and file hashes without making a model call.

```sh
python3 -B -m retail.distill
python3 -B -m retail.plan
python3 -B -m retail.pilot
```

The original plan digest is `17d6ef54de7b27745ebc959620e0f50fda7b7ac394722837a6f9881b7a642b4d`. The pilot selection digest is `626c85cac640ddad57721cc8611526ec6f6fba1a4cddfde92943404167d3abb9`.

## Repeat the experiment on an Apple Silicon Mac

Use a separate development account with no unrelated private files or production credentials. The agents execute commands and the grader runs submitted dbt projects. The launcher uses the macOS sandbox, the pinned Splash build, a local Qwen4 Q6 assembly with DFlash2 and a signed-in Codex CLI with access to Sol. The original client was `codex-cli 0.177.4`. The 16 hosted reference calls consume account quota.

Follow the [weight instructions](../native/weights/README.md) to set `QWEN_DIR` and `DRAFT_DIR`. The [Mac setup](../native/README.md) pins the Quail submodule and prepares the Python tools. Free the machine for one local model before starting. The preflight compares a Python calculation with a dbt project on each file and the separate 18-line challenge.

```sh
git submodule update --init vendor/quail-mlx
bash native/setup.sh
python3 -B native/runtime.py check
pipeline/.venv/bin/python -B -m retail.preflight .local/reference.json
cmp retail/preflight.json .local/reference.json
caffeinate -i python3 -B native/runtime.py agent pipeline/.venv/bin/python -B -u -m retail.pilot --run .local/retail-runs
```

The runner uses fresh workspaces and launches one agent at a time. It grades the files remaining after five minutes, even if the agent timed out. Running the same command skips finished builds and resumes grading saved submissions. Preserve any interrupted run separately. Repeat a launch only for a documented infrastructure failure before the model returned output or usage.

## Interruption in the recorded study

I paused the study during build 22, the first unguided Qwen4 attempt on January 1–15. The agent had completed 36 commands. I kept its workspace and graded those files once when I resumed. I estimated 115.7 seconds from the launch and stop times. The recorded `-15` identifies the SIGTERM I sent. I could not collect the process exit code.

The export marks this submission with `manual_pause`. The pilot keeps all 16 pairs. The browser also reports both pass counts after excluding this build and its matched guided build. A fresh experiment should let each agent finish or reach the five-minute limit.

## Check the results

```sh
pipeline/.venv/bin/python -B -m retail.pilot_results .local/retail-runs .local/review
```

The pilot analysis requires all 64 submissions in order. The export verifies each command log and input receipt against its recorded hash. Keep raw workspaces and sessions private. Inspect the exported JSON and rescan it before sharing. New runs can produce different answers.

The same revision includes the [SQL and RLVR records](../training/data/), [RTX 5090 reconstruction plan](../training/reproduction/README.md) and [Hyperplane workflow](../hyperplane/docs/WORKFLOW.md). To rebuild the compact records used by the browser, run the following from the root of this revision.

```sh
python3 -B site/training/_checks/derive.py
python3 -B site/workflows/checks/extract.py --write
node site/workflows/checks/archive.mjs
node --test site/workflows/checks/workflow.test.mjs
```
