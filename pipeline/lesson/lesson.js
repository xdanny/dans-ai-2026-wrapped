(() => {
  const rawEl = document.getElementById("lesson-evidence");
  if (!rawEl) return;
  const evidence = JSON.parse(rawEl.textContent);

  /* 1. Clock diagram view switch */
  const clockBoard = document.getElementById("clock-board");
  const clockButtons = clockBoard ? clockBoard.querySelectorAll("[data-clock-mode]") : [];
  clockButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const showMath = btn.dataset.clockMode === "math";
      clockBoard.classList.toggle("show-math", showMath);
      clockButtons.forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    });
  });

  /* 2. Four-trip quarantine prediction */
  const tripCards = Array.from(document.querySelectorAll(".trip-card"));
  const picks = new Map();
  const scoreLine = document.getElementById("predict-score");
  const checkBtn = document.getElementById("btn-check-predictions");
  const revealBtn = document.getElementById("btn-reveal-all");
  const resetBtn = document.getElementById("btn-reset-predictions");
  const tripsById = new Map(evidence.featuredTrips.map((t) => [String(t.tripId), t]));

  // Progressive enhancement: collapse verdicts only once JS is active so no-JS readers see all answers
  tripCards.forEach((card) => {
    const verdict = card.querySelector(".trip-verdict");
    if (verdict) verdict.hidden = true;
  });

  const updateScorePrompt = () => {
    if (!scoreLine) return;
    const count = picks.size;
    scoreLine.innerHTML =
      count === 0
        ? "Pick a verdict for each trip, then check against the contract."
        : `<strong>${count} of ${tripCards.length}</strong> selected. Check your predictions when ready.`;
  };

  tripCards.forEach((card) => {
    const id = card.dataset.tripId;
    const buttons = card.querySelectorAll(".choice");
    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        picks.set(id, btn.dataset.choice);
        buttons.forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
        card.classList.remove("is-right", "is-wrong");
        const verdict = card.querySelector(".trip-verdict");
        if (verdict) verdict.hidden = true;
        updateScorePrompt();
      });
    });
  });

  const evaluate = (revealUnpicked) => {
    let correct = 0;
    let answered = 0;
    tripCards.forEach((card) => {
      const id = card.dataset.tripId;
      const trip = tripsById.get(id);
      const verdictEl = card.querySelector(".trip-verdict");
      const tagEl = card.querySelector(".verdict-tag");
      const pick = picks.get(id);
      if (!pick && !revealUnpicked) return;
      if (pick) answered += 1;
      const isRight = pick === trip.contractVerdict;
      if (isRight) correct += 1;
      card.classList.toggle("is-right", Boolean(pick && isRight));
      card.classList.toggle("is-wrong", Boolean(pick && !isRight));
      if (verdictEl) verdictEl.hidden = false;
      if (tagEl) {
        if (!pick) {
          tagEl.textContent = "Contract verdict";
          tagEl.className = "verdict-tag ok";
        } else if (isRight) {
          tagEl.textContent = "Matches contract";
          tagEl.className = "verdict-tag ok";
        } else {
          tagEl.textContent = `Picked ${pick} · contract says ${trip.contractVerdict}`;
          tagEl.className = "verdict-tag bad";
        }
      }
    });
    if (scoreLine) {
      if (revealUnpicked && answered === 0) {
        scoreLine.innerHTML = "<strong>All 4 contract verdicts shown.</strong> Compare the last column with the minute-difference shortcut below.";
      } else {
        scoreLine.innerHTML = `<strong>${correct} of ${tripCards.length}</strong> matched the contract${answered < tripCards.length ? ` (${answered} picked)` : ""}.`;
      }
    }
  };

  if (checkBtn) {
    checkBtn.addEventListener("click", () => {
      if (picks.size === 0) {
        evaluate(true);
      } else {
        evaluate(true);
      }
    });
  }

  if (revealBtn) {
    revealBtn.addEventListener("click", () => evaluate(true));
  }

  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      picks.clear();
      tripCards.forEach((card) => {
        card.classList.remove("is-right", "is-wrong");
        card.querySelectorAll(".choice").forEach((b) => b.setAttribute("aria-pressed", "false"));
        const verdict = card.querySelector(".trip-verdict");
        if (verdict) verdict.hidden = true;
      });
      updateScorePrompt();
    });
  }

  /* 3. Before / After toggle and 24-month interactive strip */
  const diffSwitch = document.querySelectorAll("[data-ba-mode]");
  const colBefore = document.getElementById("diff-before");
  const colAfter = document.getElementById("diff-after");
  const monthsBox = document.getElementById("months-box");
  const monthsSummary = document.getElementById("months-summary");
  const monthReadout = document.getElementById("month-readout");
  const greenBarsEl = document.getElementById("bars-green");
  const yellowBarsEl = document.getElementById("bars-yellow");

  const monthLetters = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
  let baMode = "before";
  let selectedMonthId = "green-2025-01";
  const maxZero = Math.max(...evidence.monthly.map((m) => m.zeroMinAccepted));

  const renderMonthReadout = () => {
    const m = evidence.monthly.find((row) => row.id === selectedMonthId) || evidence.monthly[0];
    if (!monthReadout) return;
    const statusText =
      baMode === "before"
        ? "Archived Terra: fails trip_minutes > 0"
        : "Reference copy (>= 0): passes verifier";
    const statusClass = baMode === "before" ? "warn" : "";
    monthReadout.innerHTML =
      `<span><strong>${m.id}</strong> · ${m.accepted.toLocaleString()} accepted · ${m.quarantined} quarantined · ` +
      `<strong>${m.zeroMinAccepted}</strong> zero-minute trips · <strong>${m.zeroAvgRoutes}</strong> zero-avg routes</span>` +
      `<span class="${statusClass}">${statusText}</span>`;
  };

  const buildBars = (container, service) => {
    if (!container) return;
    container.innerHTML = "";
    evidence.monthly
      .filter((m) => m.service === service)
      .forEach((m) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "month-btn";
        btn.dataset.monthId = m.id;
        btn.setAttribute("aria-pressed", String(m.id === selectedMonthId));
        btn.setAttribute(
          "aria-label",
          `${m.id}: ${m.zeroMinAccepted} accepted zero-minute trips, ${m.zeroAvgRoutes} zero-average routes`
        );
        const pct = Math.max(12, Math.round((m.zeroMinAccepted / maxZero) * 100));
        btn.innerHTML = `<span class="bar-fill" style="height:${pct}%"></span><span class="m-lbl">${monthLetters[m.month - 1]}</span>`;
        btn.addEventListener("click", () => {
          selectedMonthId = m.id;
          document.querySelectorAll(".month-btn").forEach((b) => {
            b.setAttribute("aria-pressed", String(b.dataset.monthId === selectedMonthId));
          });
          renderMonthReadout();
        });
        container.appendChild(btn);
      });
  };

  buildBars(greenBarsEl, "green");
  buildBars(yellowBarsEl, "yellow");
  renderMonthReadout();

  diffSwitch.forEach((btn) => {
    btn.addEventListener("click", () => {
      baMode = btn.dataset.baMode;
      diffSwitch.forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      if (colBefore && colAfter) {
        colBefore.classList.toggle("dim", baMode === "after");
        colAfter.classList.toggle("dim", baMode === "before");
      }
      if (monthsBox) {
        monthsBox.classList.toggle("mode-after", baMode === "after");
      }
      if (monthsSummary) {
        if (baMode === "before") {
          monthsSummary.textContent = "Archived Terra (> 0): 0 / 24 pass";
          monthsSummary.className = "months-summary fail";
        } else {
          monthsSummary.textContent = "Reference copy (>= 0): 24 / 24 pass";
          monthsSummary.className = "months-summary pass";
        }
      }
      renderMonthReadout();
    });
  });

  /* 4. Subtle outline active section tracking */
  const navLinks = Array.from(document.querySelectorAll(".outline a[href^='#']"));
  const sections = navLinks
    .map((a) => document.querySelector(a.getAttribute("href")))
    .filter(Boolean);

  if ("IntersectionObserver" in window && sections.length > 0) {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (!visible) return;
        const id = `#${visible.target.id}`;
        navLinks.forEach((link) => {
          if (link.getAttribute("href") === id) {
            link.setAttribute("aria-current", "location");
          } else {
            link.removeAttribute("aria-current");
          }
        });
      },
      { rootMargin: "-15% 0px -65% 0px", threshold: 0 }
    );
    sections.forEach((s) => observer.observe(s));
  }
})();
