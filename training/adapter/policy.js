// The Python scorer produced both views. The browser only displays saved text and results.
(() => {
  "use strict";
  const get = id => document.getElementById(id);
  const replay = JSON.parse(get("replay").textContent);
  const total = replay.tasks.length;
  const labels = ["Base", "Adapter"];
  let selected = 0;
  let diagnostic = false;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  const notes = {
    "Two bookings": [
      "Both replies wrap the expression in backticks. Those two characters mark code in Markdown, but they make the reply invalid Python.",
      "Both replies now reject bookings that only touch. For example, a booking ending at 3 shares no time with one starting at 3."
    ],
    "Night shift": [
      "The replies differ, yet they earn the same zero. The outer backticks stop the scorer before it can check a shift that crosses midnight.",
      "The base handles a shift from 23:00 to 01:00. The adapter still uses “? :” to choose between two expressions. Python rejects that syntax."
    ],
    "Packet order": [
      "The two replies are identical. The backticks stop the scorer before it can check whether 0 comes after 255.",
      "Both replies handle the wrap from 255 to 0. They also reject a jump of exactly 128, the first distance outside the allowed range."
    ],
    "A missed tick": [
      "The base wrote an explanation and reached the token limit. The adapter returned a shorter reply, but its backticks still blocked the tests.",
      "The base wrote prose, so we left it unchanged. The adapter now parses as Python, but its “if … else” expression falls outside the scorer’s allowed operations."
    ]
  };

  function describe(score) {
    if (score.reward) return "All cases passed";
    if (score.error?.includes("IfExp")) return "Conditional expression excluded";
    if (score.error?.includes("invalid character")) return "Invalid character in prose";
    return score.error ? "Invalid syntax" : "Failed a test case";
  }

  function answer(row, column, count, view) {
    const card = element("article");
    const header = element("div", undefined, "answer-head");
    const heading = element("h3", labels[column]);
    heading.append(element("span", "T=" + row.depth));
    const usage = row.finish === "length" ? row.tokens + "-token limit reached" : row.tokens + " tokens";
    const change = row.unwrapped === row.reply ? "Text unchanged" : "Backticks removed";
    header.append(heading, element("span", diagnostic ? change : usage, "fine"));

    const body = element("pre");
    const code = element("code");
    if (!diagnostic && row.reply !== row.unwrapped) {
      code.append(element("mark", "`"), row.unwrapped, element("mark", "`"));
    } else {
      code.textContent = diagnostic ? row.unwrapped : row.reply;
    }
    body.append(code);

    card.append(header, body);
    if (row.finish === "length") {
      body.id = "long-reply-" + row.depth;
      body.classList.add("collapsed");
      const read = element("button", "Show full reply", "text read-more");
      read.type = "button";
      read.setAttribute("aria-controls", body.id);
      read.setAttribute("aria-expanded", "false");
      read.addEventListener("click", () => {
        const collapsed = body.classList.toggle("collapsed");
        read.setAttribute("aria-expanded", String(!collapsed));
        read.textContent = collapsed ? "Show full reply" : "Show less";
      });
      card.append(read);
    }

    const score = row[view];
    const verdict = element("div", undefined, "verdict" + (score.reward ? " pass" : ""));
    const reason = element("strong", describe(score));
    if (score.error) reason.title = score.error;
    verdict.append(reason, element("span", score.actual.length + "/" + count + " tests ran · Reward " + score.reward));
    card.append(verdict);
    return card;
  }

  function renderCases(task, view) {
    get("case-title").textContent = "Inspect the " + task.cases.length + " test cases";
    get("case-note").textContent = (diagnostic ? "Formatting check. " : "Recorded run. ") +
      "“Skipped” means the scorer rejected the reply before it tried this input.";
    get("caption").textContent = task.name + (diagnostic ? ", formatting check" : ", recorded run");
    const results = get("results");
    results.replaceChildren();
    task.cases.forEach((test, index) => {
      const tr = element("tr");
      const input = element("td");
      input.append(element("code", task.fields.map((field, i) => field + "=" + test[i]).join(", ")));
      const expected = test[test.length - 1];
      tr.append(input, element("td", String(expected)));
      for (const row of task.pair) {
        const got = row[view].actual[index];
        tr.append(got === undefined ? element("td", "Skipped", "skipped")
          : element("td", String(got), got === expected ? "match" : "warn"));
      }
      results.append(tr);
    });
  }

  function show(index) {
    selected = index;
    const task = replay.tasks[index];
    const view = diagnostic ? "diagnostic" : "recorded";
    buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
    get("strip").setAttribute("aria-pressed", String(diagnostic));
    get("question").textContent = task.question;
    get("after").hidden = !diagnostic;
    get("answers").replaceChildren(...task.pair.map((r, i) => answer(r, i, task.cases.length, view)));
    get("finding").textContent = notes[task.name][Number(diagnostic)];
    get("next").firstChild.textContent = index === total - 1 ? "First prompt " : "Next prompt ";
    renderCases(task, view);
    const status = task.pair.map((r, i) => labels[i] + ". " + describe(r[view])).join(". ");
    get("announce").textContent = task.name + (diagnostic ? ". Formatting check. " : ". Recorded run. ") + status;
  }

  const buttons = replay.tasks.map((task, index) => {
    const button = element("button");
    button.type = "button";
    button.append(element("span", String(index + 1).padStart(2, "0")), task.name);
    button.addEventListener("click", () => show(index));
    get("choices").append(button);
    return button;
  });
  get("base-score").textContent = replay.recorded[0] + "/" + total;
  get("adapter-score").textContent = replay.recorded[1] + "/" + total;
  get("edited").textContent = replay.edited + " of " + total * 2;
  get("after-scores").textContent = replay.diagnostic.map((n, i) => labels[i] + " " + n + "/" + total).join("  ·  ");
  get("system").textContent = replay.system;
  get("date").dateTime = replay.timestamp;
  get("date").textContent = new Date(replay.timestamp).toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC"
  });
  get("strip").addEventListener("click", () => {
    diagnostic = !diagnostic;
    show(selected);
  });
  get("next").addEventListener("click", () => {
    show((selected + 1) % total);
    buttons[selected].focus({preventScroll: true});
    get("choices").scrollIntoView({block: "nearest"});
  });
  show(0);
})();
