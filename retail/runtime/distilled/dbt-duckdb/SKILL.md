---
name: dbt-duckdb
description: Build and verify a dbt pipeline that transforms source files into DuckDB tables and Parquet exports.
---

1. **Profile the raw inputs** Read the contract, then profile each input with `DESCRIBE`, a key-ordered sample, `COUNT(*)`, `COUNT(DISTINCT key)`, and filtered counts for nulls in required fields. If `duckdb -csv -c` exits with code 2 and prints usage, open `duckdb.connect()` in Python and run each probe separately with `con.execute(query).fetchall()`. Profiling the raw files establishes their types and shows whether candidate keys cover every row before you build joins.

2. **Classify each source row once** Verify lookup key uniqueness, then use `LEFT JOIN` to retain unmatched rows. Assign one rejection reason with `CASE WHEN` clauses in contract order. Use `predicate IS NOT TRUE` where null must fail. Split on whether the reason is null, assert `raw_count = accepted_count + rejected_count`, and aggregate accepted rows at the declared grain. A shared classifier applies the same precedence to both branches and lets you reconcile them to the source count.

3. **Build and test before exporting** Add dbt data tests for the declared grain, required values, and measure constraints. Run `dbt build --profiles-dir <profile-dir> --no-partial-parse` against the intended DuckDB target. Gate the export command on build success with `&&`. For each required Parquet export, use `COPY (SELECT … ORDER BY …) TO … (FORMAT PARQUET)` with a deterministic sort key. Gating publication on the build prevents failed models or tests from triggering a new export.

4. **Verify outputs against the source** Check model and test statuses in `run_results.json`. Independently recompute expected rows and aggregates from raw inputs using the contract’s null and numeric semantics. Reopen DuckDB read-only, check the required tables and files, and read exports with `read_parquet(?)`. Compare column names and types via `cursor.description` and complete row contents in the same deterministic order. An independent source calculation catches transformation errors that can appear identically in DuckDB and its exports.

5. **Run the supplied consumer SQL** Open the finished database with `duckdb.connect(path, read_only=True)`. Parse the supplied SQL with `connection.extract_statements(sql)` and verify the expected statement count. Execute each statement unchanged and report its label when present, column headers from `cursor.description`, and rows in the order returned by the query. Running the supplied queries against the finished database verifies that consumers can use the published schema.
