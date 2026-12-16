# Follow a teacher's work

The ten Sol teachers each produced a dbt project in one attempt. All ten projects passed the outside verifier. Eleven of the 60 completed shell commands returned a nonzero exit code. The run results describe the final work, so a failed command can be part of a successful run.

## Check the evidence offline

From the repository root, use the standard Python 3 interpreter. The checks read the files in this checkout without executing the recorded shell commands, invoking models or contacting services.

```sh
python3 -B pipeline/teacher_evidence.py verify
python3 -B -m unittest pipeline.test_teacher_evidence
```

The [evidence map](taxi-data-product-delivery/assets/evidence-map.json) links nine procedures to 27 command citations. Resolve its 48 file references from [traces/](traces/). They point to 20 distinct files. The [index](traces/index.json) also includes the other three teachers' command streams and verification reports, for 26 payload files in all.

For an example, open [the command stream for 98253d53](traces/20261215-194950-sol-98253d53/attempt-1.events.jsonl). Line 14 records the DuckDB command that exited with code 2. Line 16 records the follow-up Python command using `db.extract_statements`, which exited with code 0. Its [outside verification report](traces/20261215-194950-sol-98253d53/attempt-1.verification.json) records the three Analyst query counts.

## Read the records

- Each `runs[]` entry in the index identifies the model, attempt, elapsed seconds, outside verifier result and two evidence files. File paths are relative to the index. The six cited SQL and YAML files retain their original bytes.
- JSONL line numbers start at 1. Each completed command retains its item ID, exact command and exit code. All other lines are `{}`. The checker also looks for `commandContains` in the cited command, ignoring capitalization because one SQL citation uses lower-case `except all` for `EXCEPT ALL`.
- Output excerpts include selected schema lines, row counts, diagnostics and dbt summaries. We stripped console colors and dbt timestamps and omitted unrelated output, messages and reasoning. An empty excerpt can mean the command printed nothing or that no lines met the release criteria. Verification reports retain checks and counts while omitting console tails and query samples.
- The [Quail review](../../TRACE_REVIEW.md) is a qualitative suggestion from Qwen4. The command index in `A1C5` starts at zero, so it refers to the sixth completed command of attempt 1. The index supplies the original file line and item ID too. Some reviews suggest assigning a rejection reason to every raw row. Only rejected trips should receive a reason. The outside verifier alone determines `passed`.

## What the hashes establish

The verifier recomputes each payload hash, all file and command links, the review inputs and each recommendation's reference. It checks the index and source receipts against SHA-256 values pinned in [the release script](../../teacher_evidence.py). This detects changes relative to the checked release. It cannot independently establish who produced the original files or whether a recommendation is correct.

The private source archive stays on the study machine. With that archive available, `python3 -B pipeline/teacher_evidence.py verify --sources` also validates the full native review records and regenerates the bundle in memory for byte-for-byte comparison. The `export` action requires the same screened archive. It creates a missing bundle and only verifies an existing one.
