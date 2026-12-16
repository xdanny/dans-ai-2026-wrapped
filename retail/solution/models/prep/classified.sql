select *,
    case
        when starts_with(invoice, 'A') then 'adjustment'
        when unit_pence <= 0 then 'bad_price'
        when (starts_with(invoice, 'S') and quantity <= 0)
          or (starts_with(invoice, 'C') and quantity >= 0) then 'bad_sign'
    end as reason
from read_parquet('input/lines.parquet')
