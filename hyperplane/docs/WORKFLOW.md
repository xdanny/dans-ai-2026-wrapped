# Operating the Hyperplane workflow

The [supervisor](../scripts/autonomy.mjs) does the repeatable work. It calls a real Hyperplane API, waits for SDK work, checks the game through a browser, creates revision tickets and stops on a release decision. You can follow the same state on [the Board](http://127.0.0.1:46251/board) and in [the live view](http://127.0.0.1:46252/). A supervisor can investigate a stop without deciding how either playtester should vote.

## Live setup

Use an isolated, single-user host or virtual machine for live runs. The Board exposes a terminal and trusts direct local connections. Other accounts on a shared machine can reach local ports. Do not forward the Board or the monitor through a proxy or tunnel. The recorded browser edition needs neither service.

The tested host was Linux x86-64 on a non-root account. Use Bash, Node 22.23 or later, npm, Git, curl, tar, a C toolchain if your platform needs one, Chromium system libraries and a few GB of local disk. Use a Codex account with access to `gpt-6.3-astra`. Sign in locally with your normal Codex client before launching a live workflow. Keep credentials outside this folder.

```sh
./lab setup
./lab run
```

Setup installs locked packages and Chromium, checks for software WebGL2 and builds the included Hyperplane application. It will install a verified local Go toolchain on Linux x86-64 when needed. On a minimal Debian or Ubuntu host missing `libasound.so.2`, setup tries to extract the package under `.lab/libs`. It never uses sudo or changes a system PostgreSQL service. The database uses a private Unix socket, no TCP listener, a private data directory and no external database URL. Web services bind to loopback. Keep them private.

The first live run can take well over an hour. Each candidate uses two AI reviewers and four attempts per reviewer. Each attempt uses separate decisions for the launch and the mid-flight action. Each persona makes a final independent assessment. That is 18 review turns per candidate, before the release workflow and any new implementation. The complete campaign runs at real speed. Allow the terminal and browser processes to keep running.

## A complete cycle

1. **Approve a pitch.** [The original workflow](../workflow/concept.json) asked a headless, low-effort Astra document node to invent one game from scratch. Two high-effort check nodes each read the pitch. Neither depended on the other. The [Board adapter](../scripts/board.mjs) requires matching document hashes, separate conversations, successful checks with confirmed findings and no failures.
2. **Choose the starting point.** On an empty lab `./lab run` verifies and reuses the [approved original](../evidence/concept/run.json). Its SHA-256 is fixed in the adapter. `./lab run --fresh-pitch` instead starts with the [new production brief](../workflow/fresh-pitch.md), retaining Pippa, the title and measurable campaign rules. It calls fresh concept reviewers. An existing workspace resumes its selected concept. A failed concept stops before tickets. On a stopped lab, save the evidence you need and use `./lab reset` before trying a new pitch.
3. **Build from briefs.** Hyperplane creates [four dependent tickets](../workflow/board.json). The first worker receives the pitch, reviews and portrait. The remaining workers build the pilot, stage and controls on top of the earlier work. Fonts are supplied for interface work. No implementation is copied from the packaged final game. The host supplies pinned Three.js files when inspecting and packaging.
4. **Inspect each handoff.** The [dispatcher](../scripts/dispatch.mjs) checks the lane, expected ticket, SDK run, review state and workspace hash. [Host checks](../scripts/inspect.mjs) run the candidate’s physics tests, render the pilot and stage, then complete a keyboard flight as the game comes together. The Board update uses the recorded run and row timestamp. Passing this step admits the next ticket. The release vote comes later.
5. **Freeze the build.** [The packager](../scripts/versions.mjs) hashes the exact game code, assets and library. Both browsers serve those bytes. It refuses to overwrite a previously captured version.
6. **Let two AI roles play.** The [playtest script](../scripts/playtest.mjs) opens one fresh Chromium profile per role. For each of four experiments the [persona](../scripts/reviewer.mjs) sees real frames and telemetry and chooses an action from a constrained set. The [operator](../scripts/controller.mjs) drives keyboard and menu controls. It can follow the visible aim cue on the AI’s request. It pauses with P while the AI inspects an in-flight image and chooses a jet input or a coast. A bonus tap can be requested on the visible timing window. The AI sees the resulting captures and events. It may read its own prior requests. It never receives the other role’s verdict. Each new decision uses a fresh SDK thread.
7. **Collect the verdicts.** Both roles must have reached a blossom and independently approve that exact build with no required changes. Both may still note optional refinements. They assess the sampled gameplay only. They never adjudicate duration or distribution. The supervisor always budgets for at least one revision and a fresh round of play, even if the prototype wins both votes.
8. **Time an accepted candidate.** On an approved revision, a separate [browser pilot](../scripts/timing.mjs) plays the complete campaign. It uses Enter, arrows and Space. If the starting angle needs adjustment, it [follows the dial](../scripts/dial.mjs) to the middle of a green range. It checks that the power is still full after release, records the selected route and coasts. It imports no game code and cannot teleport, read a solution table, change the seed, edit game state, skip the clock or issue a direct success event. It reads snapshots through the game’s telemetry function. No review deliberation counts toward playtime.
9. **Ask Hyperplane to check release.** [The saved workflow](../workflow/release.json) runs on every version. A document node summarizes the observations. A task writes a decision memo. The host’s [fixed check](../scripts/guard.mjs) reopens the running API request, identifies the task workspace, hashes the game and reads the [evidence packet](../scripts/packet.mjs). It uses the digest submitted in the workflow slots. It runs the [gate](../scripts/gate.mjs) without importing the game or trusting a recommendation. Automatic repair of that verdict is disabled.
10. **Resolve disagreement.** A requested fix opens a dependent Board ticket with the prior build hash, both review IDs, the findings and required changes. The first revision also receives the [producer brief](../workflow/producer.md). A valid short campaign calls for additional meaningful gameplay. Each revision has a new hash and two fresh playtests. Unreadable records, missing controls and infrastructure errors stop for inspection. When only reach is missing, the supervisor records a hold. Generating more code cannot substitute for market evidence.

The gate requires a valid concept and Board build, two independent approvals, **at least 1,200,000 credited milliseconds** and independent evidence for a conservative 20 million distinct players in 12 months. A host exit code of 1 records a hold. Code 2 means invalid evidence. If the task’s actual result differs from the computed result, the supervisor stops. The workflow never publishes.

## During a live run

| Command | Effect |
|---|---|
| `./lab status` | List current Board tasks, playtests, flight count and host decisions. |
| `./lab smoke` | After setup, test the replay, video, evidence links and archived games in Chromium. This uses no AI calls. |
| `./lab live` | Start just Hyperplane and its private database. |
| `./lab monitor` | Open the separate read-only progress view on port 46252. |
| `./lab auto` | Start or resume the supervisor against the running server in this folder. |
| `./lab archive` | After a completed check, export the latest game and an allowlist of public receipts to a new folder under `.lab/state/`. |
| `./lab verify .lab/state/archive-XXXXXX` | Check the data without importing code from this archive. Replace the suffix with the printed name. |
| `./lab verify --trust-game-code .lab/state/archive-XXXXXX` | Also run the archive’s physics and course modules with your Node account’s permissions. Use only after reviewing their source and origin. A file list supplied with an archive cannot establish trust. |
| `./lab reset` | With the lab stopped, delete only marked private runtime state, including local archives. Copy any archive you wish to keep first. |

`./lab run` combines live, monitor and auto. Once a result is available it leaves the Board open until Ctrl+C. If the supervisor stops early, inspect the most recent run on the Board. Use `./lab auto` in another terminal once the underlying issue is resolved. A blocked SDK ticket needs manual review before requeueing. The supervisor reuses completed playtests and starts an interrupted timed campaign from the beginning. For a saved decision it rechecks the packet, recorded controls, readout hash, host result and SDK receipt before resuming. Avoid moving cards while a worker is active.

`LAB_PORT` defaults to 46251, `SHOW_PORT` to 46252 and `REPLAY_PORT` to 46250. Choose different free ports if necessary. Keep `LAB_PORT` the same across the live commands for one lab. `MAX_BUILDS` defaults to 6 and accepts integers from 2 through 12. The cap bounds iteration. Hitting it keeps release closed.

## Boundaries

The lab invokes real Codex sessions, executes generated game tests and launches a local web application. Use a trusted, isolated development account. The inspector restricts Node test permissions and passes a minimal environment. Use a separate security sandbox for untrusted code.

Model outputs and browser timing will vary. A new run can stop on a bad build, missing browser support, an inaccessible model or an honest negative verdict. Do not edit a saved result to resume. Evidence and logs in `.lab` are local working state. Archive exports exclude raw logs, database files, login data, hidden reasoning, prompts from unrelated sessions, temporary workspaces and caches. Inspect any fresh export before sharing. Only the provided local evidence is intended for collection.
