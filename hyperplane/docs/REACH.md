# What would 20 million players take?

**Hold release.** There is no public launch, distribution agreement, measured listing exposure, or acquisition cohort for The Gravity Orchard. AI playtests and the timed browser run tell us about the game. They cannot establish a player audience.

The target means **20 million distinct people who launch Pippa at least once in the first 12 months after a hypothetical release**. Replays, page views, automated sessions and repeat visitors do not increase that count.

## What we know

[Poki for Developers](https://developers.poki.com/) reports 100 million players per month across the platform and more than 5 million per month for a high-performing title. The latter is a selected success group. The company gives no chance that this title will enter it.

[Poki’s testing guide](https://developers.poki.com/guide/how-testing-works) describes a 500-player playtime test, a test on category pages, then a final review. It reports roughly 70% average conversion to play. Our event is a first launch. Platform conversion may count a different event or use another denominator.

[Poki’s 2025 review](https://poki.com/blog/2025-at-poki-a-year-in-review) reports 11.1 billion gameplays across the service and 227 releases. It would be wrong to divide those plays by the new releases, or count every play as a person.

All three sources are publisher reports, read on 15 December 2026. They give a sense of scale. None measures this game.

## Reproduce the scenarios

We consider one possible channel. Each month, the assumed fraction of the platform audience sees the listing at least once. Of those people, a fraction opens it. Of the people who open it, a fraction launches Pippa. Everyone in month one is new. Later months count only people who have never launched before. We assume steady promotion and conversion. Losing a feature slot or audience saturation would reduce the result.

```text
monthly players = 100,000,000 × exposure × click rate × launch rate
distinct players in year one = monthly players × (1 + 11 × first-time share)
```

| Hypothetical placement | Exposure | Click rate | Launch rate | First-time share from month 2 | Players in a month | Distinct in year 1 |
|---|---:|---:|---:|---:|---:|---:|
| No placement | 0% | — | — | — | 0 | 0 |
| Limited | 0.5% | 2.5% | 55% | 35% | 6,875 | 33,344 |
| Illustrative | 3.5% | 6.5% | 70% | 50% | 159,250 | 1,035,125 |
| Breakout | 25% | 16% | 80% | 50% | 3,200,000 | 20,800,000 |

All four rates are assumptions. We chose the middle launch rate for proximity to the published benchmark. The breakout case describes what the target requires. It carries no probability. With its conversion and repeat rates, **24.04%** of the whole platform would have to see the game every month. At the middle rates the requirement rises to **67.63%**. Both thresholds round up to the nearest hundredth of a percentage point.

Cut any one of breakout exposure, click rate or launch rate by 20% relative and 20.8 million falls to **16.64 million**. Reduce first-time share from 50% to 40% and it falls to **17.28 million**. Keeping the breakout rates for just six months with no later traffic would yield **11.2 million**. A plausible route to a number is a hypothesis to test.

## What could change the decision?

Obtain permission and documented distribution terms before a real market test. Measure the unique people exposed, opening the listing and making a first launch. Exclude bots and test accounts. Measure repeat visits and cross-device duplication over several cohorts. Check the effect of traffic decay, placement mix and uncertainty on the lower case.

A reviewer independent of the builder must validate the placement, funnel and deduplication evidence and register the study hash in the host policy. The gate checks the same build and the conservative unrounded estimate. The current allowlist is empty. A model cannot open the gate by editing a scenario, asserting approval or writing a favorable summary. No public market test was requested or performed.

The inputs live in [reach.json](../workflow/reach.json). The [calculator](../studio/reach.mjs) drives the interactive replay and the [gate](../scripts/gate.mjs). The [gate tests](../tests/gate.test.mjs) use synthetic boundary cases only.
