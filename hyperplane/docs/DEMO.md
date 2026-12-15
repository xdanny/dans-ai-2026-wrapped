# Show the build in two minutes

Start `./lab` and open [Hyperplane](http://127.0.0.1:46250/) in a browser with WebGL2. Use **Watch the build** for a 96-second, self-contained introduction. It works with the sound off. Press Escape to return.

If you see **Continue** during rehearsal, close the game tab. Use [the save screen](http://127.0.0.1:46250/studio/#reset) to clear the local campaign before presenting, or start a fresh private browser window to keep your progress.

For a live ending, open **Play the game**. Press Enter. Hold Space to full charge and release it at 0°. Pippa accelerates past the first plum. Tap Space again when the timing ring closes. A miss costs the bonus. The blossom is still within reach.

Finish with [the decision](http://127.0.0.1:46250/studio/#decision). The game passed its playtests. Hyperplane held release because nobody measured demand for it. The next experiment would be a real placement and audience test.

## If the audience asks how it works

The arrow keys move through the evidence. Each screen keeps the records under one link. Escape closes a detail view.

| Question | What to open |
|---|---|
| Did the AI really invent the idea? | [The pitch](http://127.0.0.1:46250/studio/#brief) includes the first document and the two independent reviews. |
| Who built it? | [The Board](http://127.0.0.1:46250/studio/#board) links each ticket to the SDK run and the host checks. |
| Did the reviewers change anything? | Drag the [moon preview](http://127.0.0.1:46250/studio/#preview). Then [toggle the arrow fix](http://127.0.0.1:46250/studio/#controls). |
| Did both play? | [Open their controls and verdicts](http://127.0.0.1:46250/studio/#retest). Each attempt has images, actions and telemetry. |
| How much game is there? | [Replay the flight data](http://127.0.0.1:46250/studio/#duration). Choose a hop, press **Play**, then scrub for a closer look. Dots mark browser observations. The same physics engine fills in the motion between them. |
| What would change the verdict? | [Choose Breakout](http://127.0.0.1:46250/studio/#reach), open the assumptions and reduce exposure to 20%. Even a generous projection drops below the target. |
| Did it work twice? | Open the [release check](http://127.0.0.1:46250/studio/#decision), expand **What happened on a clean installation?** and replay a flight from the second game. |

## If you have time for a live build

Prepare `./lab setup` in advance. Run `./lab run` in its own terminal. [The live view](http://127.0.0.1:46252/) shows the latest recorded frame and the decision in progress. Use **Open Board** to see actual tickets. A new playtest round can revisit an earlier decision. Timing requires a complete uninterrupted campaign, so the real run takes much longer than the film.

The default live build starts from the approved original pitch. For a new concept review within the same game brief, use `./lab run --fresh-pitch` on an empty workspace. The [operator notes](WORKFLOW.md) explain stops, exports and recovery.

## Presenter notes

- The designer and gamer are AI roles. Each chose inputs in a separate browser. Neither represents a human audience.
- The full campaign used a separate browser pilot following the displayed aim hint. It took no credit for retries, charging, menus or pauses.
- The 20 million target is about distinct people in year one. The game has no public listing. Every audience figure in this demo is hypothetical.
- If H.264 playback is unavailable in the browser, open [the MP4](../film/hyperplane.mp4) in a local media player. Use [the text alternative](../film/README.md) for a transcript.
