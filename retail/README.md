# Earlier dbt skill development work

This revision keeps the research code together. The default branch serves the three browser demos. You only need these tools to generate new runs or audit the original inputs.

These development runs are separate from the December comparison. The [single-file study](runtime/long_plan.json) finished all 16 submissions. I stopped the [incremental study](incremental/plan.json) during attempt 10 of 16 to test the reviewed skill from scratch. I kept its nine completed attempts out of scoring. Each model had 900 seconds for commands and responses. The grader then had a separate 60 seconds for each dbt build. Both studies use the same models, skills and reasoning settings. They have separate results.

## From Taxi traces to retail invoices

Ten fresh headless GPT-6.2 Sol agents at `high` built a Taxi data product concurrently. [The extraction script](runtime/extract.py) sent their [146 completed commands, exit codes and output excerpts](runtime/teachers.json) to a separate Sol session at `high`. It returned [five steps with source citations](runtime/derived.json). The retail assignment already existed. The prompt omitted it, and Sol used no tools during extraction. [Quail on Splash](runtime/review.py) sent only command tags and exit codes to Qwen4 at `xhigh`. Its [review notes](runtime/reviews.json) stayed outside extraction and scoring.

All ten agents read the same two files, [dbt-data-product](../pipeline/.codex/skills/dbt-data-product/SKILL.md) and [duckdb-analysis](../pipeline/.codex/skills/duckdb-analysis/SKILL.md). The extraction prompt included the opening lines of the dbt skill ten times. The [command excerpts](runtime/teachers.json) for Sol 07 and Sol 09, both at line 5, also contained all five numbered DuckDB instructions. For instance, the original skill required running the supplied SQL. The teachers used DuckDB’s `extract_statements` parser, which the new skill names explicitly.

The excerpts also contained text from the Taxi rubric and contract. The projection skipped file edits, including the dbt models and export scripts. The extracted skill recommends `CASE WHEN` and `COPY … FORMAT PARQUET`. Neither expression appears in the 146 commands. Sol supplied those details when it wrote the skill.

The [source check](runtime/lineage.py) reconstructs the teacher workspace receipt and the extraction input. It verifies the quoted fragments and the rendered skill. A citation identifies an example in a command. It cannot establish where every instruction came from. Neither retail study assigns the two original skills as a comparison condition. The general control is a separate checklist.

## Proposed follow-up

A separate trial would compare a skill based on the two starting files with the same file plus six reviewed additions. Neither measured study used this revision. The council [checked nine proposed rules](runtime/check_additions.py) on small, independent examples. Run `pipeline/.venv/bin/python -B -m retail.runtime.check_additions` with DuckDB 1.5.5 and fsspec 2026.7.0. The nine examples use in-memory data and simulated dbt records. On macOS, add `--dbt` to build a small meter dataset twice with dbt. The check matches an aliased table to its target, rejects records from a different target and rejects a manifest from a different invocation. These examples test the proposed checks. They cannot measure whether a model follows the instructions.

