-- Re-evaluate earlier refunds whenever their sale or another refund changes.
with active as (
    select * from {{ ref('events') }} where not voided
), priced as (
    select e.event_id, e.sale_id, e.booked_on, s.market, e.kind, e.units,
           s.unit_pence, s.booked_on as sale_date, s.units as sold_units,
           sum(e.units) filter (where e.kind = 'refund' and e.booked_on >= s.booked_on)
               over (partition by e.sale_id order by e.booked_on, e.event_id
                     rows between unbounded preceding and current row) as requested_units
    from active e
    left join active s on s.event_id = e.sale_id and s.kind = 'sale'
)
select *,
       case
           when kind = 'sale' then null
           when sale_date is null then 'missing_sale'
           when booked_on < sale_date then 'before_sale'
           when requested_units > sold_units then 'over_limit'
       end as reason
from priced
