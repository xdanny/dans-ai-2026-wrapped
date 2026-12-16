with changes as (
    select * from read_parquet('input/changes.parquet')
), stored as (
    select * from {{ ref('events') }}
)
select event_id from stored group by event_id having count(*) <> 1
union all
select c.event_id
from changes c left join stored s using (event_id)
where s.version_no is null or c.version_no > s.version_no
   or (c.version_no = s.version_no and
       (c.kind, c.sale_id, c.booked_on, c.market, c.units, c.unit_pence, c.voided)
       is distinct from
       (s.kind, s.sale_id, s.booked_on, s.market, s.units, s.unit_pence, s.voided))
