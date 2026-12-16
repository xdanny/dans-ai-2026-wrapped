# What the two runs proved

**The game is playable. Release is held.** On 15 December 2026, two isolated Hyperplane installations each completed six Board tickets, three rounds of separate browser playtests and three release checks. Neither had evidence for a conservative 20 million distinct players. [The study](REACH.md) explains what would change that decision.

## The actual decisions

| Build | AI designer | AI gamer | Blossoms reached | Hyperplane check |
|---|---|---|---:|---|
| Original · v1 | [revise](../evidence/v1/designer.json) | [approve](../evidence/v1/gamer.json) | 7/8 | [Hold](../evidence/v1/release.json) · reviews, duration, reach |
| Original · v2 | [revise](../evidence/v2/designer.json) | [approve](../evidence/v2/gamer.json) | 4/8 | [Hold](../evidence/v2/release.json) · reviews, duration, reach |
| Original · v3 | [approve](../evidence/v3/designer.json) | [approve](../evidence/v3/gamer.json) | 6/8 | [Hold](../evidence/v3/release.json) · reach |
| Clean installation · v1 | [approve](../evidence/reproduction/evidence/v1/designer.json) | [revise](../evidence/reproduction/evidence/v1/gamer.json) | 5/8 | [Hold](../evidence/reproduction/evidence/v1/release.json) · reviews, duration, reach |
| Clean installation · v2 | [approve](../evidence/reproduction/evidence/v2/designer.json) | [revise](../evidence/reproduction/evidence/v2/gamer.json) | 4/8 | [Hold](../evidence/reproduction/evidence/v2/release.json) · reviews, duration, reach |
| Clean installation · v3 | [approve](../evidence/reproduction/evidence/v3/designer.json) | [approve](../evidence/reproduction/evidence/v3/gamer.json) | 5/8 | [Hold](../evidence/reproduction/evidence/v3/release.json) · reach |

The eight attempts per build include deliberate misses. Either reviewer could veto a build even if it landed every attempt. They flew 48 trials in all, with 1,004 browser key events and 208 saved frames including the title screens. Open a role above to see what it observed, selected and recommended.

The second installation used a different name for its pollen cue. The original browser operator missed that signal, so the two critics made no bonus taps in those 24 trials. The integrated operator now reads all three recorded signal names. A new playtest can exercise this control. We kept the original reviews and timing records unchanged.

- **Original.** The designer saw a misleading path through a moving moon. [The first revision](../evidence/changes/revision-v1.json) added a closest-pass preview and addressed feedback about a flight that could simply coast. The producer requested a timed pollen challenge. In the next round, a leftward prompt appeared alongside a highlighted right control. [The next ticket](../evidence/changes/revision-v2.json) synchronized the cues. On v3 each tester reached three blossoms and approved.
- **Clean installation.** A new database and empty code folder used the same approved pitch and portrait. A fresh Board generated different source and courses. This time the gamer wanted [a more intuitive dial](../evidence/reproduction/evidence/changes/revision-v1.json), then [clear labels on the aim and target markers](../evidence/reproduction/evidence/changes/revision-v2.json). Both approved the third build. The separate [game](../evidence/reproduction/game/) is preserved alongside its receipts.
- **The reviewers still saw room for improvement.** On the original v3, the gamer found the green clearance check confusing when a separate prompt asked for an aim change. The designer wanted clearer braking feedback. On the second installation they suggested clearer feedback on missed trajectories and how to recover. All were optional. Four attempts per role per build and a pause for each steering decision cannot prove uninterrupted control feel, long-term appeal or human accessibility. These are isolated roles of the same AI model.

Compare the [first Hyperplane check](../evidence/photos/v3-findings.jpg) with the [second check](../evidence/photos/second-findings.jpg). The two packet hashes differ. In the [second memo](../evidence/reproduction/evidence/v3/decision.md), the original link points up one directory. The archive keeps a byte-identical [copy of that readout](../evidence/reproduction/evidence/readout.md) there so the link still works.

