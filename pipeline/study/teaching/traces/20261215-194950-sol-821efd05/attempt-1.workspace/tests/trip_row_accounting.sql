with published as (
    select trip_id from {{ ref('trip_facts') }}
    union all
    select trip_id from {{ ref('quarantined_trips') }}
),
missing as (
    select trip_id from {{ ref('raw_trips') }}
    except all
    select trip_id from published
),
extra as (
    select trip_id from published
    except all
    select trip_id from {{ ref('raw_trips') }}
)
select trip_id, 'missing' as discrepancy from missing
union all
select trip_id, 'extra' as discrepancy from extra
order by trip_id, discrepancy