The [single-file assignment](brief/assignment.md) asks for a retail ledger, exceptions, a daily cashbook and product rankings. The inputs come from [UCI Online Retail](https://doi.org/10.24432/C5BW33), Daqing Chen, 2015, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [manifest](data/manifest.json) records the aliases, omitted columns, rounding and file hashes.

I excluded the prompt-only runs and a pilot that used low reasoning effort for Qwen4. The [registered comparison](runtime/long_plan.json) reuses the two files selected by the original random order, covering 39,980 lines in March and August 2011. Each gets two fresh attempts per condition, reversing the order on the repeat. All 16 attempts count, including timeouts.

| Condition | Project skill | Request |
| --- | --- | --- |
| Qwen4 alone | None | Retail assignment |
| Qwen4 with distilled skill | [Taxi procedures](runtime/distilled/dbt-duckdb/SKILL.md) | `Invoke $dbt-duckdb.` then the assignment |
| Qwen4 with control skill | [General dbt practice](runtime/general/dbt-duckdb/SKILL.md) | Same invocation and assignment |
| Headless Sol | None | Retail assignment |

I set Qwen4 to `xhigh` and headless Sol to `high`. Both use a 500,000-token context window. The [relay](runtime/harness.py) checks the reasoning effort before forwarding each local request to Splash. On the first request it also checks skill delivery. The complete skill message must match the name, path and bytes of the staged file. The two skills have the same metadata and token count. The baseline must send no skill. Sol goes directly to its hosted service. The [15-minute registration](runtime/long_plan.json) supersedes the earlier time limit. The [grader](grade.py) checks every output against the [reference calculation](oracle.py).

## Verify the inputs

Run from the root of this revision. The offline checks use Python 3.12 and the locked dependencies. The last two commands check the 300-trip reconstruction and rebuild the original Qwen3.8 dbt project on macOS with the toolchain described below.

```sh
(cd pipeline && uv sync --frozen --all-groups)
pipeline/.venv/bin/python -B -m retail.runtime.extract check
pipeline/.venv/bin/python -B -m retail.runtime.lineage .local/teacher-sources
pipeline/.venv/bin/python -B -m retail.runtime.long_trial
pipeline/.venv/bin/python -B -m retail.runtime.browser_sql .local/retail-sql
pipeline/.venv/bin/python -B -m retail.runtime.august --check
pipeline/.venv/bin/python -B -m retail.runtime.taxi_sql .local/august-sql
```

The 16-build plan has SHA-256 `52da600300dce207f87d34ed24b3214f3f144b66f158c6464d0436035becfd60`. Keep the original line endings and use a new output directory for each database.

## Run on an Apple Silicon Mac

Use a development account without unrelated credentials. The agents execute commands and the verifier runs their dbt projects. The recorded client was `codex-cli 0.177.4`. Four hosted builds require Sol access and account quota. The [native setup](../native/README.md) uses [local weights](../native/weights/README.md), Splash 1.8.0 and the pinned Quail submodule. Set `QWEN_DIR` and `DRAFT_DIR` first. Leave room for one active model.

```sh
git submodule update --init vendor/quail-mlx
bash native/setup.sh
python3 -B native/runtime.py check
pipeline/.venv/bin/python -B -m retail.preflight .local/reference.json
cmp retail/preflight.json .local/reference.json
caffeinate -i pipeline/.venv/bin/python -Bu -m retail.runtime.long_trial --run .local/long > .local/long.log 2>&1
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
pipeline/.venv/bin/python -B -m retail.runtime.results .local/long .local/review-long \
  --log .local/long.log --august .local/august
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

## Comparing the 15-minute submissions

Match runs by invoice file and repetition. Each of the four conditions has four attempts. Score only the files on disk when the agent exits or reaches the 15-minute limit. A timeout can leave a passing project, so report timeouts and grades separately.

The [timing protocol](runtime/time_budget.md) also registered an observation of work in progress. This took place outside the agent’s workspace. The launcher never interrupted a run or gave it feedback at that point. The exporter checks those files for integrity and omits the intermediate grades from the browser data. The earlier cohort has a different registration and cannot be exported with this command. You do not need to run it.

## Incremental updates to an existing database

Qwen4 passed all four single-file attempts without a skill. I designed the [follow-up](incremental/protocol.md) after seeing that result and froze it before the next 16 attempts. I kept the original Taxi skill, the control skill and their activation method. I changed the [assignment](incremental/brief/assignment.md), the months and the delivery format. These [June and July fixtures](incremental/data) use sales from the same public source with simulated refunds, late arrivals, corrections, duplicates and voids.

Each agent saw only its first delivery. The grader requires 16 final submissions before it will check the initial database and exports. It runs dbt on a clean copy, supplies changes, repeats those changes and supplies corrections. The database persists between builds. Each step must match the [independent calculation](incremental/oracle.py). All four steps count toward one grade per attempt.

Use the Mac setup above. The first three commands verify the registration, generated inputs, unit tests and reference project. The run command uses fresh workspaces and writes private records. Keep the log for verifying local effort and token counts.

```sh
pipeline/.venv/bin/python -B -m retail.incremental.trial
pipeline/.venv/bin/python -B -m retail.incremental.inputs
pipeline/.venv/bin/python -B -m retail.incremental.preflight
caffeinate -i pipeline/.venv/bin/python -Bu -m retail.incremental.trial --run .local/incremental > .local/incremental.log 2>&1
pipeline/.venv/bin/python -Bu -m retail.incremental.trial --grade .local/incremental
pipeline/.venv/bin/python -Bu -m retail.incremental.report .local/incremental .local/incremental-web --log .local/incremental.log --recheck
pipeline/.venv/bin/python -B -m retail.incremental.browser .local/june-database
```

The [exporter](incremental/report.py) checks submission hashes, skill receipts and usage. With `--recheck` it repeats all delivery steps and compares the new grades to the saved grades. Review the exported command excerpts for private material before sharing them.

The [browser example](incremental/browser.py) runs the reference project on June deliveries. It packages the incoming rows and the four tables after each build, so you can trace the same refund across all four steps in DuckDB.

## Run a dbt model in DuckDB

The browser reads a single SQL query for each available table. The original build grade still covers the whole project. A query can reproduce an incorrect result exactly.

To extract the SQL from your own completed 16 builds, use the same private directories as above. Pick a fresh destination.

```sh
pipeline/.venv/bin/python -B -m retail.runtime.model_replay .local/long/runs .local/model-sql --expect 16
```

The [extractor](runtime/model_replay.py) reads dbt’s compiled model files from each saved manifest. It replaces the Parquet reader with the original invoice lines, substitutes the two dates from `period.csv` and includes the agent’s upstream models as common table expressions. It runs each statement with file access disabled and no reference outputs in the database. It compares column names, types and all rows, including duplicates, with the original submission. It omits unverifiable queries. Inspect `submitted.json` before sharing. Keep `private-diagnostics.json` local.

Add `--teachers .local/fresh/runs` to check compatible teacher classifiers as well. This optional audit expects the structure of the recorded ten Taxi projects. It resolves the source relations and compares the 1,000 trips, accepted IDs and rejection reasons with each agent’s own exports. New teachers can choose other model names or SQL structures.

Some agents removed dbt’s target directory before submitting. For those projects the following optional step runs the original dbt build again on macOS, in a disposable copy with network access blocked. It only accepts previously successful clean rebuilds, checks input hashes again and saves the missing manifests to a private directory. For a partial manifest, the extractor can read the original compiled SQL from the saved target directory. In either case it still checks the SQL against the original submitted DuckDB database. No replay changes the benchmark grade.

```sh
pipeline/.venv/bin/python -B -m retail.runtime.compile_missing .local/long/runs .local/manifests
pipeline/.venv/bin/python -B -m retail.runtime.model_replay .local/long/runs .local/recovered-sql \
  --expect 16 --manifests .local/manifests
```


These checks run after scoring. The distillation input contained the recorded shell commands, exit codes and output excerpts. It did not include these additional model files. The browser also shows the tags behind each blind Quail review. To reconstruct them from a teacher’s private `events.jsonl`, call `project` in [review.py](runtime/review.py). The site checks each set of tags and the corresponding prompt against their recorded SHA-256 hashes.

## Measuring time and tokens

The primary comparison uses the 15-minute batch. Each of the four conditions has two attempts on each file. For elapsed seconds, command counts and each token measure, take the median across all four attempts, including failed builds and timeouts. Selecting one file and run changes the timing and token table. The chart always uses all four attempts per condition. A displayed difference subtracts the selected reference value from the row value before rounding. Differences between medians can differ from the median of paired differences. These are descriptive measures added after registration. They do not change the grading rules.

[The exporter](runtime/results.py) checks the hash of each Codex event file. It sums the `turn.completed` usage counters and checks the input and output totals against the submission receipt. For local builds it also joins the Splash start and finish records by request ID. Input, cached input and output must agree between the two sources whenever both are available. Splash records the generated tokens in cancelled requests. If Codex never emitted a final usage record, the exporter uses the Splash counts and leaves the reasoning count unavailable. The browser does not calculate a reasoning median from a subset of runs.

Input totals count earlier messages and tool output again on successive requests. Uncached input is total input minus cached input within each build. Reasoning tokens form part of the output count. Do not add them twice. Wall time includes calls to tools and excludes grading. A completed shell command counts even if it returned a nonzero exit code. The local and hosted models use different tokenizers, serving software and hardware, so these numbers cannot establish a hardware speedup or a price per task.

Pass `--teachers .local/fresh/runs` to the exporter when the ten original teacher workspaces are available. For each run it checks the event bytes against the SHA-256 digest in the frozen study. It also checks the token totals in each receipt. The separate distillation counts come from `runtime/derived.json`.

The price estimate uses rates supplied by the reader. A hosted job consumes uncached input, cached input and output tokens at separate per-million rates. The one-time cost adds the ten teacher jobs and the distillation job. If the reader already has the traces, only distillation counts toward setup. Divide setup by the number of expected uses. Charge each local attempt its share of setup plus measured wall hours at the selected machine rate. For each condition, divide the cost of all four attempts by the number of passing projects. If none pass, the cost per pass is undefined. These are estimates at the observed success rates, with no claim of actual billed savings.

The calculator also shows how many builds would need to share the skill for local runs to cost less per pass. Multiply the hosted cost per pass by the local pass rate and subtract the mean machine cost per local attempt. If that difference is positive, divide setup cost by the difference and take the first whole number strictly above that ratio. If the difference is zero or negative, reusing the skill cannot cover the one-time cost at those rates.
