# What Qwen4 took from ten dbt builds

Qwen4 passed **42 of 48** first attempts with a guide written from Sol’s traces. With the original dbt and DuckDB skills alone, it passed **34**. With a general checklist of almost the same length, it passed **41**.

The guide left a clear mark on the commands Qwen wrote. The advantage over a checklist was harder to establish. On the first repetition the guide led the checklist by three passes. On the second it fell two behind. If I were deciding whether to pay for ten teacher runs, I would try the checklist first and test the extra guide on another job before committing.

[Explore the results](../studio/index.html#results) · [Compare pairs](../studio/pairs.html) · [Scored receipts](results/runs.json) · [Calculations](results/summary.json)

## What crossed from one run to the next?

Ten parallel, headless GPT-6.2 Sol workers took the original Taxi assignment from scratch. Each turned the same 1,000 synthetic trips into a tested dbt project with five tables, five matching Parquet exports and three answers. All ten submissions passed. A separate Sol call read their actions and results. Its [635-token guide](interventions/trace/SKILL.md) traces five steps to [27 observed commands](teaching/taxi-data-product-delivery/assets/evidence-map.json).

The student ran locally on one Mac using Qwen4-35B-A3B-UD-Q6_K_XL, native Splash and no adapter. We held the weights, task, tools, time budget and two baseline skills fixed. One group received the guide, a second received a [624-token checklist](interventions/general/SKILL.md) and the standard group received neither extra. Both added skills were staged as files and included in full in the prompt. This tests the effect of supplying instructions. It leaves skill discovery and changes to model weights open.

The student received previously unseen samples from [NYC’s Green and Yellow taxi records](https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page). Each service supplied 4,096 sampled trips for each month of 2025. All 24 files include valid trips whose pickup and drop-off fall in the same clock minute. The 98,304 distinct input rows include 1,670 of these trips. Invalid durations and negative fares occur. Unknown zones, negative distances and simultaneous violations do not. That matters if the next project has a different mix of errors.

We matched by file and repetition. Each of the 48 sets had three fresh builds. Each build started a new conversation, client home and project folder. No previous solution, teacher source or answer key was staged. The Mac was shared. Several commands looked for DuckDB extensions or dbt settings outside their working folder. A clean project folder cannot enforce machine-wide read isolation.

The [protocol](PROTOCOL.md), [run order](schedule.json) and input hashes were fixed before scoring. Each order of the three conditions occurred twice per service in each repetition. The second repetition reversed the order within each file. We had already inspected the data and [checked that the assignment was feasible](input-check.json) before evaluation. The original guide came from synthetic work alone.

## How many projects passed?

| First attempt | Standard | General checklist | From traces |
| --- | ---: | ---: | ---: |
| Accepted by the original verifier | 34/48 | 41/48 | 42/48 |
| Repetition one | 16/24 | 19/24 | 22/24 |
| Repetition two | 18/24 | 22/24 | 20/24 |
| Passed with a normal exit | 33/48 | 41/48 | 42/48 |
| Passed an independent clean rebuild | 29/48 | 33/48 | 36/48 |
| Verdict changed between fresh runs of one file | 10/24 | 7/24 | 6/24 |
| Median time including tools | 115.66 s | 115.35 s | 92.04 s |
| Completed commands | 1,969 | 2,190 | 1,643 |

The first result is the registered outcome. At submission or the 300-second limit, the original verifier reran dbt against the delivered product and checked its contents. One standard attempt timed out with an accepted product. Its output token count is unknown. A single worker ran these builds in sequence. The local server could reuse prompt prefixes. Times describe this run on this Mac.

The **73.03-second** [recorded build](../timing/index.html) used standard skills on the smaller synthetic input. It sits outside all 144 projects. The August local run took 17m 40s and the earlier hosted Terra runs took 11m 56s and 8m 20s. Different models, tools, instructions and data prevent attributing the change to a single cause.

## Did the same files improve?

| Guide compared with | Standard skills | General checklist |
| --- | ---: | ---: |
| Only the guide passed | 13 | 6 |
| Only the comparison passed | 5 | 5 |
| Both passed | 29 | 36 |
| Both failed | 1 | 1 |
| Difference in percentage points | +16.67 | +2.08 |
| 95% month interval | +4.17 to +29.17 | −6.25 to +10.42 |
| Two-sided sign-flip p | 0.0781 | 1.0000 |

We kept both services and both repetitions of each month together. Each interval comes from 20,000 draws of twelve whole months with replacement. The other check asks how often reversing monthly differences would produce a gap at least as large in either direction. For standard skills that happened in 320 of 4,096 possible sign assignments. For the checklist it happened in all 4,096.

These calculations answer different questions. The first assumes the sampled months represent the variation of interest. The second assumes that swapping the direction of each month’s result is a reasonable model for no effect. Only twelve months contributed, and neighboring months can be related. The observed lead over standard skills is encouraging. Its size on another year, task or model is uncertain. [Calculation details](../ANALYSIS.md)

## A successful query and a reusable project are different tests

The original verifier accepted 117 submissions. **Nineteen of those failed the clean rebuild.** All nineteen delivered the right five tables, matching exports and all three ordered answers before we removed the database.

* In 16 cases dbt failed to build. Fourteen saved errors named a missing input schema or table. Two error summaries were truncated. In [one August project](../studio/traces.html#dataset=green-2025-08&rep=1&condition=general&line=92) Qwen created the input views by hand. The next build passed. A teammate starting from the files had no dbt step to recreate those views.
* In three cases dbt finished, but the five tables were in another schema. The original three queries could no longer find them by their expected names. [One July project](../studio/traces.html#dataset=green-2025-07&rep=1&condition=trace&view=checks) had `serving.trip_facts` where an analyst needed `trip_facts`.

The independent audit checked both the submitted data and a new build on the original inputs. Only the original verifier could grant one 120-second repair. These 19 therefore received no second attempt. We cannot infer how many would have recovered.

| End of the allowed repair round | Standard | General checklist | From traces |
| --- | ---: | ---: | ---: |
| Rejected projects repaired successfully | 11/14 | 4/7 | 5/6 |
| Final accepted projects | 45/48 | 45/48 | 47/48 |
| Final products passing the independent check | 40/48 | 36/48 | 40/48 |

Two repairs with the trace guide hit their time limit. One left a passing product. Across all 171 attempts, the two checks disagreed 21 times. Every disagreement went in the same direction. The project passed with its existing database and failed the independent audit.

## Which instructions reached the code?

We looked for three patterns after seeing early work. These are exploratory text searches. A matching command can include quoted code. A different implementation can do the same job without a match.

| First-attempt pattern | Standard | General checklist | From traces |
| --- | ---: | ---: | ---: |
| Successful command mentions `extract_statements` and the question file | 1/48 | 0/48 | 48/48 |
| Test compares trip IDs with `UNION ALL` and two `EXCEPT ALL` operations | 0/48 | 0/48 | 46/48 |
| Successful command mentions the input receipt and SHA-256 | 38/48 | 40/48 | 48/48 |

[Follow the parser from a teacher to a student](../studio/index.html#uptake). Six guided submissions still failed on their first attempt. Copying a useful technique can coexist with errors elsewhere in a project. [Exact search rules](../markers.py) · [Every match](results/markers.json)

The pinned Quail submodule reviewed a limited description of each trace after scoring. It saw the order, command categories, recognized output signals and exit codes. A note suggests where to look. It cannot change a grade. [Inspect or annotate](../studio/traces.html)

## What I would test next

I would lock the guide and checklist again, change the engineering contract and use an empty-database build as the acceptance rule. I would test whether a smaller guide that only teaches parsing and row accounting preserves the observed behavior. I would also give each run its own isolated machine and check whether an agent can discover the skill without the full text in the prompt.

The [reproduction guide](../README.md) includes the offline checks, original data source, model instructions and commands for a new comparison. [Execution checks](execution.json) cover every fresh workspace, prompt and launch. Raw logs and user paths stay out of the public package.
