# Runtime skill distillation for dbt and DuckDB

## Question

Does explicitly loading a skill distilled from Sol’s taxi traces change whether Qwen4 delivers a working retail pipeline? Evaluate Qwen4 with no project skill and the same Qwen4 with the distilled skill. Use a general control skill to check whether extra structured instructions alone explain the change. Use headless Sol without a project skill as a reference. There are no weight updates.

## Teaching data

Ten new headless GPT-6.2 Sol agents at `high` built the same Taxi project in parallel. Each built the project from 1,000 synthetic trips with the supplied dbt and DuckDB skills. Each submission passed the original verifier, an outside dbt build and an independent recomputation. A separate Sol session at `high` received 146 completed commands with exit codes and screened output excerpts. It had no access to the retail brief through the prompt and made no tool calls. It wrote five procedures and cited two commands per step. All ten command fragments matched. No skill content was edited after extraction.

The retail assignment and grader already existed. We kept them unchanged and isolated the extraction session from that material. The general control uses our earlier five-step text with a four-token wording adjustment for length. This controls for input length, name and activation method. It does not control for authorship or specificity. A separate Quail run used Qwen4 at `xhigh` on Splash to annotate command tags and exit codes. Neither the teacher nor the retail agents received those annotations.

## Selection

We excluded every launch from the earlier prompt-only experiment because it inserted instructions directly and used different context settings. We also discarded the first runtime experiment when we corrected Qwen4’s reasoning effort from `low` to `xhigh`. That experiment had eight recorded submissions and one interrupted launch. We selected the next two unused files in the original shuffled order before inspecting the grades. They start at positions 45 and 49 and cover March 16–31 and August 16–31, 2011. Together they contain 39,980 invoice lines. The December example is outside this sample.

Each file gets four conditions and two repetitions, for 16 builds. Preserve the relative order of these files and conditions from the original schedule. Reverse the four conditions for each file on the second repetition. Start each build in a new workspace and ephemeral Codex process. Use a fresh home per launch. Sol retains the existing sign-in. Do not supply prior workspaces or feedback. Cached prompts may persist. The workspace sandbox limits writes but can allow some reads outside the working directory.

## Activation and settings

Both skill conditions use the same explicit invocation, name, description and file path. The file is `.agents/skills/dbt-duckdb/SKILL.md` and the prompt prefix is `Invoke $dbt-duckdb.` followed by two line breaks. The body comes from the new five procedures or the general control. Each complete file contains 554 tokens in Qwen4's tokenizer and the body has 519. Both other conditions receive the task alone.

For each local run the launcher inspects the first request before sending it unchanged to Splash. Require an exact match between the skill bytes in Codex's skill message and the staged file. Reject unexpected skills, missing skills and mismatched prompts before inference. Retain the SHA-256 digest and response status. No HTTP body or credential is saved. The receipt demonstrates delivery to the model. Examine the execution trace for evidence of application. Hosted Sol uses its normal transport and has no project-local skill.

Configure both models with a 500,000-token Codex window and automatic compaction at 425,000 tokens. Check that the local server advertises the same window. Require `xhigh` reasoning on every Qwen4 request in all three local conditions. Reject any other setting before forwarding it. Check the effort and thinking status in the Splash request log. Run headless Sol at `high`. The Sol reference differs in reasoning effort, hardware, tokenizer, model and service latency. Compare the three Qwen4 conditions to study the skill. Measure agent wall time with models ready, excluding independent verification.

## Grading and analysis

All attempts get 300 seconds. Grade the submitted files once, including unfinished work at the time limit. Do not return feedback or run repairs. Verify all staged inputs and skill hashes. Require the submitted DuckDB database, four Parquet exports and three ordered query results to match an independent calculation. Require a clean offline dbt rebuild within 60 seconds with at least two passing tests and matching outputs. On a pass only, check the project against the separate 18-line input. Report this check separately.

Count passes out of four per condition. Match the same file and repetition across all four conditions. Report successes on only one side, both or neither for each comparison against the distilled skill. Report repeat outcomes, timeouts, normal-exit successes, tool calls and median time. Inspect successful commands for the parser name `extract_statements` and successful screened commands for `dbt build` followed by `&&` on the same line. As a separate diagnostic check individual test files for `UNION ALL` together with at least two `EXCEPT ALL` clauses. These are literal matches. Do not infer use or correctness solely from them.

Keep all attempts with output or usage. Retain client failures before inference as separate incidents and only repeat those after documenting the failure. If grading is interrupted, resume from the submitted files. Freeze this plan before scoring. Use descriptive counts on two files, without significance tests or claims of general improvement.
