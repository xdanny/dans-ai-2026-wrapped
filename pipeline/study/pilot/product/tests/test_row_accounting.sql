with raw_rows as (
    select count(*) as row_count
    from read_parquet('{{ var("trips_parquet_path", "input/taxi_trips.parquet") }}')
),
accepted_rows as (
    select count(*) as row_count from {{ ref("trip_facts") }}
),
quarantined_rows as (
    select count(*) as row_count from {{ ref("quarantined_trips") }}
)
select 1 as failure
from raw_rows, accepted_rows, quarantined_rows
where raw_rows.row_count != accepted_rows.row_count + quarantined_rows.row_count
