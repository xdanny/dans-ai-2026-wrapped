select 'hourly_zone_metrics' as table_name
from {{ ref('hourly_zone_metrics') }}
group by pickup_zone, pickup_hour
having count(*) > 1 or pickup_zone is null or pickup_hour is null
union all
select 'daily_route_metrics'
from {{ ref('daily_route_metrics') }}
group by service_date, pickup_zone, dropoff_zone
having count(*) > 1 or service_date is null or pickup_zone is null or dropoff_zone is null
order by table_name
