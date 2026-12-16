---
name: taxi-dispatch
description: Use when analyzing corrected dispatch and payment records in SQLite.
---

# SQLite Analyst Skill: Versioned Taxi Data

## Resolving Corrections

Always deduplicate before filtering or aggregating. For dispatch, keep the latest row per ride; for ledger, keep the latest row per entry. Rank by **revision descending, then stamp descending**, and retain only the top-ranked row. Skipping this step inflates counts and double-counts money.

## Service-Day Fences

Use **inclusive start, exclusive end** when filtering rides to a service window. This avoids off-by-one errors at midnight boundaries. Apply the fence *after* resolving corrections so that a corrected timestamp is used for eligibility.

## Money Aggregation

Compute net as **payments minus refunds** at ride grain, ignoring voided ledger rows. Left-join the ride-level net onto eligible rides and **default missing net to zero** — never use an inner join, which silently drops rides with no ledger activity.

## Aggregation Grain

Match the grain of every join and group to the grain of the question. Counting rides per zone is not the same as counting per driver per day. Collapse to the correct grain *before* grouping, and left-join totals onto the driving table rather than aggregating a wide join.

## Empty Groups

When a full grid (e.g., day × zone) is required, build the grid first, then left-join actual data. **Fill missing measures with zero** so that empty cells appear in output rather than vanishing.

## Sequence Windows

When ordering rides within a driver (or rider), sort by **minute ascending, then ride ID ascending** to break ties deterministically. Apply gap thresholds *after* this ordering. For session detection, start a new session on the first ride or when the gap strictly exceeds the limit — regardless of day boundaries unless explicitly fenced.

## Ranking and Ties

Use **competition ranking** (dense or ordinal as specified) on the net sum alone. Retain every group tied at the cutoff rank. Do not use `LIMIT` alone when ties matter.

## Ordering

Unless the task specifies output ordering, rows need no particular sort. Focus correctness on the aggregation logic, not presentation.
