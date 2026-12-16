# Appendix · A smaller SQL exercise

Start with the [Taxi dbt experiment](../pipeline/README.md) for the transfer question. This earlier exercise asked for one SQLite query at a time on synthetic dispatch data. It has different tasks, conditions and grading. Its scores never enter the pipeline comparison.

Ten Sol teachers worked on the practice cases. The additional guidance came from accepted answers. Qwen4 tried each of 40 other questions under four conditions. A Python calculation checked the SQL on three database variants. One bad variant failed the answer. The reviewed guide includes subsequent human edits, so its score is exploratory.

The saved SQL generations used the earlier oMLX setup. All 160 student annotations were regenerated using the pinned [Quail and native Splash bridge](quail_bridge/README.md). A fresh generation today uses native Splash and may give different answers. The report keeps the historical answers intact.

~~~sh
cd distill
python3 -m taxilab.report
python3 -m quail_bridge.verify study/runs.json
python3 -m unittest discover -s tests
~~~

Run `python3 lab.py` at the repository root to open the [comparison view](viewer/) and [query bench](bench/) on loopback. A static copy can show saved answers and execute the main DuckDB queries. Running this appendix’s SQLite checker requires the Python lab.

The [data format](FORMAT.md) separates model review from local notes. Export browser notes if you want to carry them to another origin.
