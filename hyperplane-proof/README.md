# The Gravity Orchard · fresh Hyperplane run

**HOLD.** Both Codex reviewers approved v3 for a supervised demonstration. A separate Chromium pilot completed 216 deliveries in 30 courses, earning **33 min 53.311 s** of successful flight. The [release check](evidence/v3/release.json) exited 1. The supervisor recorded the hold and exited 0. The only remaining block is independent evidence for 20 million distinct players in 12 months. The [supervisor](evidence/decisions/v3-hold.json) stopped at three of six allowed builds.

The live workflow ran from 21:34:16 to 23:27:34.797 UTC on 15 December 2026. That took 1 h 53 min 19 s including interventions. I requeued one interrupted SDK ticket, reloaded the supervisor twice during revisions and restarted timing from zero twice. Neither interrupted campaign counted. [Operator actions](#operator-actions-on-15-december-2026) document each intervention.

## Verify offline

Use Node.js 22.23 or later in this folder. Both commands work without a login or network connection.

```sh
node verify.mjs
node verify.mjs --replay
```

The first command checks every file, ticket, build, verdict, input record, timing record and release packet without executing game code. The second command executes the frozen course and physics modules. Only use it with a checkout you trust. It checks the hashes of the runner files in the sibling Hyperplane lab and runs them in a temporary directory with Node’s permission model. Expect 4,302 matching samples, all 216 launch angles reconstructed from the arrow taps and `HOLD (reach)`.

[Summary and full hashes](summary.json) · [Handoff file hashes](handoffs.json) · [Archive manifest](evidence/receipts.json) · [Updated pilot](../hyperplane/scripts/timing.mjs)

## Play this version

The [main workshop](../hyperplane/README.md) follows two installations of one concept. This folder contains a separate supervised run of a new pitch. To keep saved progress separate, open this build on its own port. From this folder, run

```sh
python3 -B -m http.server 46259 --bind 127.0.0.1 --directory game
```

Open [the fresh build](http://127.0.0.1:46259/). Start a flight, hold Space until the charge fills and release. On hop two, try steering away from the target. Read the advice that stays on screen as you line up your next shot.

## From pitch to browser

A fresh low-effort `gpt-6.3-astra` call wrote [the pitch](evidence/concept/pitch.md) within the supplied constraints on title, character and campaign. The pitch described two jet pulses, heavy pollen and a shorter route after the first delivery in Split Blooms. Two separate high-effort sessions [checked the mechanics](evidence/concept/designer.md) and [checked the hook](evidence/concept/gamer.md) before the [first four tickets](evidence/board/plan.json). The [concept workflow](evidence/concept/run.json) ended at 21:35:07 UTC. All six tickets on Board `20261215-213508.502-lane` passed their host checks.

| Work and host check | Ticket ID | Evidence |
| --- | --- | --- |
| [Shape 30 courses with moving gravity wells](evidence/checks/motion.json) | `20261215-213508.507-ticket` | [Accepted](evidence/board/motion-accepted.json) · [SDK run](evidence/runs/20261215-213508.609-ticket-ef5c9da1b4f871ae.json) |
| [Rig Pippa and her bubble helmet](evidence/checks/pilot.json) | `20261215-213508.513-ticket` | [Accepted](evidence/board/pilot-accepted.json) · [SDK run](evidence/runs/20261215-214449.517-ticket-3b34916a1f0e948f.json) |
| [Light the orchard and trace the flight path](evidence/checks/scene.json) | `20261215-213508.517-ticket` | [Accepted](evidence/board/scene-accepted.json) · [SDK run](evidence/runs/20261215-214710.003-ticket-fbfc7d92cb7e1965.json) |
| [Wire up touch, keyboard and campaign progress](evidence/checks/game.json) | `20261215-213508.521-ticket` | [Accepted](evidence/board/game-accepted.json) · [SDK run](evidence/runs/20261215-215159.373-ticket-98d79d93e0f6a617.json) |
| [Refine flight after v1 playtests](evidence/checks/revision-v1.json) | `20261215-215914.122-ticket` | [Accepted](evidence/board/revision-v1-accepted.json) · [SDK run](evidence/runs/20261215-215914.184-ticket-f3387e6e59f54dd6.json) |
| [Refine flight after v2 playtests](evidence/checks/revision-v2.json) | `20261215-220620.710-ticket` | [Accepted](evidence/board/revision-v2-accepted.json) · [SDK run](evidence/runs/20261215-220620.770-ticket-178d68cf0d182a22.json) |

The [first revision](evidence/changes/revision-v1.json) addressed stale launch prompts, overlapping indicators, score contrast and guidance after misses. The [second](evidence/changes/revision-v2.json) asked for a correction based on the missed trajectory that stayed visible on retry. The [pilot](pilot.jpg) and [scene](scene.jpg) snapshots came from the WebGL inspections. The original Pippa PNG hash matched every handoff. Three.js r180 came from the supplied package.

| Build | SHA-256 prefix | Designer | Gamer | Blooms | Release blocks |
| --- | --- | --- | --- | --- | --- |
| [v1](evidence/v1/build.json) | `437939fc63e0` | [revise](evidence/v1/designer.json) | [revise](evidence/v1/gamer.json) | 5/8 | [reviews, duration, reach](evidence/v1/release.json) |
| [v2](evidence/v2/build.json) | `14ecda980500` | [approve](evidence/v2/designer.json) | [revise](evidence/v2/gamer.json) | 4/8 | [reviews, duration, reach](evidence/v2/release.json) |
| [v3](evidence/v3/build.json) | `dc1e41659bdb` | [approve](evidence/v3/designer.json) | [approve](evidence/v3/gamer.json) | 5/8 | [reach](evidence/v3/release.json) |

The 24 reviewer flights recorded 502 trusted browser inputs and 116 images including title and recovery views. The final game hash was `dc1e41659bdb5ba7fb2aaf132da6f3ccbb050043f526785a944538243ba96d82`. The [timed campaign](evidence/v3/duration.json) ran from 22:41:42 to 23:27:15 UTC at 1× speed. It logged 9,752 [trusted input events](evidence/v3/controls.json.gz) including 4,444 arrow taps. It took 36 second-delivery shortcuts. The browser reported zero errors and zero pauses. Flights lasted 8.258 to 10.558 seconds. The longest gap between position samples or a flight boundary was 708 ms. Across 45 min 33.024 s of wall time, the host credited 2,033,311 ms against a 1,200,000 ms minimum.

## Additional checks after the release decision

[Separate browser tests](supplemental.json) earned no votes or playtime. I repeated a risky right jet on the second hop, then followed [the displayed advice](supplemental/retry-retry.jpg). It stayed visible for at least 3.2 seconds. Ten right taps changed 17° to 7°. Full charge and no jets [reached the flower](supplemental/retry-result.jpg).

Chromium passed seven touch checks including launch, a 50-point sky tap, saved progress, reduced motion and branch selection. I used [390 × 844 portrait](supplemental/touch-aim.jpg) and checked button positions in [844 × 390 landscape](supplemental/touch-landscape.jpg). My first supplemental script tried the title-only Menu button during aim. I corrected the test to use the visible Pause button. These checks used emulated touch.

## Run conditions and interventions

I tested the Linux x86-64 package as an unprivileged user in a private copy outside Git. All 1,255 files matched the supplied manifest. Its SHA-256 was `94ab9969121c17c190558f96561bcaba27cb8c265b24d11dd7f071348146cb87`.

- `./lab test` passed 36/36. `./lab verify` checked the two historical campaigns. `./lab setup` verified the Go download, installed a missing audio library locally, confirmed SwiftShader WebGL2 and built Hyperplane. `./lab smoke` checked five viewports, 155 evidence links and opening flights on six historical builds.
- A nested sandbox preflight failed with `bwrap: No permissions to create new namespace`. I verified the Codex sandbox in a rootless container instead. All web services used private loopback. The container published no ports. PostgreSQL used a private Unix socket. I mounted the existing login read-only.
- A CLI guard outside the package checked the model, sandbox, search, delegation and approval settings. It disabled analytics and feedback, recorded launch metadata and left prompts and responses intact. The lab used its packaged Codex SDK, pinned CLI and `MAX_BUILDS=6`. The 70 guarded starts match 70 distinct SDK conversation hashes.

### Operator actions on 15 December 2026

[Interruption records](evidence/interruptions.json) identify the affected runs and checkpoint hashes. I changed no game source, vote, acceptance threshold or recorded flight.

| UTC | Event and response |
| --- | --- |
| 21:34:16 | Started `./lab run --fresh-pitch`. The two high-effort reviewers independently read only the new pitch. [Launch and pitch-read records](fresh.json). |
| 21:41:43 | Podman recorded a kill event from an unknown sender. Hyperplane shut down and blocked the interrupted pilot ticket with `context canceled`. I started `./lab live`, confirmed that only `pilot.mjs` had changed, checked its syntax and kept the partial work. |
| 21:44:48 | Requeued that ticket through the Board with its run ID and row timestamp. I stopped the temporary server and resumed `./lab run --fresh-pitch` detached. The concept and motion ticket remained intact. The replacement pilot attempt passed its own checks. |
| 21:59:26 and 22:07:29 | Stopped only the supervisor to load recorder changes during each revision. Both Board workers finished without retries. I resumed `./lab auto --fresh-pitch` at 22:03:41 and 22:08:16 after checking that the old processes had exited. |
| 22:21:57 | Stopped timing after flight 54 failed replay. I kept its checkpoint outside the release evidence, corrected the charge handling, ran 42 tests and replayed all 17 samples from a separate smoke flight. I restarted `./lab auto --fresh-pitch` at 22:23:46. |
| 22:38:37 | Stopped timing after flight 68 exceeded the limit. All 1,475 samples through delivery 72 matched replay. I preserved that checkpoint, tested the revised dial rule in practice and offline, then restarted the same command at 22:41:41. |
| 23:27:54 | Stopped the private Board, live view and database after archiving and verifying v3. Removed the private container runtime’s pause process and temporary socket alias. |

Each timing stop closed the browser and ended its supervisor with exit code 1. Neither attempt produced a duration receipt, release check, ticket or build. Both restarts began at delivery one on the same frozen v3.

## What changed in the runner

The Linux run identified six fixes. The operator tested the changes on a separate clean copy. All 45 tests passed there, including nine new cases. Both original campaigns still replayed with 4,321 and 4,223 matching samples. The [runner in this repository](../hyperplane/scripts/) includes those fixes. Run `./lab test` from the Hyperplane folder to check the integrated version, including additional Mac checks. The archived games, votes and thresholds are unchanged.

1. **Split routes.** A practice delivery used the nearer flower. The recorder lost the choice and replay failed with `10150 !== 9683`. It now checks the same selection from aim through landing. Replay looks up that goal in the frozen course after verifying the preceding delivery. All 42 samples from a second practice run matched.
2. **Pollen.** The operator recognized only `harvest`. Adding `harvestWindow` let a Space tap at the visible cue earn 50 points. Reviewers still chose whether and when to tap. The integrated operator also recognizes `ringOpen`, the name used by the second installation. This later correction cannot change a recorded vote.
3. **Portrait fallback.** The packager now includes the generated `pippa.svg` and screens SVG snapshots for private text. Both image elements loaded the original PNG by default and used the fallback only when I deliberately blocked the PNG in a separate test.
4. **Recovery.** The v2 operator captured “Out of reach” but missed [the next aim screen](reset-retry.jpg). From v3 onward, both roles see a separate recovery image after every miss. The operator validates course, hop and branch. Only the image-order description changed in the verdict prompt.
5. **Launch power.** The pilot accepted `0.9998214287417275` as full. The game recalculated power on release. Flight 54’s first sample differed by 0.001437 against a 0.00051 tolerance. Full power explained all 22 samples in a diagnostic calculation. The controller now waits for exactly 1 and rejects changes in power or angle across release.
6. **Aim.** On course 12, hop 2, the first green angle of 26° led to a real 13,725 ms flight. It exceeded the 13,010 ms limit. The timed pilot now follows visible one-degree arrows until they point inward on both sides of a green range, or it reaches a dial edge. It centers the aim and leaves an already locked start alone. This selected 9° in practice, for 10,258 ms. Both practice flights replayed across 43 samples. The pilot reads no ideal angles or simulated flight times. The pilot now rejects an overlong flight as soon as it lands, before advancing to another delivery.

[Diagnostics](diagnostics.json) retain the failed readings and the separate checks. They supply no votes or playtime.

## Evidence limits

The reviewers were separate sessions of the same model. Their browser operator paused for steering decisions. The timed pilot ran continuously. The host counted the smaller of monotonic flight time and simulation time for each success. Menus, charging, deliberation, pauses and retries earned nothing.

These records establish supervised browser play. They do not measure human engagement or retention. The [audience assumptions](reach.json) lack an independently audited title study. Nothing was published.

[Checksums](SHA256SUMS) cover the integrated package. They cannot independently attest to an SDK session or its time. The original delivery had 227 checksummed files. Its checksum list had SHA-256 `91efa4b9c615fd5144d2f25048c0fd10d306dbdd0c7bfa14a9877f734bbf7adf`. We applied the runner patch in the main lab, updated this guide and the verifier, then restored eight shared files against the campaign’s original hashes. The game now includes the [portrait, fonts, Three.js and their notices](../hyperplane/docs/SOURCES.md). The repository omits credentials, raw session logs, databases and private product source.
