select * from {{ ref('cashbook') }}
where sales_pence - refunds_pence <> net_pence
   or sales_pence < 0 or refunds_pence < 0
