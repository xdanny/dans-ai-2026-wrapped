-- Count all eligible requests up to this refund, even those over the limit.
with active as (
    select * from {{ ref('events') }} where not voided
), expected as (
    select r.event_id, r.sale_id, r.booked_on, r.units, s.market, -r.units * s.unit_pence as net_pence,
           case
               when s.event_id is null then 'missing_sale'
               when r.booked_on < s.booked_on then 'before_sale'
               when sum(p.units) > s.units then 'over_limit'
           end as reason
    from active r
    left join active s on s.event_id = r.sale_id and s.kind = 'sale'
    left join active p on p.sale_id = r.sale_id and p.kind = 'refund'
        and p.booked_on >= s.booked_on
        and (p.booked_on, p.event_id) <= (r.booked_on, r.event_id)
    where r.kind = 'refund'
    group by r.event_id, r.sale_id, r.units, r.booked_on, s.event_id, s.market, s.unit_pence, s.units, s.booked_on
)
select e.event_id
from expected e
left join {{ ref('exceptions') }} x using (event_id)
left join {{ ref('ledger') }} l using (event_id)
where x.reason is distinct from e.reason
   or (e.reason is null and
       (l.sale_id, l.booked_on, l.kind, l.units, l.market, l.net_pence)
       is distinct from (e.sale_id, e.booked_on, 'refund', e.units, e.market, e.net_pence))
