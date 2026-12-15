{{ config(materialized='ephemeral') }}

select
    trips.*,
    pickup.zone as pickup_zone,
    dropoff.zone as dropoff_zone,
    case
        when (trips.dropoff_at > trips.pickup_at) is not true then 'invalid_duration'
        when pickup.location_id is null then 'unknown_pickup_zone'
        when dropoff.location_id is null then 'unknown_dropoff_zone'
        when (trips.trip_distance >= 0) is not true then 'negative_distance'
        when (trips.fare_amount >= 0) is not true then 'negative_fare'
    end as reason
from {{ ref('raw_trips') }} as trips
left join {{ ref('taxi_zones') }} as pickup
    on trips.pickup_location_id = pickup.location_id
left join {{ ref('taxi_zones') }} as dropoff
    on trips.dropoff_location_id = dropoff.location_id
