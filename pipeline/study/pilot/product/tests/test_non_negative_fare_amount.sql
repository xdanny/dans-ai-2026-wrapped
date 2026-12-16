select trip_id
from {{ ref("trip_facts") }}
where fare_amount < 0
