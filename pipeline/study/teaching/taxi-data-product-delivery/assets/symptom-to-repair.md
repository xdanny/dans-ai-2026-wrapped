# Symptom to repair

## Observed recovery

Several accepted runs passed the export checks but received `usage: duckdb [DATABASE] -c SQL | duckdb --version` when they redirected the frozen SQL into the CLI with `-readonly`. They reopened `serving.duckdb` through Python with `read_only=True`, used `extract_statements` on the frozen file, and executed and fetched each statement successfully. See the command anchors under **Recover from CLI usage error** in [the evidence map](evidence-map.json).

## Troubleshooting advice for verifier findings

The copied verifier reports passed. Use this table to choose what to inspect if a future verifier reports a failure.

| Finding | What to inspect and rerun |
| --- | --- |
| Staged files changed or missing | Compare the staged file hashes with the receipt. Restore the original staged files from the supplied source and put changes in candidate files. |
| Outside dbt build or test failed | Read the failing model or test name and dbt output. Check the workspace-local profile and database target, fix the candidate model or test, then rerun the build and inspect the new result statuses. |
| Row accounting differs | Compare raw IDs with the combined fact and quarantine IDs in both directions, preserving multiplicities. Check whether a lookup dropped or multiplied rows and whether both branches use the same classification. |
| Serving rows or metrics differ | Compare columns and independently computed rows at the failed table's grain. Check first-failure precedence for rejects and minute boundaries, revenue, or group keys for metrics. Rebuild and re-export affected tables. |
| Parquet export differs | Re-export from the final database in contract key order. Reopen and compare full ordered rows, including duplicates. |
| Frozen Analyst SQL fails | Identify the failing statement. For a CLI usage error, use the observed Python recovery above. For missing columns or relations, repair the serving models against the contract and run the original SQL again. |
