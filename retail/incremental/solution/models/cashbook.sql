with days as (
    select unnest(generate_series(first_day, last_day, interval '1 day'))::date as booked_on
    from read_csv_auto('input/period.csv')
), daily as (
    select booked_on, market,
           sum(greatest(net_pence, 0)) as sales_pence,
           -sum(least(net_pence, 0)) as refunds_pence
    from {{ ref('ledger') }}
    group by booked_on, market
), filled as (
    select booked_on, market,
           coalesce(sales_pence, 0)::bigint as sales_pence,
           coalesce(refunds_pence, 0)::bigint as refunds_pence
    from days
    cross join (values ('UK'), ('Overseas')) as markets(market)
    left join daily using (booked_on, market)
)
select *, sales_pence - refunds_pence as net_pence,
       sum(sales_pence - refunds_pence) over (partition by market order by booked_on)::bigint as balance_pence
from filled
