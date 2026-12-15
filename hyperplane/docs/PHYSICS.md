# Flying the Gravity Orchard

Hold to charge, adjust the angle, then release. Start Passing Plum at 0° and full power. Try −35° in the same field to see the plum take energy away. Both launches start with the moon in exactly the same place. Waiting in the pod changes nothing.

## Integration

These notes describe the engine supplied by the first motion ticket. From the game directory, import `makeLeg` from `./courses.mjs` and the remaining functions from `./physics.mjs`. Distances are km, time is seconds and positive y is up. Angles start along +x and increase counterclockwise in degrees. Use finite numeric inputs.

- `makeLeg(course, hop, branch=0)` takes integer indexes 0–29 and 0–5. Branch 1 is also valid on courses 18–23. Invalid indexes throw RangeError. Build once per selection and reuse for previews and retries. The plain object includes course, hop, branch, title, garden, startAngle, idealAngle, moons, goal and pollen. Each target is a disk with x, y and r. Show goal.maxSpeed in km/s when present.
- `aim(angle, direction, fine=false)` moves the dial by 0.5° per press or 0.1° with fine adjustment, limited to ±65°. Use +1 for left (raise), −1 for right (lower). Start at startAngle. Use idealAngle only for a dial hint or offline checks. The simulation never reads it.
- `launch(leg, angle, power)` creates fresh state at the origin on release. Power clamps to 0–1 and scales launch speed linearly to 10 km/s. Pass the player's chosen angle directly.
- `advance(leg, state, steer, dt)` mutates and returns state. Pass nonnegative elapsed seconds and hold steer constant for that interval. Left is −1, right +1 and coast 0. The engine accumulates fractional ticks and uses semi-implicit Euler at exported STEP = 1/120 s. For exact replays record controls by tick. Jets turn perpendicular to velocity at up to 4 km/s². Fuel starts at 0.65 full-thrust seconds and burns in proportion to absolute steer.
- `predict(leg, angle, power)` returns a fresh coast preview sampled every four ticks plus the exact terminal point. Each entry has x, y, t and status. Clip the returned array for shorter previews. Use moonAt at each sample time to show moving gaps.
- `moonAt(moon, t)` returns x, y, vx and vy. Moon x and y store the orbit center. Radius is orbit × exp(−shrink × t), angle is phase + omega × t in radians. The velocity includes radial contraction. Physical radius r, gravitational parameter mu (km³/s²) and air thickness are independent of orbital radius.

The pilot is a point. Every moon pulls at every tick with acceleration −mu × displacement / (distance² + (0.32r)²)^(3/2), using displacement from moon to pilot. Background acceleration is −0.32 km/s² vertically. Air damps moon-relative velocity with a rate growing linearly from zero to 0.22/s at the rind. A shallow impact reflects the inward normal component in the moon frame with restitution 0.8. An inward fraction of at least 0.55 crashes.

## State and feedback

Read x, y, vx, vy, t, ticks, remainder (fractional ticks), fuel, peak (km/s), pollen (0 or 1), assists, usedJets, weave and status. While flying, consume new entries from events in order. Terminal states freeze. On bloom offer the next pod. On miss immediately restore adjustable aim at the same pod and launch fresh on release. There is no automatic retry timer. The caller owns progression and delivery order.

Every event includes type, t, x and y. Moon indexes are zero-based.

- assist, brake, coast and contact describe a completed pass inside four radii. They include moon, work (km²/s²), clearance (minimum surface gap in km) and at (closest time). The event time is the exit. For live telemetry, passes[i].min tracks the smallest gap over the flight and active marks an open encounter.
- Work integrates the dot product of moon velocity and its gravitational acceleration on the pilot. This isolates energy exchanged with the moving well from the temporary speed gain of falling in. It excludes jets, drag and other wells. Above +3 counts as an assist, below −3 as braking. Contact overrides scoring. Unfinished passes earn nothing.
- weave records moons in exit order after consecutive assists from distinct moons without jets. A later burn clears weave and emits weaveLost. Award the medal at capture. jet marks first use, drag marks each atmospheric entry with moon, and rebound includes moon and signed relative normal speed normal.
- pollen marks the single rare cloud pickup. bloom marks disk entry within the speed limit. miss gives reason crash (also moon and normal), overspeed or outside (13 seconds or more than 35 km farther from launch than the goal).

## Garden decisions

1. **Seedbeds** teaches which side of a moving fruit gives speed. Aim ahead to brake for delicate blossoms capped at 10 km/s. The opening capture radius is 6 km, then 4.5 km here and 3.6 km elsewhere.
2. **Twinfruit** asks whether to spend fuel correcting the first exit or coast through a closing gap for a Needle Weave. Some pairs reverse the order of acceleration and braking.
3. **Nectar Seas** rewards choosing how deeply to dip into the moving atmosphere. A deep skim sheds speed and changes the second approach.
4. **Split Blooms** offers two deliveries from the same pod. Build both branches to display both disks, select either before release and track deliveries independently in either order. The selected disk and cloud are active. The moons and launch clock are identical.
5. **Starfall** adds collapsing orbits. Read the inward velocity as well as the sweep, then balance drag, energy transfer and the fuel reserve.

Each course rotates six encounter designs. The layout table selects deterministic orbit seeds. A preliminary ballistic tangent positions the first orbit and a single-well flight positions the second. The complete field then propagates a full-charge launch to place the goal. The cloud planner prefers a successful neighboring angle with a closer skim. Only the resulting static targets and orbital parameters matter during play. There are no course corrections or snaps to a reference trajectory.

## Local replay results

From the lab directory run `node --test tests/physics.test.mjs`. Tests step the dial, release at full charge and coast at 60 updates/s. Times end at first capture and exclude charging, retries and transitions. These numerical checks use the design angle. The [two recorded browser campaigns](EVIDENCE.md) stopped at the first viable visible hint, which can produce a different route and time. The [current browser pilot](../scripts/dial.mjs) uses the middle of a green range when the dial needs adjusting. The separate fresh-pitch campaign used this rule for its final timing run.

| Route set | Flights | Min s | Median s | Max s | Total s | Assists | Brakes | Weaves |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Main | 180 | 8.258 | 9.4625 | 10.400 | 1703.958 | 264 | 60 | 96 |
| Alternate deliveries | 36 | 8.675 | 9.542 | 10.350 | 342.567 | 32 | 12 | 1 |

Main flight alone takes about 28 minutes 24 seconds. Peak speed reached 16.34 km/s. On 87 main flights clearance fell below 1.5 km. There were 31 speed-limited main arrivals. The designed line picked up 126 main clouds. All clouds were reachable on successful full-charge flights within 2° of the dial hint. Both ±0.2° offsets succeeded on every main hop. These are numerical checks only. Human readability, control feel and camera comfort remain untested.
