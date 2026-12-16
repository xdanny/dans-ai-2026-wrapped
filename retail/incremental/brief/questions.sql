SELECT market, sum(sales_pence) AS sales, sum(refunds_pence) AS refunds,
       sum(net_pence) AS kept
FROM cashbook
GROUP BY market
ORDER BY market;

SELECT reason, count(*) AS rejected, min(event_id) AS first_id
FROM exceptions
GROUP BY reason
ORDER BY reason;

SELECT booked_on, market, balance_pence
FROM cashbook
WHERE sales_pence = 0 AND refunds_pence = 0
ORDER BY booked_on, market;
