(function () {
  "use strict";

  // 1. Exercise 1: Multi-turn SQL history & repair
  var SQL_MODES = {
    expert: {
      matchRow: "1",
      rowClass: "row-match",
      warn: false,
      turn2Text: "Turn 2 in history: ",
      turn2Code: "WHERE customers.country = 'FR'",
      turn2Tail: " returned FR · 125.",
      sqlParts: [
        "SELECT customers.name,\n       SUM(orders.amount) AS revenue\nFROM orders\nJOIN customers ON orders.customer_id = customers.id\n",
        { mark: "WHERE customers.country = 'FR'", bad: false },
        "\nGROUP BY customers.name\nORDER BY revenue DESC\nLIMIT 1;"
      ],
      title: "Result: Alice · 100 (matches reference)",
      body: "Because Turn 2 used the stored code 'FR', Turn 3 keeps the filter and groups French orders by customer. Across 680 CoSQL questions, giving the direct adapter clean earlier SQL produced 237 matches."
    },
    self: {
      matchRow: null,
      rowClass: "",
      warn: true,
      turn2Text: "Turn 2 in history: ",
      turn2Code: "WHERE customers.country = 'France'",
      turn2Tail: " ran cleanly and returned 0 rows.",
      sqlParts: [
        "SELECT customers.name,\n       SUM(orders.amount) AS revenue\nFROM orders\nJOIN customers ON orders.customer_id = customers.id\n",
        { mark: "WHERE customers.country = 'France'", bad: true },
        "\nGROUP BY customers.name\nORDER BY revenue DESC\nLIMIT 1;"
      ],
      title: "Result: no rows returned (valid syntax, wrong code)",
      body: "Nobody rewrites Question 3 to rescue Question 2. Carrying 'France' forward produces valid SQL and an empty table—which does not mean French revenue was zero. On self-generated history, the direct adapter fell from 237 to 61 matches (5 of 193 full conversations)."
    },
    drop: {
      matchRow: "2",
      rowClass: "row-wrong",
      warn: true,
      turn2Text: "Turn 4 prompt: ",
      turn2Code: "Repair the empty query and show the top customer there",
      turn2Tail: " — tempted to drop the filter.",
      sqlParts: [
        "SELECT customers.name,\n       SUM(orders.amount) AS revenue\nFROM orders\nJOIN customers ON orders.customer_id = customers.id\n",
        { mark: "-- WHERE clause omitted to escape empty result", bad: true },
        "\nGROUP BY customers.name\nORDER BY revenue DESC\nLIMIT 1;"
      ],
      title: "Result: Cara · 200 (wrong country: US)",
      body: "Removing the filter makes the empty table disappear, so a check that only verifies a non-empty result would pass this repair. Comparing actual result rows catches that Cara’s 200 belongs to the US, not France."
    },
    fiveStep: {
      matchRow: null,
      rowClass: "",
      warn: true,
      turn2Text: "Actual 5-step repair test: ",
      turn2Code: "France → FR supplied in prompt",
      turn2Tail: " alongside schema and failed SQL.",
      sqlParts: [
        "SELECT customers.name,\n       SUM(orders.amount) AS revenue\nFROM orders\nJOIN customers ON orders.customer_id = customers.id\n",
        { mark: "WHERE customers.country_code = 'France'", bad: true },
        "\n",
        { mark: "GROUP BY customers.customer_id, customers.name", bad: true },
        "\nORDER BY revenue DESC\nLIMIT 1;"
      ],
      title: "Result: SQLite error (no such column: customers.customer_id)",
      body: "After five training steps, both the direct and recovery adapters joined on customers.id and then grouped by customers.customer_id three lines later. Even if you fix the column name, keeping 'France' still returns zero rows."
    }
  };

  function renderCodeParts(container, parts) {
    container.replaceChildren();
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (typeof part === "string") {
        container.append(document.createTextNode(part));
      } else {
        var mark = document.createElement("mark");
        if (part.bad) mark.className = "bad";
        mark.textContent = part.mark;
        container.append(mark);
      }
    }
  }

  var sqlButtons = Array.prototype.slice.call(
    document.querySelectorAll("button[data-sql-mode]")
  );
  var dbRows = Array.prototype.slice.call(
    document.querySelectorAll("#sql-db-rows tr")
  );
  var turn2Summary = document.getElementById("sql-turn2-summary");
  var sqlDisplay = document.getElementById("sql-query-display");
  var sqlVerdictBox = document.getElementById("sql-verdict-box");
  var sqlVerdictTitle = document.getElementById("sql-verdict-title");
  var sqlVerdictBody = document.getElementById("sql-verdict-body");

  function setSqlMode(modeKey) {
    var cfg = SQL_MODES[modeKey];
    if (!cfg) return;

    sqlButtons.forEach(function (btn) {
      btn.setAttribute("aria-pressed", String(btn.dataset.sqlMode === modeKey));
    });

    dbRows.forEach(function (tr) {
      tr.className = tr.dataset.rowId === cfg.matchRow ? cfg.rowClass : "";
    });

    if (turn2Summary) {
      turn2Summary.replaceChildren();
      var strong = document.createElement("strong");
      strong.textContent = cfg.turn2Text;
      var code = document.createElement("code");
      code.textContent = cfg.turn2Code;
      turn2Summary.append(strong, code, document.createTextNode(cfg.turn2Tail));
    }

    if (sqlDisplay) {
      renderCodeParts(sqlDisplay, cfg.sqlParts);
    }

    if (sqlVerdictBox) {
      sqlVerdictBox.classList.toggle("is-warn", cfg.warn);
    }
    if (sqlVerdictTitle) sqlVerdictTitle.textContent = cfg.title;
    if (sqlVerdictBody) sqlVerdictBody.textContent = cfg.body;
  }

  sqlButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      setSqlMode(btn.dataset.sqlMode);
    });
  });

  // 2. Exercise 2: DeepSWE 3/107 vs 3/107 tie & stop-cap audit
  var DEEPSWE_ROOT =
    "https://github.com/datacurve-ai/deep-swe/blob/0b9fabbb63b9104d678fe965e1632f2dd9eaa2ea/tasks/";

  var TASKS = {
    "ofetch-per-origin-circuit-breaker": {
      winner: "stock",
      winStop: "token_cap",
      stockHead: "Stock Qwen4 · Pass",
      stockLine:
        "Non-empty diff · stopped at token_cap after 416 s (exhausted all 24,576 output tokens on model call 26).",
      adaptedHead: "Adapted 4-pass · Fail",
      adaptedLine:
        "Non-empty diff · stopped at token_cap after 1,376 s (spread the token budget across 55 model calls).",
      story:
        "When an upstream origin repeatedly fails, the client must trip a circuit breaker for that host while still serving other origins. Stock Qwen4 spent its output allowance in fewer, larger steps and left a passing fix before the cap cut it off."
    },
    "psd-tools-blend-range-api": {
      winner: "stock",
      winStop: "token_cap",
      stockHead: "Stock Qwen4 · Pass",
      stockLine:
        "Non-empty diff · stopped at token_cap after 1,036 s (21,252 output tokens; context hit 65,167 + 369 = 65,536).",
      adaptedHead: "Adapted 4-pass · Fail",
      adaptedLine:
        "Non-empty diff · stopped at turn_cap after 1,080 s.",
      story:
        "Here token_cap did not mean running out of output tokens. Stock Qwen4 still had output budget left, but accumulated file reads and test logs filled the 65,536-token context window on its final call—after the working patch was already on disk."
    },
    "claude-code-by-agents-recursive-delegation": {
      winner: "stock",
      winStop: "turn_cap",
      stockHead: "Stock Qwen4 · Pass",
      stockLine:
        "Non-empty diff · stopped at turn_cap after 1,239 s.",
      adaptedHead: "Adapted 4-pass · Fail",
      adaptedLine:
        "Non-empty diff · stopped at turn_cap after 1,228 s.",
      story:
        "Both runs edited the repository and ran right up to the 64-call ceiling at nearly identical wall-clock times (20.6 min vs. 20.5 min). Only stock Qwen4’s diff cleared the independent verifier."
    },
    "httpx-deterministic-cookie-store": {
      winner: "adapted",
      winStop: "turn_cap",
      stockHead: "Stock Qwen4 · Fail",
      stockLine:
        "Non-empty diff · stopped at token_cap after 874 s (spent all 24,576 output tokens).",
      adaptedHead: "Adapted 4-pass · Pass",
      adaptedLine:
        "Non-empty diff · stopped at turn_cap after 1,377 s (64 tool calls).",
      story:
        "The cookie store had to distinguish a comma inside an HTTP expiry date from a comma separating two cookies. Adapted Qwen4 made its final edit to _cookiestore.py on tool call 59, then spent calls 60–64 running pytest—confirming 62 new tests, 1,400 suite tests, and 69 combined cookie tests right as call 64 hit the turn limit."
    },
    "returns-validated-error-accumulation": {
      winner: "adapted",
      winStop: "turn_cap",
      stockHead: "Stock Qwen4 · Fail",
      stockLine:
        "Empty diff · stopped at turn_cap after 998 s without writing an edit.",
      adaptedHead: "Adapted 4-pass · Pass",
      adaptedLine:
        "Non-empty diff · stopped at turn_cap after 984 s.",
      story:
        "This is the one winning repository where the losing side left no patch at all: stock Qwen4 spent its call allowance inspecting files and exited with an empty diff, while four-pass Qwen4 landed a passing implementation in the same 16.4-minute window."
    },
    "ts-pattern-match-each": {
      winner: "adapted",
      winStop: "turn_cap",
      stockHead: "Stock Qwen4 · Fail",
      stockLine:
        "Non-empty diff · stopped at turn_cap after 1,159 s.",
      adaptedHead: "Adapted 4-pass · Pass",
      adaptedLine:
        "Non-empty diff · stopped at turn_cap after 1,046 s.",
      story:
        "Both models produced non-empty TypeScript diffs and both kept running until the 64-call turn ceiling stopped their containers. The independent test suite passed only the four-pass patch."
    }
  };

  var gradeButtons = Array.prototype.slice.call(
    document.querySelectorAll("button[data-grade-rule]")
  );
  var taskButtons = Array.prototype.slice.call(
    document.querySelectorAll("button[data-task-id]")
  );

  var currentRule = "verifier";
  var currentTask = "httpx-deterministic-cookie-store";

  function updateDeepSwe() {
    var cleanOnly = currentRule === "cleanExit";

    gradeButtons.forEach(function (btn) {
      btn.setAttribute(
        "aria-pressed",
        String(btn.dataset.gradeRule === currentRule)
      );
    });

    var scoreStock = document.getElementById("score-stock");
    var subStock = document.getElementById("sub-stock");
    var cellStock = document.getElementById("cell-stock");
    var scoreAdapted = document.getElementById("score-adapted");
    var subAdapted = document.getElementById("sub-adapted");
    var cellAdapted = document.getElementById("cell-adapted");
    var subBoth = document.getElementById("sub-both");

    if (cleanOnly) {
      if (scoreStock) scoreStock.textContent = "0 / 107";
      if (subStock) subStock.textContent = "0 runs stopped with label 'solve'";
      if (cellStock) cellStock.classList.add("is-zero");

      if (scoreAdapted) scoreAdapted.textContent = "0 / 107";
      if (subAdapted) subAdapted.textContent = "0 runs stopped with label 'solve'";
      if (cellAdapted) {
        cellAdapted.classList.remove("is-teal");
        cellAdapted.classList.add("is-zero");
      }
      if (subBoth) subBoth.textContent = "Every working patch hit a cap first";
    } else {
      if (scoreStock) scoreStock.textContent = "3 / 107";
      if (subStock) subStock.textContent = "2 token_cap · 1 turn_cap";
      if (cellStock) cellStock.classList.remove("is-zero");

      if (scoreAdapted) scoreAdapted.textContent = "3 / 107";
      if (subAdapted) subAdapted.textContent = "3 turn_cap · 88 visits/token";
      if (cellAdapted) {
        cellAdapted.classList.add("is-teal");
        cellAdapted.classList.remove("is-zero");
      }
      if (subBoth) subBoth.textContent = "43 left non-empty diffs on both";
    }

    taskButtons.forEach(function (btn) {
      var id = btn.dataset.taskId;
      var t = TASKS[id];
      btn.setAttribute("aria-pressed", String(id === currentTask));
      btn.classList.toggle("is-zeroed", cleanOnly);
      var word = btn.querySelector(".verdict-word");
      if (word && t) {
        word.textContent = cleanOnly
          ? "Excluded · " + t.winStop
          : "Pass · " + t.winStop;
      }
    });

    var info = TASKS[currentTask];
    if (!info) return;

    var nameEl = document.getElementById("receipt-task-name");
    var linkEl = document.getElementById("receipt-task-link");
    var sides = document.querySelectorAll("#task-receipt .receipt-side b");
    var stockEl = document.getElementById("receipt-stock-line");
    var adaptedEl = document.getElementById("receipt-adapted-line");
    var storyEl = document.getElementById("receipt-story");

    if (nameEl) nameEl.textContent = currentTask;
    if (linkEl) {
      linkEl.href = DEEPSWE_ROOT + currentTask + "/instruction.md";
    }
    if (sides.length === 2) {
      sides[0].textContent =
        cleanOnly && info.winner === "stock"
          ? "Stock Qwen4 · Pass discarded by stop filter"
          : info.stockHead;
      sides[1].textContent =
        cleanOnly && info.winner === "adapted"
          ? "Adapted 4-pass · Pass discarded by stop filter"
          : info.adaptedHead;
    }
    if (stockEl) stockEl.textContent = info.stockLine;
    if (adaptedEl) adaptedEl.textContent = info.adaptedLine;
    if (storyEl) {
      storyEl.textContent = cleanOnly
        ? "Because Pi ended on " +
          info.winStop +
          " rather than classification = 'solve', filtering for clean exits throws this working patch away. " +
          info.story
        : info.story;
    }
  }

  gradeButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      currentRule = btn.dataset.gradeRule;
      updateDeepSwe();
    });
  });

  taskButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      currentTask = btn.dataset.taskId;
      updateDeepSwe();
    });
  });

  // 3. Quiet scroll progress bar & margin outline highlighter
  var progressBar = document.getElementById("progress-bar");
  var sections = Array.prototype.slice.call(
    document.querySelectorAll(".prose-section")
  );
  var outlineLinks = Array.prototype.slice.call(
    document.querySelectorAll(".outline ol a")
  );

  function onScroll() {
    var doc = document.documentElement;
    var scrollable = doc.scrollHeight - doc.clientHeight;
    if (progressBar) {
      var pct = scrollable > 0 ? Math.min(100, Math.max(0, (window.scrollY / scrollable) * 100)) : 0;
      progressBar.style.width = pct.toFixed(1) + "%";
    }

    var activeId = sections.length ? sections[0].id : "";
    var threshold = window.scrollY + 130;
    for (var i = 0; i < sections.length; i++) {
      if (sections[i].offsetTop <= threshold) {
        activeId = sections[i].id;
      }
    }
    outlineLinks.forEach(function (link) {
      var match = link.getAttribute("href") === "#" + activeId;
      if (match) {
        link.setAttribute("aria-current", "true");
      } else {
        link.removeAttribute("aria-current");
      }
    });
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  onScroll();
})();
