with expected as (
    select first_day + n::integer as booked_on, market
    from read_csv_auto('input/period.csv')
    cross join range(last_day - first_day + 1) as offsets(n)
    cross join (values ('UK'), ('Overseas')) as markets(market)
), totals as (
    select market, booked_on,
           sum(net_pence) filter (where kind = 'sale') as sales,
           -sum(net_pence) filter (where kind = 'refund') as refunds
    from {{ ref('ledger') }}
    group by market, booked_on
), checked as (
    select *, count(*) over (partition by booked_on, market) as copies,
           lag(balance_pence, 1, 0) over (partition by market order by booked_on) as previous_balance
    from {{ ref('cashbook') }}
)
select booked_on, market from expected
full join checked using (booked_on, market)
full join totals using (booked_on, market)
where expected.booked_on is null or copies is distinct from 1
   or sales_pence is distinct from coalesce(sales, 0)
   or refunds_pence is distinct from coalesce(refunds, 0)
   or net_pence is distinct from sales_pence - refunds_pence
   or balance_pence is distinct from previous_balance + net_pence
