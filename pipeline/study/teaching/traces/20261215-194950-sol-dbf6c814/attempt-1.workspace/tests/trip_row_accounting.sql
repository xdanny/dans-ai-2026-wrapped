with published as (
    select trip_id from {{ ref('trip_facts') }}
    union all
    select trip_id from {{ ref('quarantined_trips') }}
), raw as (
    select trip_id from read_parquet('input/taxi_trips.parquet')
), missing as (
    select trip_id from raw
    except all
    select trip_id from published
), excess as (
    select trip_id from published
    except all
    select trip_id from raw
)
select trip_id, 'missing' as discrepancy from missing
union all
select trip_id, 'excess' as discrepancy from excess
order by trip_id, discrepancy
