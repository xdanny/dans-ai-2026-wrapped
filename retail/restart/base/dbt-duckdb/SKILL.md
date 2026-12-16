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
