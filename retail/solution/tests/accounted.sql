with published as (
    select line_id from {{ ref('ledger') }}
    union all
    select line_id from {{ ref('exceptions') }}
)
select * from read_parquet('input/lines.parquet') as src
full join (select line_id, count(*) as n from published group by line_id) p using (line_id)
where n is distinct from 1 or src.line_id is null
