{{ config(materialized='incremental', unique_key='event_id', incremental_strategy='delete+insert') }}

-- Retain voids so an older delivery cannot bring a cancelled event back.
with incoming as (
    select event_id::bigint as event_id, version_no::bigint as version_no,
           kind, sale_id::bigint as sale_id, booked_on, market,
           units::bigint as units, unit_pence::bigint as unit_pence, voided
    from read_parquet('input/changes.parquet')
    qualify row_number() over (partition by event_id order by version_no desc) = 1
)
select * from incoming
{% if is_incremental() %}
where not exists (
    select 1 from {{ this }} as stored
    where stored.event_id = incoming.event_id
      and stored.version_no >= incoming.version_no
)
{% endif %}
