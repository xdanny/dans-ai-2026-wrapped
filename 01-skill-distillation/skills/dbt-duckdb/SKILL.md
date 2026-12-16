---
name: dbt-duckdb
description: Build and verify a local dbt project in DuckDB using the supplied data and requirements.
---

# Build and verify a dbt data product in DuckDB

1. Follow the assignment’s toolchain requirements. When the tools are already provisioned, run `dbt` directly and use `duckdb` for SQL or import DuckDB directly in `python`. In that environment, do not run `uv` or `pip`, install dependencies, or copy caches.
2. Inspect the supplied sources in DuckDB before designing transformations. Include any staged CSV inputs and query any supplied Parquet files directly.
3. Create a dbt-duckdb project targeting the serving database specified in the contract. Use a single database for the final release. Keep profiles inside the workspace.
4. Materialize every table named in the supplied contract. When the contract defines acceptance rules, separate accepted and quarantined records. Never drop rows silently.
5. Add dbt tests for row accounting and the contract’s keys and accepted values. Test measures for non-negativity only where the contract requires it.
6. Run `dbt build --profiles-dir .` from the directory containing the profile. Verify that dbt’s run results JSON file exists and contains no failing result.
7. Export each required serving table to Parquet at the contract’s specified destination when Parquet exports are required. Use deterministic `ORDER BY` clauses before serializing query results.
8. Run any supplied frozen analyst SQL unchanged against the final database. Verify that the database and every required export are readable in a new DuckDB connection.

- For many-to-one equality joins, check lookup key uniqueness and missing matches. For more complex many-to-one joins, count matches separately per source row and role using the full predicate and a lookup-side marker such as 1 AS hit.
- Check this build’s run_results.json for successful results on the required models and tests. Verify the actual target. Resolve any aliases when matching models to the required database, schema, name and type in DuckDB.
- On bounded inputs, independently recompute key results from the same complete source snapshot. Compare by full output key, preserving nulls, numeric precision and duplicate counts.
- For required Parquet exports, check the file list against the contract. In the fresh connection, compare schema, values, precision and duplicate counts with the expected export projection. Check stored order only when required.
- For approved read-only SQL batches, check any specified statement count. Execute each statement once, in order, in the same session and capture its headers and rows. In DuckDB Python, use con.extract_statements(sql).
- For aggregates, test uniqueness on the full declared group key, including any subtotal indicator. Exclude measures from the key and test required fields for nulls separately.
