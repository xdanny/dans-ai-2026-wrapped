with calendar as (
    select unnest(generate_series(first_day, last_day, interval '1 day'))::date as sold_on
    from read_csv_auto('input/period.csv')
), daily as (
    select sold_on, sum(greatest(net_pence, 0)) as sales_pence,
           -sum(least(net_pence, 0)) as refunds_pence, sum(net_pence) as net_pence
    from {{ ref('ledger') }}
    group by sold_on
), filled as (
    select sold_on, coalesce(sales_pence, 0) as sales_pence,
           coalesce(refunds_pence, 0) as refunds_pence, coalesce(net_pence, 0) as net_pence
    from calendar left join daily using (sold_on)
)
select *, sum(net_pence) over (order by sold_on) as balance_pence from filled
