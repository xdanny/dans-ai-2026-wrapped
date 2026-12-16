---
name: taxi-data-product-delivery
description: Deliver and verify the staged Taxi analytics product under its dbt, DuckDB, Parquet, and frozen Analyst SQL contract.
---

# Taxi data product delivery

Invoke $dbt-data-product and $duckdb-analysis. Work from the workspace root with the provisioned tools. Read the product contract, Analyst requirement, review rubric, and frozen SQL before choosing the model grains. Use the contract for required files, ordered columns, validity rules, and reason precedence.

1. **Profile both sources.** Use DuckDB `DESCRIBE SELECT *` over `read_parquet` and `read_csv_auto` to confirm column names and types. Compare `count(*)` with `count(distinct trip_id)` and inspect key-ordered samples. Inspect the minimum tip. A positive duration can have a zero minute difference. Use timestamp comparison for validity and `date_diff('minute', pickup_at, dropoff_at)` for the published measure.

2. **Classify once and reconcile IDs.** Left join the staged lookup separately for pickup and dropoff so unmatched trips reach classification. Assign the first failing reason in contract order. Split on reason presence to produce facts and quarantine. Derive hourly and daily metrics from facts at their contract grains, and count quarantined rows by reason. Check that raw count equals accepted plus quarantined. In a singular dbt test, combine published IDs with `UNION ALL` and use `EXCEPT ALL` in both directions against raw IDs. Both differences must be empty, which also checks multiplicities.

3. **Build and inspect results.** Materialize the required serving tables in `serving.duckdb`. Test non-null and unique trip keys, allowed quarantine reasons, duplicate metric grains, negative fact distance, fare and minutes, and nonpositive aggregate counts. Run `dbt build --profiles-dir .`. Require a nonempty `target/run_results.json` with every status `success` or `pass`.

4. **Publish and compare.** Drive exports from the required table list. Use DuckDB `COPY` in Parquet format with explicit ordering by trip ID, metric grain, or reason as appropriate. Reopen the database read-only and use `read_parquet` to compare each export's ordered rows with its serving table. Check column names in contract order. Independently derive expected facts, rejects, metrics, and reason counts from the staged files, then compare ordered rows. When reproducing minute differences independently, truncate both timestamps to minutes before subtracting.

5. **Execute and verify.** Open the final database read-only, parse `model-inputs/analyst-questions.sql` with DuckDB Python's `extract_statements`, and execute each statement as written. This also recovered runs where CLI input redirection returned a usage error. If a staged receipt is provided, compare its SHA-256 digests before handoff. Use the supplied verifier's findings to identify the failing artifact or check. Repair candidate files, rerun affected checks and regenerate exports after serving changes, then require a fresh verifier pass. See [release checklist](assets/release-checklist.md) and [symptom to repair](assets/symptom-to-repair.md).
