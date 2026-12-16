# Skill transfer from Taxi to two retail projects

This registration covers 32 new headless Codex sessions. It excludes every earlier retail submission, including the unfinished June and July comparison. No time checkpoints enter the registration. The two projects share the same 15-minute limit.

## Primary comparison

I compare local Qwen4 with the base skill against the same model with six added instructions. A writer who had the two Taxi skills and no traces prepared the 344-token base. Ten Sol agents at `high` read those two skills and completed the same Taxi project. A different agent considered 103 screened commands and proposed nine changes. Three independent reviewers checked sources, failure cases and transfer. Further review refined the rules. The final screen removes two more filename searches and preserves all 28 citations.

The 593-token file contains the exact base followed by six reviewed instructions. The comparison measures this whole revision including its 249 extra tokens. A difference cannot identify the effect of any one instruction, separate the effect of length, or distinguish observed habits from reviewer refinements. The training weights stay fixed.

## Inputs and order

The source is UCI Online Retail. Earlier development used dates through 30 November 2011. I reserved 1–9 December 2011 for this restart. These are new examples of the two assignments. The earlier attempts informed the choice of assignments and the design of the review. The students see neither earlier work nor another run's files.

I assigned whole invoices by a deterministic hash to four disjoint samples. Samples A and B have 5,626 and 6,601 invoice lines. They cover sales, credits, invalid prices and a quiet day. They lack adjustments and bad signs. An extra 18-line portability check exercises those cases on passing builds. It never changes the primary grade. C and D start from 7,231 and 5,872 positive sales. Refunds, arrival order, voids, stale versions and corrections are simulated. The agent sees only the initial delivery.

Four conditions run twice per sample. I alternate the two tasks. Within each task, every condition occupies every position once and precedes every other condition once inside a four-build block. A sample's second run reverses the order of its first run.

| Condition | Model | Project skill |
| --- | --- | --- |
| alone | Local Qwen4 at `xhigh` | None |
| base | Local Qwen4 at `xhigh` | 344-token base |
| augmented | Local Qwen4 at `xhigh` | 593-token base plus six checks |
| sol | Hosted GPT-6.2 Sol at `high` | None |

All clients use a 500,000-token context configuration, compaction at 425,000, a fresh working directory, an ephemeral session, the same dbt and DuckDB tools and no web search. Both skill conditions prepend `Invoke $dbt-duckdb.` and a blank line. The first local request must contain the entire expected file at the assigned path or no skill for Qwen4 alone. For Sol we verify launch settings and the absence of a local project skill. The hosted request bodies are unavailable. Both clients get a fresh Codex home. Only the hosted client has a link to the existing sign-in. Both use a separate empty shell home. I verify the four built-in skill names and the assigned project skill, if applicable, on the first local request. The relay checks effort on all requests, uses a socket timeout longer than the build budget and records response statuses. A verified delivery does not establish that the agent followed the instructions.

## Outcomes

Time starts with Codex and includes all tool calls. The prompt does not reveal the deadline. After 900 seconds the launcher stops the process group. Only the files left at exit or cutoff count. A timeout can pass. A failure receives no retry. If the client fails before any model action or usage, preserve the failed launch separately and resume the same slot. Report interruptions. An append-only journal records starts, sealed submissions and any launches retired for lack of activity. Preserve the client records of those launches and never replace a run with a model action, skill receipt or token usage. Do not start grading until all 32 submissions are sealed. Incoming files, artifacts, effort, order and skill receipts are checked against the registration.

The Codex sandbox restricts writes. It does not prove that the agent read only the workspace. The launcher flags explicit references to hidden study locations and suspends grading if any occur. Inspect flagged parent paths and external commands before grading. Report any access to a hidden answer, disqualify the attempt and never rerun it. The scan covers recorded shell commands and cannot rule out indirect reads.

A pass requires unchanged inputs, four correct physical tables, four Parquet exports, three exact query results and a clean offline dbt rebuild with at least two passing tests. Each independent rebuild has 60 seconds. The incremental project must also pass an update, a repeat of that update and a correction on the same database. All four steps must reproduce the independently calculated tables and answers. The repeated update must leave them unchanged. New exports are required only on the first submission.

Report results separately by task. Match the four pairs by sample and repetition. Count both pass, both fail, augmented only and base only. Report how often each condition passes twice on the same input. Compare against Qwen4 alone and headless Sol as secondary references. For all attempts, report elapsed seconds, timeouts, command counts and token use. Include cancelled local generations from Splash. Mark missing measures explicitly. Compare medians across the same four attempts, including failures.

The cost estimator uses total time or usage for all attempts divided by the number of passes. It accepts a user-supplied preparation cost, including reviewer work. Without a pass there is no estimate. Different tokenizers, caches, hardware and providers complicate extrapolation. Four attempts on two files from one shop do not establish a general pass rate, cost saving or advantage over another model.
