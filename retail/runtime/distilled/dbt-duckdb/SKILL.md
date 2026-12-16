---
name: dbt-duckdb
description: Build and verify a dbt pipeline that transforms source files into DuckDB tables and Parquet exports.
---

1. **Inspect the input schemas** Read the assignment’s output contract, then run `DESCRIBE FROM read_parquet('input.parquet')` or `DESCRIBE FROM read_csv_auto('input.csv')` as appropriate. Run each inspection in a separate `duckdb -c` invocation and fetch a small sample ordered by the proposed key. Use the observed column types and values to write the staging queries. Schema and sample queries reveal type and key assumptions before the transformation depends on them.

2. **Classify rows in one place** When the contract requires accepted and rejected outputs, put the rules in a shared dbt model. Preserve unmatched rows with `LEFT JOIN` where lookups are required. Use an ordered `CASE` for any specified rejection precedence and `(predicate) IS NOT TRUE` when null must fail. Reference that model from both outputs using complementary null filters. A shared classifier gives each row a consistent disposition even when multiple rejection rules apply.

3. **Reconcile row identities** Write a singular dbt test that projects the input key and combines the keys from the accepted and rejected outputs with `UNION ALL`. Compare the input and combined key sets with `EXCEPT ALL` in both directions. Return every discrepancy from the test, then run `dbt build --profiles-dir .` when the profile is in the project directory. Comparing keys with multiplicity exposes dropped or duplicated rows even when the overall totals agree.

4. **Export and compare every row** Open the built database with `duckdb.connect(db_path, read_only=True)` and export each required relation using `COPY (SELECT * FROM relation ORDER BY key) TO 'output.parquet' (FORMAT PARQUET)`. Recompute the expected rows independently from the original inputs in Python. Query the database and `read_parquet(...)` in the same key order, then compare column names and row values. Independent recomputation catches errors that a faithful export of an incorrect database result would reproduce.

5. **Run query files through Python** If passing a SQL file through standard input makes the DuckDB CLI print usage and exit, read the file with `Path(sql_path).read_text()`. Open the built database with `duckdb.connect(db_path, read_only=True)`, iterate over `db.extract_statements(sql)`, and call `db.execute(statement).fetchall()` for each statement to capture its results. DuckDB’s Python parser handles statement boundaries and lets you fetch each query’s results without relying on CLI input handling.
