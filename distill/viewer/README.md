# SQLite appendix

This exploratory test asks Qwen4 to write one SQLite query at a time against synthetic taxi records. The main transfer study tests complete dbt projects separately.

From the repository root, run

```sh
python3 lab.py
```

Open [the appendix](http://127.0.0.1:8714/distill/viewer/). It reads [the saved runs](../study/runs.json) and any extra teacher examples in [teachers.json](../study/teachers.json). No inference service, model download or JavaScript build is needed. **Load JSON** opens a different [version 1 dataset](../FORMAT.md) in this browser.

## Read the comparison

The first question by ID compares the model with no skill against the same model with the distilled instructions. In the saved example, the first query counted 38 rides in Ash. Keeping the latest dispatch revision gives the correct 13.

- **Browse questions** searches and filters the runs. You can separate queries that returned the wrong rows from SQL errors.
- **SQL and checks** shows the submitted queries and each answer’s own output and reference rows. The grader checks all three datasets and ignores row order. It saves the first failure or, for a pass, the first dataset. When two examples come from different datasets, compare each with its own reference. The overview shows a pair of rows only when the data and entity match.
- **Prompt and schema** contains the original wording, table definitions and business rules. **Comparison and source** switches between the baseline, general SQL advice, distilled instructions and edited instructions.
- **Results** compares the same questions across conditions. **Method** shows the instructions and Sol demonstrations. Teacher runs are excluded from student scores. Blind Quail comments are qualitative and do not affect grades.

## Record a finding

Expand **Trace and notes** and choose **+ Note** on an event. Save with the button or Cmd/Ctrl+Enter. **Notes** lets you jump back to the event, export a JSON file, or import notes by merging or replacing them.

Notes stay in browser storage for this origin and dataset. They are keyed to the run and zero-based event index, with a content hash to detect changes. If browser storage is unavailable, export before closing the page. Neither annotations nor imported data change the saved study files.

Press `?` for shortcuts, `/` to search, or `j` and `k` to move between questions.
