# Check a saved Taxi submission

Start in `pipeline/` with the project's Python 3.12+ environment. Use `uv sync --frozen` once if you need to install dependencies. With a populated uv cache you can add `--offline`. The checks use the files in this checkout and need no model, API key, original run directory or running service.

## Inspect the saved data

```sh
.venv/bin/python rebuild.py 1-green-2025-02-standard
.venv/bin/python rebuild.py 1-green-2025-02-standard --attempt 1 --json
mkdir -p .demo
.venv/bin/python rebuild.py --all --json > .demo/taxi-export-checks.json
```

Choose a `run_id` from `study/results/runs.json`. The default is attempt 1. Select `--attempt 2` only for a run with a recorded repair. Use `--root PATH` for another results directory in the same format. The schedule, held-out data and contracts always come from this checkout. `--all` checks each recorded attempt, including rejected submissions. The report gives coverage out of 144 runs and flags partial releases.

**This checks the original saved Parquet exports. The published student bundle omits the original database files.** No submitted SQL, macro, script or plugin runs during inspection. The checker verifies the registered slot and receipts, hashes the selected trace and Parquet objects, and checks the held-out input hashes and frozen contract files. It loads only the five contract exports that the submission supplied into a new temporary DuckDB database.

`recheck.snapshot` independently derives the expected facts, quarantined trips, hourly pickup metrics, daily route metrics and quality summary from the raw trips and zones. It compares rows by key and checks the three ordered Analyst answers. As in the original audit, money is compared to the cent and average durations allow a small floating-point tolerance.

| JSON field under each `checks[]` entry | How to interpret it |
| --- | --- |
| `historical` | Original verifier, independent audit and receipt decisions. These stay unchanged. |
| `missingExports` | Files the attempt never supplied. Other tables and unaffected questions can still be checked. |
| `savedExports.tables` | `contractDelta` counts row differences from inputs. Here `exportDelta` checks the temporary copy against its own source. |
| `savedExports.queries` | Ordered answers from the saved exports. When an answer differs, `expected` shows the reference rows. |
| `recordedAnalyst` | Comparison with the recorded submission's columns, row count and ordered rows. Each result is `match`, `different` or `unavailable`. |
| `rebuild` | Empty unless you explicitly request execution of trusted code. |

An earlier rejection can coexist with correct exports, for instance if a dbt test failed. A matching answer alone cannot establish that the submitted database was complete or reproducible. The hashes check consistency within the release. Use a trusted checkout for the release itself.

## Extract files for inspection

```sh
.venv/bin/python rebuild.py 1-green-2025-02-standard --extract "$HOME/taxi-review"
```

Choose a **new directory** under an existing parent outside the study, results, contracts and private experiment folders. The checker writes copies of the retained project text, frozen `input/`, `model-inputs/` and available `exports/`. It rejects symlink paths and existing destinations. Helpers are plain files with no executable bits. Treat the contents as untrusted code.

## Optional trusted dbt rebuild

**Only use this command after inspecting and trusting the project.** dbt, macros, hooks and plugins can execute code with your account's permissions. The temporary directory and reduced environment provide no security sandbox. Use a disposable isolated machine without credentials or network access if needed. Skip this step if you only want to inspect data.

```sh
.venv/bin/python rebuild.py 1-green-2025-02-standard --rebuild-trusted --json
```

This opt-in works for a single attempt. The checker stages a new copy from the release, ignoring any edits in your extracted folder. It starts with no serving database, populated exports or dbt cache. It runs `dbt build` with the retained project and profile, requires successful models and tests, then checks the input files again. The timeout is 180 seconds. It never replays recorded shell commands.

The checker compares the fresh database with the original Parquets and the independent reference in a separate directory. Here `rebuild.snapshot.tables.*.exportDelta` compares rebuilt table values with the original exports, even if the build wrote new exports. A missing helper, failed dbt test or incomplete source can prevent a rebuild.

## Exit codes

- `0` means the selected exports matched the inputs and every available recorded answer. Any requested trusted rebuild also passed.
- `1` means a product check failed. This includes missing exports, changed answers or a failed trusted rebuild. A batch that includes incomplete attempts can legitimately return 1.
- `2` means invalid arguments or evidence, such as a changed hash, missing referenced object, unsafe path or unknown slot. The diagnostic goes to standard error.

To test the checker with small synthetic inputs and a hand-written dbt project, run `.venv/bin/python -m pytest -q test_rebuild.py`.

One student converted its staged Parquet into a full CSV seed. Files over 250,000 bytes are rejected except for a bounded `seeds/taxi_trips.csv`. The publisher and extractor independently recreate that file by reading the registered month's Parquet, ordering by trip ID and writing a CSV with a header. Every byte must match.
