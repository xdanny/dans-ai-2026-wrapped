with active as (
    select event_id from {{ ref('events') }} where not voided
), published as (
    select event_id from {{ ref('ledger') }}
    union all
    select event_id from {{ ref('exceptions') }}
)
(select * from active except all select * from published)
union all
(select * from published except all select * from active)
union all
select e.event_id
from {{ ref('events') }} e
left join {{ ref('ledger') }} l using (event_id)
where e.kind = 'sale' and not e.voided
  and (l.sale_id, l.booked_on, l.market, l.kind, l.units, l.net_pence)
      is distinct from
      (e.sale_id, e.booked_on, e.market, e.kind, e.units, e.units * e.unit_pence)
