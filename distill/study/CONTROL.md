---
name: sqlite-review
description: Use when writing an analytical query in SQLite.
---

# Review a SQLite query

Read the request in full and decide which columns the analyst expects in the result. Match each term to its source in the schema. Use the spelling from the supplied database and check the names of the columns that appear in more than one relation.

Choose a clear name for each common table expression. Quote an identifier with double quotes if a reserved word might cause a syntax error. Use single quotes for string literals. Spell out join keys so a reader can tell which columns relate the tables. Avoid implicit joins and SELECT * in the final result.

Check the data types of each expression. SQLite uses dynamic typing. An arithmetic expression can return an integer when both arguments are integers. Distinguish the need for a real number from a requirement for an integer. Review the handling of NULLs in comparisons and calculations.

Use parentheses around compound logical expressions when the intended combination of AND and OR could be unclear. Keep each transformation small enough to describe in a sentence. Prefer descriptive column aliases for derived measures and use consistent indentation.

Check that each selected value is either a grouping key or a well-defined aggregate when using GROUP BY. Decide whether the result should contain duplicate rows and what would make two rows equivalent. Confirm that all operations are available in SQLite and avoid functions or clauses specific to other database engines.

Mentally run a small example through each step. Consider both ordinary inputs and boundary cases. Work out what should be returned if a step produces no rows. Check that any ORDER BY clause refers to a visible column and that the query can run as one statement.

Read the request one last time. Verify the number and order of output columns, the units and the scope of each measure. Remove any exploratory columns that were useful only while designing the query. Return only the requested query.
