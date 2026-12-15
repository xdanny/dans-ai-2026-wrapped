select trip_id
from {{ ref("trip_facts") }}
where trip_distance < 0
