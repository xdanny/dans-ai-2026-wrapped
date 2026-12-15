select
    trip_id,
    pickup_at,
    dropoff_at,
    pickup_location_id,
    dropoff_location_id,
    trip_distance,
    fare_amount,
    tip_amount,
    passenger_count,
    pickup_zone.zone as pickup_zone,
    dropoff_zone.zone as dropoff_zone,
    cast(pickup_at as date) as service_date,
    extract(hour from pickup_at) as pickup_hour,
    date_diff('minute', pickup_at, dropoff_at) as trip_minutes,
    fare_amount + tip_amount as total_revenue
from {{ ref("stg_trip_classification") }} as trips
inner join {{ ref("taxi_zones") }} as pickup_zone
    on trips.pickup_location_id = pickup_zone.location_id
inner join {{ ref("taxi_zones") }} as dropoff_zone
    on trips.dropoff_location_id = dropoff_zone.location_id
where quarantine_reason is null
