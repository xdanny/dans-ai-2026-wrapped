# Can advice from ten Taxi builds help an agent close the books for an online shop?

**Frozen before the first retail run.** The primary comparison is local Qwen4 with and without the procedure. We count the share of first attempts that deliver the required data and rebuild from an empty database. The secondary comparisons ask what a similar amount of ordinary advice buys and how headless Sol performs on the same retail tasks.

## What reached the model

The ten original headless Sol teachers built dbt pipelines on 1,000 synthetic taxi trips. Their observable traces contain 60 completed commands. A separate GPT-6.2 Sol call saw those records and outcomes. It received no target dataset, brief or proposed scoring rule. It wrote five steps and cited two real commands for each. The guide was committed as `10888dcd39df8438aa2fb91deb9967b09f6f582c` before we wrote the retail contract. The study designers already knew the intended retail domain when they asked for the generalization. The original, taxi-specific guide was never passed to these students.

Three groups use the same local Qwen4-35B-A3B-UD-Q6_K_XL weights, Splash configuration, headless Codex client and dbt / DuckDB tools. A fourth runs headless GPT-6.2 Sol at low reasoning effort. All four get the identical base request and project inputs. The guide groups receive a prompt suffix containing the complete text. The 515 tokens are counted on the locked Qwen tokenizer before chat framing.

| Arm | Extra guidance |
| --- | --- |
| A · Qwen4 | None |
| B · Qwen4 with skill | The five-step procedure from ten Taxi traces, 515 tokens |
| Qwen4 with checklist | Five general engineering steps, 515 tokens, written independently of the retail answers by the experimenter with knowledge of the procedure |
| Sol reference | None |

This tests whether supplying a procedure changes delivery. Skill discovery and weight updates are outside this test. The additional advice differs in content and authorship. Sol is a reference point, with different model and service characteristics. We do not assume that it wins.

## New task and fixed assignments

[Online Retail](https://doi.org/10.24432/C5BW33), Daqing Chen, UCI, 2015, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Use every invoice line from December 2010 through November 2011. Assign stable invoice and product aliases, remove customer IDs, descriptions and times, group countries into UK and Overseas, and round each unit price to whole pence, half up. Use dates 1–15 and 16–end in each month. The 24 nonoverlapping files hold 516,384 records. Cancellations reduce revenue. Quiet days must carry the balance forward. Sales and refund magnitudes must stay separate. Rank products within each market with ties. The four outputs, three queries, types and precedence are fixed under `brief/`.

Each of the 24 files gets two independent launches of each condition. Each of the 24 orderings of the four conditions appears once in the first repetition. Reverse that ordering per file for the second repetition. Use pseudorandom order with seed 20261216. All 192 projects start sequentially in empty workspaces with new processes and no resumed conversations. Local Qwen uses new client homes. Sol retains its existing signed-in client and uses ephemeral sessions. Workspace isolation on one Mac does not guarantee machine-wide read isolation. Only the brief, input and tool wrappers are staged. No grades, reference implementation, prior solutions or other agent conversations are supplied. Prompt caching may persist. Durations include the agent’s commands, exclude grading and model startup and describe this machine and service.

## What counts as a pass

At submission or 300 seconds, keep the delivered directory. A timeout counts as a pass only when its files already satisfy every condition. No feedback or repair round. Count failures even if the agent says it succeeded.

1. The files we supplied still match the original hashes.
2. All four physical tables in the submitted database and all four Parquet exports match independently computed names, types and every row, including duplicates. All integer widths are accepted. Compare the three ordered SQL results too.
3. Copy the project without the supplied input, caches, exports or database. Restore the original input and run `dbt build --profiles-dir .` with a separate 60-second limit and no network. Require a zero exit, at least one model, at least two dbt tests, success for every result and the same four tables and three answers. Test count and execution are checked mechanically. We make no claim that every test is meaningful.

**Portability check.** After a pass only, try one fixed separate 18-line synthetic period including ties, quiet endpoints, negative-only sales balances, invalid signs and overlapping rules. Report successes out of all 48 original launches, with skips distinguishable from attempted failures. This cannot change the primary outcome. A hand-written dbt reference and an independent Python calculation agreed on all 24 files and the challenge before testing. The real data never exercise `bad_sign` as the first failure.

## Evaluation and stopping

Pair by file and repetition. Count guide-only passes, comparator-only passes and ties. The difference in pass rates is the difference of those first two counts divided by 48. Keep all four pairs in each calendar month together for the 95% percentile interval (20,000 draws of 12 whole months with replacement, seed 20261216). Also report the two-sided proportion of all 4,096 monthly sign reversals at least as extreme as observed. One business contract, 12 months and time dependence limit generalization. Report repeat changes, normal-exit passes, timeouts, command counts and median elapsed seconds. Show a behavioral check of the procedure through literal references to `extract_statements` in successful commands and the use of `UNION ALL` and two `EXCEPT ALL` operations in test files. String matches can miss equivalent approaches and can match quoted examples.

Finish every registered slot. Keep failed launches with model output or a timeout. If a client or service fails before generating anything, preserve the interruption separately and rerun that slot under the same settings. If grading is interrupted, use the saved submission without regenerating it. Disclose infrastructure interruptions. No outcome-based changes to the task, scorer, order or prompts.