The [original final memo](../evidence/v3/decision.md) pointed out that its short summary omitted the build hash beside each vote. The [host check](../scripts/guard.mjs) had the complete packet. It verified both review digests against the frozen game and compared the full packet hash to the one in the workflow request. The [recorded result](../evidence/v3/release.json) shows its four checks. I updated the [summary generator](../scripts/packet.mjs) for future runs to show the same build binding to the AI. I also moved the detailed playtest input audit into packet loading and added a fresh decision check on resume. The original records are unchanged.

## How long did it really take?

| Recorded v3 campaign | Credited flight | Browser elapsed | Input events | Motion samples | Sampled peak |
|---|---:|---:|---:|---:|---:|
| [Original](../evidence/v3/duration.json) | 34 min 49 sec | 53 min 20 sec | 8,256 | 4,321 | 16.33 km/s |
| [Clean installation](../evidence/reproduction/evidence/v3/duration.json) | 34 min 11 sec | 47 min 14 sec | 9,300 | 4,223 | 19.87 km/s |

Both campaigns reached 216 blossoms in order using the ordinary controls in a fresh 960 × 540 Chromium browser on Linux. They earned 2,089,912 and 2,051,864 active milliseconds respectively. A scripted pilot followed the visible aim hint, charged fully, released and coasted. Its job was to measure a clean route, so it skipped the optional bonus taps. The playtesters tried riskier lines and other actions separately. No human completion time was measured.

The host recorded monotonic time around each launch and read the game clock. Only the smaller duration counts, down to the millisecond. No charging, menus, retries, pauses, film captures or AI deliberation contribute. Values shown as minutes and seconds are rounded down. The largest sample gaps were 1025 ms and 809 ms. Both are under the 1,650 ms limit. The event logs are separate compressed JSON arrays for the [original](../evidence/v3/controls.json.gz) and [clean installation](../evidence/reproduction/evidence/v3/controls.json.gz).

The offline verifier replays the launch angle and power at 120 Hz in the matching engine. It checks every sampled position and speed, physical event and landing time. It excludes the first build family’s visual bonus-window events from that physics comparison. The host gate itself never runs candidate code. Digests make changes detectable against the delivered records. They are local integrity checks and do not provide independent timestamp attestation.

### Where the original campaign changes

Each event column counts deliveries containing that event. A flight can appear in more than one column.

| Garden | Deliveries | Active flight | Assist | Brake | Drag | Needle Weave |
|---|---:|---:|---:|---:|---:|---:|
| Seedbeds | 36 | 5 min 45 sec | 22 | 12 | 0 | 0 |
| Twinfruit | 36 | 5 min 50 sec | 34 | 12 | 0 | 22 |
| Nectar Seas | 36 | 5 min 49 sec | 33 | 16 | 33 | 18 |
| Split Blooms | 72 | 11 min 37 sec | 60 | 24 | 0 | 22 |
| Starfall | 36 | 5 min 47 sec | 34 | 16 | 33 | 17 |

Every garden contains six courses of six hops. Split Blooms requires two distinct deliveries from each hop and lets the player choose their order. The other gardens introduce single moving wells, paired assists, atmospheric drag and collapsing orbits. [Physics notes](PHYSICS.md) describe the forces and explain why the design-line test times differ from the browser pilot’s times.

## Who supervised what?

