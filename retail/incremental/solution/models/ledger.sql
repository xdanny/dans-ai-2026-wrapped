select event_id, sale_id, booked_on, market, kind, units,
       (case when kind = 'sale' then units else -units end) * unit_pence as net_pence
from {{ ref('classified') }}
where reason is null
