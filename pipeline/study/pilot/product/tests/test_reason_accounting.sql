with quarantined_rows as (
    select count(*) as row_count from {{ ref("quarantined_trips") }}
),
summary_rows as (
    select sum(row_count) as row_count from {{ ref("data_quality_summary") }}
)
select 1 as failure
from quarantined_rows, summary_rows
where quarantined_rows.row_count != summary_rows.row_count
