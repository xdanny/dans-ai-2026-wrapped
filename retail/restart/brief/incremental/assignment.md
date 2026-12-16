# Incremental sales and refund accounting

Finance receives new and corrected sales and refunds for one reporting period. Each delivery **replaces** `input/changes.parquet`. It contains only the changes. Earlier files will be gone. `input/period.csv` has one row with inclusive DATE bounds `first_day` and `last_day`, fixed for the life of a database.

## Event state

* Each Parquet row contains `event_id`, `version_no`, `kind`, `sale_id`, `booked_on`, `market`, `units`, `unit_pence` and `voided`. Types and output column order are in `brief/tables.json`. There are no nulls. All dates fall within the period. Units and versions are positive integers.
* A sale has `kind = 'sale'`, `sale_id = event_id`, market `UK` or `Overseas` and a positive price in whole pence. A refund has `kind = 'refund'`, a sale ID, market `'-'` and price 0. Its sale might arrive later or never. Event IDs are unique across kinds. The kind and sale ID of an event never change.
* Keep one row per event in `events`. Use the greatest version number seen across all deliveries, including the current file. Equal versions are identical. Lower versions can arrive later. Preserve every field of the chosen row, including voided events, to prevent stale updates from reviving them. A higher version can reverse a void.
* Each build must reflect the complete current state. Do not append the same refund twice. A correction can change earlier dates, prices, markets or units. A voided event belongs only in `events`.

## Reports

Keep every active sale in `ledger`. Classify each active refund once, in this order.

1. If its sale is missing or voided, put it in `exceptions` with reason `missing_sale`.
2. If its date is earlier than the sale date, use `before_sale`.
3. For each sale, order the remaining candidate refunds by `booked_on` then `event_id` ascending. Sum their units through the current refund. If this exceeds the sale units, use `over_limit`. Include previous over-limit candidates in this running sum. Exclude missing-sale, before-sale and voided refunds. Never split a refund.
4. Put the remaining refunds in `ledger`. Use the current sale's market and price. Keep the event's own ID, kind, date, sale ID and positive units. The signed `net_pence` equals units times sale price for sales and the negative of that product for refunds.

Produce a `cashbook` row for every date in the period for **each** market, including quiet days. Compute sales and refund totals as nonnegative magnitudes. Subtract refunds from sales to get `net_pence`. In each market, `balance_pence` is the sum of `net_pence` from `first_day` through that day, inclusive. Recompute affected rows after any change.

## Delivery and grading

Run `dbt build --profiles-dir .` at the project root. Write `serving.duckdb` with the four physical tables in schema `main`. You may add helper tables or views. Include at least two passing dbt data tests covering accounting and reporting. Unit tests do not count toward the two. A test result of `warn` fails the check. Use relative paths. For this initial delivery, also export all four tables to `exports/<table>.parquet` and run the three queries in `brief/questions.sql` unchanged. Leave the database and exports for the initial delivery on disk.

An independent check starts with a clean project copy. It removes all Parquet and DuckDB files, caches, logs, exports and inputs. It restores the initial inputs and runs only the same dbt command. It rebuilds the initial delivery, replaces `input/changes.parquet` with a later delivery, repeats that exact delivery, then replaces it with another update. The database persists between commands. Each step must pass the tests and reproduce all four expected tables and three query answers. The repeated delivery must leave the table contents unchanged. Later exports are optional. No scripts or manual steps run between builds. To simulate updates yourself, make a temporary copy in a subdirectory of this workspace and remove the copy before finishing.
