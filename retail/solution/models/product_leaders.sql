with totals as (
    select market, sku, sum(greatest(net_pence, 0)) as sales_pence,
           -sum(least(net_pence, 0)) as refunds_pence, sum(net_pence) as net_pence
    from {{ ref('ledger') }}
    group by market, sku
)
select *, dense_rank() over (partition by market order by net_pence desc) as net_rank
from totals
