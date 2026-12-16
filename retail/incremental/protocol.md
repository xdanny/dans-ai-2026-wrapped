# Incremental dbt comparison

I planned this follow-up after scoring the single-file builds. Qwen4 alone had passed all four, so that assignment could not show an increase in its pass rate. This registration specifies a new assignment before its first measured attempt. The two studies have separate denominators.

## Inputs and assignment

The task is to maintain a sales and refunds database when a delivery contains only changes. The two panels use the second halves of June and July 2011. These were the next two distinct 2011 months in the earlier shuffled schedule that used the second half of a month and were outside the single-file pilot. Neither panel was part of the ten Taxi teacher builds. The earlier prompt-only study used the source data for a different task.

[Input generation](inputs.py) keeps valid sale dates, quantities, prices, markets and surrogate keys from the UCI Online Retail samples described in [the data manifest](../data/manifest.json). Refunds, versions, duplicate deliveries, correction dates, voids, changes of market and revised prices are simulated. The fixture keeps the original Saturday gaps. The same delivery sequence applies to all eight attempts on a panel.

Each agent gets a new directory containing only the first delivery, a period definition, the same [brief](brief/assignment.md), [output contract](brief/tables.json), [three SQL queries](brief/questions.sql), tool wrappers and the assigned skill if applicable. The two later files stay outside the workspace. Agents know the delivery rules and order. The Codex workspace restricts writes and the task prohibits reading outside the directory. This is not a guarantee of filesystem read isolation.

## Conditions and assignment order

Use exactly the two skill files, one-line invocation, tokenizer, models and runtime settings from the [single-file study](../runtime/long_plan.json). Qwen4 runs on local Splash at `xhigh` alone, with the distilled skill or with the general dbt control skill. Headless GPT-6.2 Sol runs at `high` with no project skill. Both clients use a 500,000-token context window with compaction set to 425,000 tokens. The local relay verifies the first request against the expected skill bytes and checks the model and effort on every request. Hosted Sol verification covers its launch settings and workspace.

The [runner](trial.py) schedules two files, two repetitions per file and four conditions per repetition. It runs June then July and reverses the order on the repeat. Across the four blocks each condition occupies each position once and directly precedes each of the others once within a block. All agents start fresh without a saved conversation, previous project or grade. The runtime can cache prompt prefixes.

Allow each agent 900 seconds of wall time for model responses and tool calls combined. Count timeouts and grade the files left at cutoff. Save attempts with output or usage. Preserve and document any failed launcher with no model output or usage before retrying only that slot. No intermediate snapshots, mid-run grades, best-of selection or feedback. Start grading after all 16 submissions are saved.

## Endpoints

The primary result is a pass on the whole project. Count all four attempts per condition. Verify staged-file hashes, then compare the four submitted DuckDB tables, four Parquet exports and three ordered query answers with an [independent Python calculation](oracle.py). A separate clean copy starts without the database, cached dbt artifacts or exports. Run only `dbt build --profiles-dir .`, allowing each external build 60 seconds. Keep the project and database between deliveries.

1. Rebuild the first delivery.
2. Replace the input with changes that include late refunds, corrections, voids and duplicate records.
3. Repeat the same delivery. All four tables and all three query answers must remain unchanged.
4. Apply another file with stale versions, new sales and refunds, and corrections including reversals of earlier voids.

Each step requires a successful dbt exit, at least one reported model and two passing data tests, and exact tables and query results. A warning status fails the check. The grader counts tests without judging their subject matter. Tables must be physical, in the main schema, with the required columns in order and compatible logical types. Integers must fit in a type of at most 64 bits in the database and the exports. The grader orders rows by the contract keys and compares values including multiplicity. Later exports are optional. The same grader applies to every condition.

Report the initial delivery, each rebuild, the total pass count and the paired outcomes by panel and repetition. Each phase is a separate diagnostic of the same four attempts, never an additional attempt. Record timeouts separately. Compare the distilled condition with Qwen4 alone as the primary contrast, with the control skill to account for extra instructions, and with hosted Sol as a reference. Report medians of elapsed time and token usage including failed attempts. Use all attempts when estimating machine time or token cost per pass. The local and hosted tokenizers, serving hardware and latency differ.

Two delivery histories with repeated attempts give descriptive results for this assignment. The new data, rules and delivery protocol all changed, so comparing studies cannot isolate the effect of complexity. The data cannot establish general reliability or actual cost savings.
