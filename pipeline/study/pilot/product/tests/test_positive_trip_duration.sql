select trip_id
from {{ ref("trip_facts") }}
where dropoff_at <= pickup_at
