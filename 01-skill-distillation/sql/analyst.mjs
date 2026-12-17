// The release check compares these six statements with the frozen briefs.
// Both the grade and the editor use the same label, sample and delivery step.
export const samples={"2011-12-a":"retail","2011-12-b":"retail-2011-12-b","2011-12-c":"deliveries","2011-12-d":"deliveries-d"};
export const steps={initial:"Initial build",update:"Update",repeat:"Repeated update",correction:"Corrections"};
export const queries={
  single:[
    {name:"Balances on days without activity",sql:`-- Which dates had no activity, and what balance carried through?
SELECT sold_on, balance_pence
FROM cashbook WHERE sales_pence = 0 AND refunds_pence = 0 ORDER BY sold_on;`},
    {name:"Sales, refunds and net by market",sql:`-- How much money did we keep in each market?
SELECT market, SUM(sales_pence) AS sales, SUM(refunds_pence) AS refunds, SUM(net_pence) AS kept
FROM product_leaders GROUP BY market ORDER BY market;`},
    {name:"Top three product ranks, including ties",sql:`-- Which products occupy the top three places in each market, including ties?
SELECT market, net_rank, sku, net_pence
FROM product_leaders WHERE net_rank <= 3 ORDER BY market, net_rank, sku;`},
  ],
  incremental:[
    {name:"Sales, refunds and net by market",sql:`SELECT market, sum(sales_pence) AS sales, sum(refunds_pence) AS refunds,
       sum(net_pence) AS kept
FROM cashbook
GROUP BY market
ORDER BY market;`},
    {name:"Rejected events and first ID by reason",sql:`SELECT reason, count(*) AS rejected, min(event_id) AS first_id
FROM exceptions
GROUP BY reason
ORDER BY reason;`},
    {name:"Quiet-day balances by market",sql:`SELECT booked_on, market, balance_pence
FROM cashbook
WHERE sales_pence = 0 AND refunds_pence = 0
ORDER BY booked_on, market;`},
  ],
};

export function checksFor(task,step=""){
  const phase=steps[step];
  if(task==="incremental" && !phase)throw Error("Choose a delivery");
  return queries[task].map(({name,sql},i)=>{
    // The browser stores all four deliveries together. Scope the reference
    // table to one delivery, leaving the graded SELECT unchanged.
    const table=i===1?"exceptions":"cashbook";
    const source=phase?"WITH "+table+" AS (\n  SELECT * EXCLUDE (step_no, step) FROM main."+table+" WHERE step = '"+step+"'\n)\n":"";
    return {
      id:"check-"+(i+1)+(phase?"-"+step:""), hidden:true, name,
      question:name+(phase?" · "+phase.toLowerCase():""),
      note:"Expected answer from the reference dbt project. Money is in whole pence. The grader compared every row in order.",
      sql:source+sql
    };
  });
}
