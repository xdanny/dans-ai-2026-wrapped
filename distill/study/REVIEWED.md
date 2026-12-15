---
name: taxi-dispatch-reviewed
description: Use when analyzing corrected dispatch and payment records in SQLite.
---

# Read the feeds before counting the rides

Resolve each correction first. Keep ROW_NUMBER() = 1 per dispatch ride and per ledger entry after ordering by revision DESC, stamp DESC. Filtering by state or kind earlier can revive a cancelled ride or voided charge. Then keep completed rides.

Reduce the current ledger to one row per ride. Add payments, subtract refunds and ignore voids. A LEFT JOIN from rides with COALESCE for missing totals preserves trips without a charge. Apply each requested measure to the resulting ride rows. Check whether a condition limits the entire report or only one measure.

Use the actual service-day offset. The lower minute belongs to the interval and the next day’s starting minute does not. Subtract the offset before dividing into days. In SQLite, integer division truncates toward zero, so filter by exact bounds when negatives are possible.

Place the time filter to match the question. For a successor outside the reporting window, compute LEAD over all eligible history first and filter the anchors afterwards. Partition by the grouping keys in the question. Order by minute, then ride ID. Credit the anchor if the question asks about the anchor.

For sessions inside a window, filter first. LAG finds the previous time. Flag the first ride and gaps strictly beyond the threshold, then take a running SUM in the same order. Aggregate by person and session before counting sessions and taking each maximum independently.

For competition ranking with gaps, use RANK on the aggregate alone within each group. A secondary key would split ties. Apply the cutoff after ranking.

To keep empty groups, build the full grid of dimensions separately. Left join precomputed results to that grid and fill absent measures with zero. A filter on the right table in the final WHERE clause can erase the empty cells.

Check the final column count and order.
