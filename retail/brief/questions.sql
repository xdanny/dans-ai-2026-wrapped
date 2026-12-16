-- Which dates had no activity, and what balance carried through?
SELECT sold_on, balance_pence
FROM cashbook WHERE sales_pence = 0 AND refunds_pence = 0 ORDER BY sold_on;

-- How much money did we keep in each market?
SELECT market, SUM(sales_pence) AS sales, SUM(refunds_pence) AS refunds, SUM(net_pence) AS kept
FROM product_leaders GROUP BY market ORDER BY market;

-- Which products occupy the top three places in each market, including ties?
SELECT market, net_rank, sku, net_pence
FROM product_leaders WHERE net_rank <= 3 ORDER BY market, net_rank, sku;
