select line_id, invoice, sku, sold_on, market,
       case when quantity > 0 then 'sale' else 'refund' end as kind,
       abs(quantity) as units, quantity * unit_pence as net_pence
from {{ ref('classified') }}
where reason is null