1. The original [blank-page pitch](../evidence/concept/pitch.md) came from [this headless run](../evidence/concept/run.json). Its two independent checks finished before any implementation ticket. I supplied the initial production breakdown, playtest protocol and host constraints. The builder, designer and gamer all ran through the Codex SDK.
2. On the first installation I inspected the [seven passing motion tests](../evidence/original/physics.tap.txt) and moved that ticket to Done in the real Board. Its [check record](../evidence/checks/motion.json) indexes that action retrospectively. The automated inspector handled the remaining tickets. I added the [producer brief](../workflow/producer.md) and extended the reviewer controls when the bonus action appeared. Neither intervention supplied a verdict.
3. I resolved an incompatible Codex executable, requeued one interrupted pilot ticket and corrected a Three.js module filename in the packager. The second supervisor had loaded the older packager and needed a restart. [Original attempts](../evidence/interruptions.json) and [clean installation attempts](../evidence/reproduction/evidence/interruptions.json) retain the causes. The filename errors occurred before any AI playtest on those attempts. The Board source stayed unchanged.
4. The clean installation exercised the setup script in a path containing spaces, including isolated PostgreSQL startup, a refused reset while active, a clean stop, reset and restart. I clarified the [motion contract](../workflow/motion.md) and [control brief](../workflow/art-direction.md) for reproduction. Compare the [original motion ticket](../evidence/original/motion.md) and [original art direction](../evidence/original/art-direction.md). Both installations used the same first concept. I left AI approvals and the reach decision entirely to the reviewers and fixed host policy.
5. A separate [fresh-pitch test](../evidence/fresh-pitch/concept/run.json) exercised a new pitch inside the case’s title and campaign constraints. Its [Board plan](../evidence/fresh-pitch/board/plan.json) came after both reviews. That test ended at planning. It contributes no implementation, flight or release claims.

## Other checks

Switching between practice courses 20 and 25 six times and retrying each produced five contradictory color cues in [v2](../evidence/original/cue-v2.json) and none in [v3](../evidence/original/cue-v3.json). This catches a transient defect. Its observed count can vary with frame pacing. [Touch checks](../evidence/touch/touch.json) covered aiming, charging, a 40-point bonus, landing, progress persistence, pause, reduced motion and practice navigation. These were emulated browser gestures. No physical phone was used.

Run `./lab verify` for the evidence audit. After `./lab setup`, `./lab smoke` exercises the presentation and real archived games. You can also run `node scripts/guidance.mjs v3` or `node scripts/touch.mjs` to gather new local observations without overwriting the originals.

## Identifiers

Original approved concept `20261215-193053.027-node-workflow-ffce198fed5efea4`

### Original

[Board plan](../evidence/board/plan.json) `20261215-193335.310-lane` · [Six tickets](../evidence/catalog.json) · [SDK runs and host receipts](../evidence/receipts.json)

- [v1 · 20261215-195837.738-node-workflow-155d94f4873e8a66](../evidence/v1/release.json)<br>
  [Build](../evidence/v1/build.json) `dad170d420fc7205287e1b3d76e4593ea2369c50953bd20f8e8b2872c61fe6a1`
- [v2 · 20261215-200713.243-node-workflow-0ebd5994a24a46e6](../evidence/v2/release.json)<br>
  [Build](../evidence/v2/build.json) `800a1ba1322caefbcfef10e0015058ca8e7869034eee9b1144881166e23470cd`
- [v3 · 20261215-210450.577-node-workflow-bc32fc77220c8917](../evidence/v3/release.json)<br>
  [Build](../evidence/v3/build.json) `3581d9be722eb9810ea8ee2b7c30a6e28d0fd0153ca78e7151f38d0ca8e6785d`

### Clean installation

[Board plan](../evidence/reproduction/evidence/board/plan.json) `20261215-200330.107-lane` · [Six tickets](../evidence/reproduction/evidence/catalog.json) · [SDK runs and host receipts](../evidence/reproduction/evidence/receipts.json)

- [v1 · 20261215-202251.571-node-workflow-28000269cbda749e](../evidence/reproduction/evidence/v1/release.json)<br>
  [Build](../evidence/reproduction/evidence/v1/build.json) `cf99b696bd24e0953248cc5c84966b4534e8afa0b39bd31083c3a7d4e6ac18e5`
- [v2 · 20261215-203016.686-node-workflow-6dd310ec5af43247](../evidence/reproduction/evidence/v2/release.json)<br>
  [Build](../evidence/reproduction/evidence/v2/build.json) `4a67a368e3933888c4658c79b85947471297db774dd0802cc59c87273cb4bc46`
- [v3 · 20261215-212125.273-node-workflow-4f9a8efbdb5652aa](../evidence/reproduction/evidence/v3/release.json)<br>
  [Build](../evidence/reproduction/evidence/v3/build.json) `5c646bb146f4090c7363777c09fd02381b6f6ae19c03759ace2cd006d60cb066`
