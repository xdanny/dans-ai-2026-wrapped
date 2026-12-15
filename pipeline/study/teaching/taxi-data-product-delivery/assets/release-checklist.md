# Release checklist

- [ ] Read the product contract, Analyst requirement, review rubric, and frozen SQL. Check staged file digests against the receipt if supplied.
- [ ] Inspect both source schemas and ordered samples. Compare raw trip count with distinct trip IDs and check timestamp and measure edge cases before modeling.
- [ ] Use both zone lookups and the contract's first-failure order. Confirm that accepted and quarantined counts sum to raw count and that both ID multiset differences are empty.
- [ ] Run `dbt build --profiles-dir .`. Confirm that all required files and serving tables exist and the nonempty results list contains only `success` and `pass`.
- [ ] Independently compare facts, quarantine reasons, hourly and daily metrics, and the quality summary with the staged inputs. Confirm serving columns match the contract in order.
- [ ] Export every required table under `exports/` in deterministic key order. In a fresh read-only connection, read each Parquet file and compare its ordered rows with the serving table.
- [ ] Execute every frozen Analyst statement against the final database and fetch its results in the SQL's existing order.
- [ ] Review the supplied verifier's findings, including the independent dbt build. After a candidate repair, rerun the affected checks and the verifier. Require every finding to pass.
