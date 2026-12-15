select trip_id, quarantine_reason as reason
from {{ ref("stg_trip_classification") }}
where quarantine_reason is not null
order by trip_id
