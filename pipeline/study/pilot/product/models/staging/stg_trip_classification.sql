with trips as (
    select * from {{ ref("stg_taxi_trips") }}
),
zones as (
    select location_id from {{ ref("taxi_zones") }}
),
classified as (
    select
        trips.*,
        case
            when dropoff_at <= pickup_at then 'invalid_duration'
            when pickup_location_id not in (select location_id from zones)
                then 'unknown_pickup_zone'
            when dropoff_location_id not in (select location_id from zones)
                then 'unknown_dropoff_zone'
            when trip_distance < 0 then 'negative_distance'
            when fare_amount < 0 then 'negative_fare'
            else null
        end as quarantine_reason
    from trips
)
select * from classified
