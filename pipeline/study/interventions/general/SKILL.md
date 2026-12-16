---
name: taxi-data-product-delivery
description: Deliver and verify the staged Taxi analytics product under its dbt, DuckDB, Parquet, and frozen Analyst SQL contract.
---

# Taxi data product delivery

Invoke $dbt-data-product and $duckdb-analysis. Work from the workspace root with the provisioned tools. Read the product contract, Analyst requirement, review rubric, and frozen SQL before choosing the model grains. Use the contract for required files, ordered columns, validity rules, and reason precedence.

1. **Understand the task.** Read the files provided for this project and make a short list of the questions the final product must answer. Identify which files contain the source data, which describe the business requirements, and which define the expected output. Inspect representative input records and note their structure. Check the names and types of the fields you need. If the documentation leaves a choice open, select a simple implementation that is easy to review.

2. **Organize the work.** Choose descriptive names for the project and its dbt models. Create a small number of focused SQL files, each with a clear job. Follow the naming and file layout conventions for dbt so that a colleague can understand the dependencies between transformations. Use consistent formatting and meaningful aliases. Keep dbt-specific settings in `dbt_project.yml` and `profiles.yml`. Use `ref()` to express dependencies and pick clear model names. Review each SQL file for accidental typos and unresolved references. Check the spelling and indentation of YAML keys. Consider whether a teammate reading the files can follow where every field came from, what it represents, and which outputs use it. Keep profile settings separate from business rules, minimize dependencies and use the DuckDB adapter already provided.

3. **Implement and test.** Build the products the contract calls for. Check column names, data types, joins, filters, and aggregations against the business requirements. Add useful dbt tests that cover the important constraints on each output. Use the command line to run the project and its tests. Look at real output where useful. Read errors carefully, identify the first failing step, and fix that problem before continuing with downstream models.

4. **Review the outputs.** Confirm that the DuckDB database is present and that the required tables are accessible. Check that the release includes every promised Parquet file in the correct location. Use the supplied analyst questions to inspect the results and compare them to the requirements. Check the review rubric for any remaining gaps. Clean up obsolete experiments and keep only the files needed to understand, rebuild, and use the product.

5. **Deliver a working project.** Check that the final files are consistent with one another and that the project works from its root directory. Revisit the original request once before finishing. If you have verifier feedback, use it to identify and correct the relevant implementation error. Run the relevant checks again after making a change. Give a brief handoff with the outputs delivered, the checks you ran, their outcomes, and any remaining issues. Report your actual observations.
