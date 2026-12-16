select event_id, reason
from {{ ref('classified') }}
where reason is not null
