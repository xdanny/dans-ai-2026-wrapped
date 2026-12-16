/* ==========================================================================
   app.js — SQLite appendix
   Static, self-contained, zero external dependencies, strict safe DOM rendering.
   ========================================================================== */
(function (global) {
  "use strict";

  var Data = global.DistillData;
  var Notes = global.DistillNotes;
  var UI = global.DistillRender;
  var el = UI.el;
  var clear = UI.clear;

  var DEFAULT_DATASET_URL = "../study/runs.json";
  var DEFAULT_TEACHERS_URL = "../study/teachers.json";

  var state = {
    model: null,
    noteStore: null,
    view: "compare", // compare | evidence | skill | notes
    openSections: new Set(),

    // Active comparison pair (defaults to base vs skill)
    leftCond: "base",
    rightCond: "skill",

    // Compare rail filters
    searchQuery: "",
    outcomeFilter: "all", // all | win | regression | both_fail | both_pass | error | annotated | teacher_only
    familyFilter: "all",
    tagFilter: "all",
    includeTeacherOnly: false,

    // Selected task & compare display mode
    selectedTaskId: null,
    stageMode: "pair", // pair | single:<cond>
    sqlDiffMode: "side", // side | unified | raw
    eventFilter: "all", // all | answer_check | cmd_proc | annotated
    expandAllEvents: false,
    expandedEventKeys: new Set(),
    highlightedEventKey: null,
    activeNoteEditor: null, // { runId, eventIndex, editingNoteId }

    // Evidence ledger filters
    ledgerCondition: "all",
    ledgerStatus: "all",
    ledgerQuery: "",

    // Skill & Teacher tab state
    skillArtifactTab: "skill", // skill | reviewedSkill | diff | control
    skillRawMode: false,
    skillSearch: "",
    selectedTeacherId: null,
    teacherSearch: "",
    teacherExpandAll: false,

    // Notes tab state
    notesSearch: "",
    notesLabelFilter: "all",
    importMode: "merge",
    editingNoteListId: null,
    confirmClearNotes: false,

    // Drawers & Modals
    skillDrawerOpen: false,
    shortcutsOpen: false
  };

  /* ------------------------------------------------------------------------
     DOM References
     ------------------------------------------------------------------------ */
  var dom = {};

  function cacheDom() {
    dom.statusScreen = document.getElementById("status-screen");
    dom.traceRail = document.getElementById("trace-rail");
    dom.railCounter = document.getElementById("rail-counter");
    dom.railList = document.getElementById("rail-list");
    dom.railSearch = document.getElementById("rail-search");
    dom.railSearchClear = document.getElementById("rail-search-clear");
    dom.filterOutcome = document.getElementById("filter-outcome");
    dom.filterFamily = document.getElementById("filter-family");
    dom.filterTag = document.getElementById("filter-tag");
    dom.toggleIncludeTeacher = document.getElementById("toggle-include-teacher");
    dom.btnResetFilters = document.getElementById("btn-reset-filters");
    dom.btnCloseRail = document.getElementById("btn-close-rail");
    dom.compareStage = document.getElementById("compare-stage");

    dom.viewCompare = document.getElementById("view-compare");
    dom.viewEvidence = document.getElementById("view-evidence");
    dom.viewSkill = document.getElementById("view-skill");
    dom.viewNotes = document.getElementById("view-notes");

    dom.tabs = Array.prototype.slice.call(document.querySelectorAll(".nav-tab"));
    dom.btnOpenSkillDrawer = document.getElementById("btn-open-skill-drawer");
    dom.skillDrawer = document.getElementById("skill-drawer");
    dom.skillDrawerBackdrop = document.getElementById("skill-drawer-backdrop");
    dom.skillDrawerBody = document.getElementById("skill-drawer-body");
    dom.btnCloseSkillDrawer = document.getElementById("btn-close-skill-drawer");
    dom.btnDrawerOpenTab = document.getElementById("btn-drawer-open-tab");

    dom.btnShortcuts = document.getElementById("btn-shortcuts");
    dom.shortcutsModal = document.getElementById("shortcuts-modal");
    dom.shortcutsBackdrop = document.getElementById("shortcuts-backdrop");
    dom.btnCloseShortcuts = document.getElementById("btn-close-shortcuts");

    dom.datasetFileInput = document.getElementById("dataset-file-input");
    dom.toastRegion = document.getElementById("toast-region");
  }

  /* ------------------------------------------------------------------------
     Toast Feedback & Clipboard
     ------------------------------------------------------------------------ */
  function showToast(message, isError) {
    var toast = el("div", {
      className: "toast" + (isError ? " is-error" : ""),
      text: message
    });
    dom.toastRegion.appendChild(toast);
    setTimeout(function () {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 3400);
  }

  function copyText(text, label) {
    if (!navigator.clipboard || !navigator.clipboard.writeText) {
      showToast("Clipboard unavailable in this browser context.", true);
      return;
    }
    navigator.clipboard.writeText(text).then(function () {
      showToast((label || "Text") + " copied.");
    }, function () {
      showToast("Could not copy to clipboard.", true);
    });
  }

  /* ------------------------------------------------------------------------
     Dataset Loading (../study/runs.json + optional ../study/teachers.json)
     ------------------------------------------------------------------------ */
  function fetchJsonQuiet(url) {
    return fetch(url, { cache: "no-store" }).then(function (resp) {
      if (!resp.ok) {
        var err = new Error("HTTP " + resp.status + " " + resp.statusText);
        err.status = resp.status;
        throw err;
      }
      return resp.json();
    });
  }

  function loadDefaultDataset() {
    renderLoadingScreen();

    var runsPromise = fetchJsonQuiet(DEFAULT_DATASET_URL)
      .then(function (data) { return { ok: true, data: data }; })
      .catch(function (err) { return { ok: false, error: err }; });

    var teachersPromise = fetchJsonQuiet(DEFAULT_TEACHERS_URL)
      .then(function (data) {
        var arr = Array.isArray(data)
          ? data
          : (Data.isPlainObject(data) && Array.isArray(data.runs) ? data.runs : null);
        if (!arr) return { ok: false, data: [] };
        return { ok: true, data: arr };
      })
      .catch(function () { return { ok: false, data: [] }; });

    Promise.all([runsPromise, teachersPromise]).then(function (results) {
      var runsRes = results[0];
      var teachersRes = results[1];

      if (runsRes.ok) {
        try {
          applyLoadedDataset(runsRes.data, {
            sourceLabel: DEFAULT_DATASET_URL,
            extraTeachers: teachersRes.ok ? teachersRes.data : []
          });
        } catch (parseErr) {
          renderErrorScreen("Invalid dataset in " + DEFAULT_DATASET_URL, parseErr.message, teachersRes.ok ? teachersRes.data : []);
        }
      } else {
        var isFileProto = global.location && global.location.protocol === "file:";
        var detail = isFileProto
          ? "Browsers block reading ../study/runs.json over file://. Run python3 lab.py from the repository root or open a local JSON file below."
          : ("Could not fetch " + DEFAULT_DATASET_URL + " (" + (runsRes.error ? runsRes.error.message : "network error") + "). Real evaluation results may not be generated yet, or the viewer is being served from a different directory.");
        renderErrorScreen("Dataset not loaded yet", detail, teachersRes.ok ? teachersRes.data : []);
      }
    });
  }

  function renderLoadingScreen() {
    hideAllViews();
    clear(dom.statusScreen);
    dom.statusScreen.hidden = false;
    dom.statusScreen.appendChild(el("div", { className: "status-card" }, [
      el("span", { className: "eyebrow", text: "Loading Dataset" }),
      el("h2", { text: "Reading ../study/runs.json…" }),
      el("p", { text: "Looking for the static distillation trace dataset over local HTTP." })
    ]));
  }

  function renderErrorScreen(heading, message, fallbackTeachers) {
    hideAllViews();
    clear(dom.statusScreen);
    dom.statusScreen.hidden = false;

    var actions = [
      el("label", {
        className: "btn btn-primary file-trigger",
        text: "Load local runs.json…",
        attrs: { for: "dataset-file-input" }
      }),
      el("button", {
        className: "btn",
        text: "Retry ../study/runs.json",
        attrs: { type: "button" },
        on: { click: loadDefaultDataset }
      }),
      el("a", {
        className: "btn btn-quiet",
        text: "← Return to Team AI Lab",
        attrs: { href: "../../index.html" }
      })
    ];

    if (fallbackTeachers && fallbackTeachers.length > 0 && Data.isPlainObject(fallbackTeachers[0])) {
      actions.unshift(el("button", {
        className: "btn",
        text: "Inspect " + fallbackTeachers.length + " teacher traces (../study/teachers.json)",
        attrs: { type: "button" },
        on: {
          click: function () {
            try {
              applyLoadedDataset({
                version: 1,
                title: "Teacher Demonstrations (runs.json pending)",
                model: (typeof fallbackTeachers[0].model === "string" && fallbackTeachers[0].model) || "Teacher",
                context: "Loaded teacher demonstrations from ../study/teachers.json. Student evaluation metrics are unavailable until ../study/runs.json is present.",
                runs: fallbackTeachers
              }, {
                sourceLabel: DEFAULT_TEACHERS_URL,
                extraTeachers: []
              });
              setView("skill");
            } catch (err) {
              showToast("Invalid teachers.json: " + err.message, true);
            }
          }
        }
      }));
    }

    dom.statusScreen.appendChild(el("div", { className: "status-card is-error" }, [
      el("span", { className: "eyebrow", text: "No Evaluation Dataset" }),
      el("h2", { text: heading }),
      el("p", { text: message }),
      el("pre", {
        className: "status-code",
        text: "python3 lab.py\n# Open http://127.0.0.1:8714/distill/viewer/"
      }),
      el("div", { className: "status-actions" }, actions)
    ]));
  }

  function applyLoadedDataset(rawJson, options) {
    var model = Data.validateAndBuildModel(rawJson, options);
    state.model = model;
    state.noteStore = Notes.createStore(model.fingerprint);

    // Reset pair to default (prefers base vs skill)
    state.leftCond = model.defaultPair.left;
    state.rightCond = model.defaultPair.right;

    // Reset filters
    state.searchQuery = "";
    state.outcomeFilter = "all";
    state.familyFilter = "all";
    state.tagFilter = "all";
    state.includeTeacherOnly = model.evalTasks.length === 0 && model.teacherTasks.length > 0;
    state.stageMode = state.rightCond ? "pair" : ("single:" + state.leftCond);
    state.expandedEventKeys = new Set();
    state.activeNoteEditor = null;
    state.highlightedEventKey = null;

    // Choose initial artifact tab in Skill & Teacher view
    if (model.skill) state.skillArtifactTab = "skill";
    else if (model.reviewedSkill) state.skillArtifactTab = "reviewedSkill";
    else if (model.control) state.skillArtifactTab = "control";
    else state.skillArtifactTab = "skill";

    state.selectedTeacherId = model.teacherRuns.length ? model.teacherRuns[0].id : null;

    state.openSections.clear();
    dom.btnOpenSkillDrawer.hidden = !(model.skill || model.reviewedSkill || model.control);

    populateFilterDropdowns();
    applyHashOrInitialSelection();

    dom.statusScreen.hidden = true;
    renderAll();
  }

  function populateFilterDropdowns() {
    var model = state.model;

    clear(dom.filterFamily);
    dom.filterFamily.appendChild(el("option", { text: "All families (" + model.families.length + ")", attrs: { value: "all" } }));
    for (var i = 0; i < model.families.length; i++) {
      dom.filterFamily.appendChild(el("option", { text: model.families[i], attrs: { value: model.families[i] } }));
    }

    clear(dom.filterTag);
    dom.filterTag.appendChild(el("option", { text: "All Quail tags (" + model.tags.length + ")", attrs: { value: "all" } }));
    for (var j = 0; j < model.tags.length; j++) {
      dom.filterTag.appendChild(el("option", { text: model.tags[j], attrs: { value: model.tags[j] } }));
    }

    dom.railSearch.value = state.searchQuery;
    dom.railSearchClear.hidden = !state.searchQuery;
    dom.filterOutcome.value = state.outcomeFilter;
    dom.filterFamily.value = state.familyFilter;
    dom.filterTag.value = state.tagFilter;
    dom.toggleIncludeTeacher.checked = state.includeTeacherOnly;
  }

  function applyHashOrInitialSelection() {
    var hash = (global.location && global.location.hash) ? global.location.hash.replace(/^#/, "") : "";
    var parts = hash.split("/");
    var route = parts[0];
    var sub = parts[1] ? decodeURIComponent(parts[1]) : null;

    if (route === "evidence" || route === "skill" || route === "notes" || route === "compare") {
      state.view = route;
    } else {
      state.view = "compare";
    }

    if (route === "compare" && sub && state.model.taskMap[sub]) {
      state.selectedTaskId = sub;
      if (state.model.taskMap[sub].isTeacherOnly) {
        state.includeTeacherOnly = true;
        dom.toggleIncludeTeacher.checked = true;
      }
      return;
    }

    if (route === "skill" && sub && state.model.runById[sub]) {
      state.selectedTeacherId = sub;
    }

    // Use question ID order, independent of grades and randomized run order.
    var first = getFilteredTasks()[0];
    state.selectedTaskId = first ? first.task : null;
  }

  function syncUrlHash() {
    if (!global.history || !global.history.replaceState) return;
    var nextHash = "#" + state.view;
    if (state.view === "compare" && state.selectedTaskId) {
      nextHash += "/" + encodeURIComponent(state.selectedTaskId);
    } else if (state.view === "skill" && state.selectedTeacherId) {
      nextHash += "/" + encodeURIComponent(state.selectedTeacherId);
    }
    if (global.location.hash !== nextHash) {
      try {
        global.history.replaceState(null, "", nextHash);
      } catch (_err) {
        // Ignore restricted history contexts
      }
    }
  }

  /* ------------------------------------------------------------------------
     Filtering & Derived Task Lists
     ------------------------------------------------------------------------ */
  function getTaskPairOutcome(taskObj) {
    if (taskObj.isTeacherOnly) return "teacher_only";
    var l = state.leftCond ? taskObj.runsByCondition[state.leftCond] : null;
    var r = state.rightCond ? taskObj.runsByCondition[state.rightCond] : null;
    return Data.classifyPairOutcome(l, r);
  }

  function getNotesForTask(taskObj) {
    if (!state.noteStore || !taskObj) return [];
    var ids = taskObj.allRuns.map(function (r) { return r.id; });
    return state.noteStore.getForTask(taskObj.task, ids);
  }

  function getFilteredTasks() {
    if (!state.model) return [];
    var baseList = state.includeTeacherOnly || state.outcomeFilter === "teacher_only"
      ? state.model.tasks
      : state.model.evalTasks;

    return baseList.filter(function (t) {
      var outcome = getTaskPairOutcome(t);

      if (state.outcomeFilter !== "all") {
        if (state.outcomeFilter === "error" || state.outcomeFilter === "mismatch") {
          var l = state.leftCond ? t.runsByCondition[state.leftCond] : null;
          var r = state.rightCond ? t.runsByCondition[state.rightCond] : null;
          var pair = l || r ? [l, r] : t.allRuns;
          var field = state.outcomeFilter === "error" ? "hasError" : "rowMismatch";
          if (!pair.some(function (run) { return run && run[field]; })) return false;
        } else if (state.outcomeFilter === "annotated") {
          if (getNotesForTask(t).length === 0) return false;
        } else if (outcome !== state.outcomeFilter) {
          return false;
        }
      }

      if (state.familyFilter !== "all" && t.family !== state.familyFilter) {
        return false;
      }

      if (state.tagFilter !== "all" && t.tags.indexOf(state.tagFilter) === -1) {
        return false;
      }

      if (state.searchQuery.trim()) {
        var tNotes = getNotesForTask(t);
        if (!Data.matchesSearchQuery(t, state.searchQuery.trim(), tNotes)) {
          return false;
        }
      }

      return true;
    }).sort(function (a, b) { return a.task.localeCompare(b.task, "en", { numeric: true }); });
  }

  function hasActiveRailFilters() {
    return Boolean(
      state.searchQuery.trim() ||
      state.outcomeFilter !== "all" ||
      state.familyFilter !== "all" ||
      state.tagFilter !== "all" ||
      (state.includeTeacherOnly && state.model.evalTasks.length > 0)
    );
  }

  /* ------------------------------------------------------------------------
     Top-level Render Orchestration
     ------------------------------------------------------------------------ */
  function hideAllViews() {
    dom.viewCompare.hidden = true;
    dom.viewEvidence.hidden = true;
    dom.viewSkill.hidden = true;
    dom.viewNotes.hidden = true;
  }

  function setView(viewName) {
    state.view = viewName;
    state.confirmClearNotes = false;
    closeRailDrawer();
    renderAll();
    global.scrollTo(0, 0);
  }

  function setActivePair(leftCond, rightCond) {
    state.leftCond = leftCond;
    state.rightCond = rightCond;
    state.stageMode = rightCond ? "pair" : ("single:" + leftCond);
    renderAll();
  }

  function updateTabs() {
    for (var i = 0; i < dom.tabs.length; i++) {
      var t = dom.tabs[i];
      t.setAttribute("aria-selected", String(t.dataset.view === state.view));
      t.tabIndex = t.dataset.view === state.view ? 0 : -1;
    }
  }

  function renderAll() {
    if (!state.model) return;
    updateTabs();
    hideAllViews();

    if (state.view === "compare") {
      dom.viewCompare.hidden = false;
      renderTraceRail();
      renderCompareStage();
    } else if (state.view === "evidence") {
      dom.viewEvidence.hidden = false;
      renderEvidenceView();
    } else if (state.view === "skill") {
      dom.viewSkill.hidden = false;
      renderSkillAndTeacherView();
    } else if (state.view === "notes") {
      dom.viewNotes.hidden = false;
      renderNotesView();
    }

    if (state.skillDrawerOpen) {
      renderSkillDrawerBody();
    }
    syncUrlHash();
  }

  /* ------------------------------------------------------------------------
     View 1: Question browser
     ------------------------------------------------------------------------ */
  function plural(n, singular, pluralWord) {
    return n + " " + (n === 1 ? singular : (pluralWord || (singular + "s")));
  }

  function outcomeBadgeInfo(outcome) {
    if (outcome === "win") return { text: "Win", cls: "badge-win" };
    if (outcome === "regression") return { text: "Regression", cls: "badge-regression" };
    if (outcome === "both_pass") return { text: "Both Pass", cls: "badge-neutral" };
    if (outcome === "both_fail") return { text: "Both Fail", cls: "badge-neutral" };
    if (outcome === "teacher_only") return { text: "Teacher", cls: "badge-teacher" };
    return { text: "Partial", cls: "badge-neutral" };
  }

  function ensureValidTaskSelection() {
    var filtered = getFilteredTasks();
    if (!filtered.length) {
      state.selectedTaskId = null;
      return filtered;
    }
    var found = false;
    for (var i = 0; i < filtered.length; i++) {
      if (filtered[i].task === state.selectedTaskId) {
        found = true;
        break;
      }
    }
    if (!found) {
      state.selectedTaskId = filtered[0].task;
    }
    return filtered;
  }

  function renderTraceRail() {
    var filtered = ensureValidTaskSelection();
    var totalScope = (state.includeTeacherOnly || state.outcomeFilter === "teacher_only")
      ? state.model.tasks.length
      : state.model.evalTasks.length;

    dom.railCounter.textContent = filtered.length + " / " + totalScope;
    dom.btnResetFilters.hidden = !hasActiveRailFilters();
    dom.railSearchClear.hidden = !state.searchQuery;

    clear(dom.railList);

    if (!filtered.length) {
      dom.railList.appendChild(el("div", { className: "rail-empty" }, [
        el("p", { text: "No tasks match the current filters." }),
        el("button", {
          className: "btn btn-sm",
          text: "Reset filters",
          attrs: { type: "button" },
          on: { click: resetRailFilters }
        })
      ]));
      return;
    }

    var q = state.searchQuery.trim();
    for (var i = 0; i < filtered.length; i++) {
      (function (taskObj) {
        var outcome = getTaskPairOutcome(taskObj);
        var badge = outcomeBadgeInfo(outcome);
        var isSelected = taskObj.task === state.selectedTaskId;
        var tNotes = getNotesForTask(taskObj);

        var promptSnippet = summarizePrompt(taskObj.prompt);
        var metaChildren = [el("span", { className: "rail-family", text: taskObj.family })];
        if (tNotes.length > 0) {
          metaChildren.push(el("span", { text: plural(tNotes.length, "note") }));
        }

        var item = el("button", {
          className: "rail-item" + (outcome === "regression" ? " is-regression" : ""),
          attrs: {
            type: "button",
            role: "option",
            "aria-selected": String(isSelected)
          },
          dataset: { taskId: taskObj.task },
          on: {
            click: function () {
              selectTask(taskObj.task);
              closeRailDrawer();
            }
          }
        }, [
          el("div", { className: "rail-item-top" }, [
            el("span", { className: "rail-task-id" }, UI.renderHighlightedText(taskObj.task, q)),
            el("span", { className: "badge " + badge.cls, text: badge.text })
          ]),
          el("div", { className: "rail-prompt" }, UI.renderHighlightedText(promptSnippet, q)),
          el("div", { className: "rail-meta" }, metaChildren)
        ]);

        dom.railList.appendChild(item);
      })(filtered[i]);
    }
  }

  function summarizePrompt(prompt) {
    // Preserve the verbatim prompt under "Prompt and schema".
    var question = prompt.trim().split(/\n\s*\n/).pop()
      .replace(/\s*Return exactly the requested columns in order\. Row order is irrelevant\.$/, "");
    var settlement = question.match(/^For each (zone|rider|driver) with eligible rides in service days (\d+) through (\d+) inclusive, give total number of those rides, number of them with net at least quote, and sum of net minus quote across ALL those rides\.$/);
    if (settlement) {
      return "On service days " + settlement[2] + "–" + settlement[3] + ", how many completed rides did each " +
        settlement[1] + " have, how many met the quote, and what was the total fare difference?";
    }
    return question || prompt;
  }

  function resetRailFilters() {
    state.searchQuery = "";
    state.outcomeFilter = "all";
    state.familyFilter = "all";
    state.tagFilter = "all";
    state.includeTeacherOnly = state.model.evalTasks.length === 0;
    dom.toggleIncludeTeacher.checked = state.includeTeacherOnly;
    dom.railSearch.value = "";
    dom.filterOutcome.value = "all";
    dom.filterFamily.value = "all";
    dom.filterTag.value = "all";
    renderAll();
  }

  function selectTask(taskId) {
    if (state.selectedTaskId !== taskId) {
      state.selectedTaskId = taskId;
      state.openSections.clear();
      state.activeNoteEditor = null;
      state.highlightedEventKey = null;
    }
    syncUrlHash();
    renderTraceRail();
    renderCompareStage();
    global.scrollTo(0, 0);
  }

  function stepTask(delta) {
    var list = getFilteredTasks();
    if (!list.length) return;
    var idx = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].task === state.selectedTaskId) { idx = i; break; }
    }
    var nextIdx = Math.max(0, Math.min(list.length - 1, idx + delta));
    if (list[nextIdx].task !== state.selectedTaskId) {
      selectTask(list[nextIdx].task);
      var activeEl = dom.railList.querySelector('[aria-selected="true"]');
      if (dom.traceRail.open && activeEl && activeEl.scrollIntoView) {
        activeEl.scrollIntoView({ block: "nearest" });
      }
    }
  }

  /* ------------------------------------------------------------------------
     View 1C: Generous Paired Comparison Stage
     ------------------------------------------------------------------------ */
  function resolveStageRuns(taskObj) {
    if (taskObj.isTeacherOnly) {
      return { left: taskObj.runsByCondition.teacher || taskObj.allRuns[0], right: null, isSingle: true };
    }
    if (state.stageMode.indexOf("single:") === 0) {
      var cond = state.stageMode.slice(7);
      var singleRun = taskObj.runsByCondition[cond];
      if (singleRun) return { left: singleRun, right: null, isSingle: true };
    }
    var l = state.leftCond ? taskObj.runsByCondition[state.leftCond] : null;
    var r = state.rightCond ? taskObj.runsByCondition[state.rightCond] : null;
    if (l && r) return { left: l, right: r, isSingle: false };
    if (l) return { left: l, right: null, isSingle: true };
    if (r) return { left: r, right: null, isSingle: true };
    return { left: taskObj.allRuns[0] || null, right: null, isSingle: true };
  }

  function conditionName(condition) {
    switch (condition) {
      case "base": return "No skill";
      case "skill": return "Distilled skill";
      case "control": return "General SQL tips";
      case "reviewed": return "Edited skill";
      case "teacher": return "Sol demonstration";
      default: return Data.getConditionMeta(condition).label;
    }
  }

  function outcomeText(run) {
    if (run.passed) return "Passed";
    if (run.rowMismatch) return "Row mismatch";
    return run.hasError ? "SQL error" : "Failed check";
  }

  // Show one row only when it represents the same entity and reference data
  // in both runs. Multi-key outputs and different example sets use counts.
  function comparableRow(left, right) {
    if (!left || !right || left.hasError || right.hasError ||
        !left.actual || !right.actual || !left.expected || !left.columns ||
        left.exampleIndex !== right.exampleIndex ||
        JSON.stringify(left.columns) !== JSON.stringify(right.columns) ||
        JSON.stringify(left.expected) !== JSON.stringify(right.expected)) return null;

    var tables = [left.actual, right.actual, left.expected];
    var maps = tables.map(function (rows) {
      return new Map(rows.map(function (row) { return [row[0], row]; }));
    });
    if (tables.some(function (rows, i) {
      return maps[i].size !== rows.length || rows.some(function (r) { return r.length !== left.columns.length; });
    })) return null;

    var first = null;
    for (var entry of left.expected) {
      var pair = [maps[0].get(entry[0]), maps[1].get(entry[0])];
      if (!pair[0] || !pair[1]) continue;
      var example = { rows: pair, expected: entry, columns: left.columns };
      if (pair[0].some(function (value, i) { return value !== pair[1][i]; })) return example;
      if (!first) first = example;
    }
    return left.passed && right.passed ? first : null;
  }

  function resultSummary(run, sample, index) {
    var status = outcomeText(run);
    if (run.passed && run.checks.length) status = "Passed " + run.checks.length + "/" + run.checks.length + " sets";
    var result = el("section", { className: "answer" }, [
      el("div", { className: "answer-title" }, [
        el("h3", { text: conditionName(run.condition) }),
        el("span", { className: run.passed ? "correct" : "incorrect", text: status })
      ])
    ]);
    if (sample) {
      var columnNames = sample.columns;
      if (/net at least quote, and sum of net minus quote/.test(run.prompt) && columnNames.length === 4) {
        columnNames = [columnNames[0], "rides", "met quote", "net − quote (¢)"];
      }
      result.appendChild(el("dl", { className: "answer-row" }, sample.rows[index].map(function (value, i) {
        var wrong = value !== sample.expected[i];
        return el("div", {}, [
          el("dt", { text: columnNames[i] }),
          el("dd", {
            className: wrong ? "incorrect" : "",
            text: typeof value === "number" ? value.toLocaleString("en-US") : Data.serializeCell(value),
            attrs: wrong ? { title: "Expected " + Data.serializeCell(sample.expected[i]) } : {}
          })
        ]);
      })));
    } else {
      var text;
      if (run.hasError) text = run.error;
      else if (run.expected && run.actual) {
        var matched = Data.compareResultTables(run.expected, run.actual).exactMatches;
        text = matched + " of " + run.expected.length + " expected rows matched";
        if (run.actual.length > run.expected.length) text += " · " + (run.actual.length - run.expected.length) + " extra";
        if (run.exampleIndex !== null) text += " on set " + (run.exampleIndex + 1);
      } else text = run.error || run.checkText || "No saved result rows.";
      result.appendChild(el("p", { className: "answer-summary", text: text }));
    }
    return result;
  }

  function explainComparison(left, right, sample) {
    if (left.condition === "teacher") return "This Sol demonstration is excluded from the student results.";
    if (!right) return "You’re viewing one saved answer. Open the SQL and checks to see how it was graded.";
    if (left.exampleIndex !== right.exampleIndex) {
      return "The grader saved different datasets for these answers. Each result is compared with its own reference rows.";
    }
    if (sample && sample.columns[1] === "rides" && sample.rows[0][1] > sample.expected[1] &&
        left.condition === "base" && right.condition === "skill" && right.passed &&
        /JOIN dispatch d ON d\.zone = z\.zone/i.test(left.answerText) && !/partition by ride/i.test(left.answerText) &&
        /partition by ride order by revision desc, stamp desc/i.test(right.answerText) && /from d where rn = 1/i.test(right.answerText)) {
      return "The first query also counts old dispatch records. With the skill, the query keeps only the latest revision of each ride and gets the correct count of " +
        sample.expected[1] + " for " + Data.serializeCell(sample.expected[0]) + ".";
    }
    if (left.hasError || right.hasError) {
      return "SQLite could not run " + (left.hasError && right.hasError ? "either answer" : left.hasError ? "the first answer" : "the second answer") +
        ". Open the SQL and checks to inspect the submitted queries.";
    }
    if (left.passed && right.passed) return "Both queries returned the expected rows on every test dataset. Row order is ignored.";
    if (sample) {
      for (var i = 1; i < sample.columns.length; i++) {
        if (sample.rows[0][i] !== sample.rows[1][i]) {
          return "For " + Data.serializeCell(sample.expected[0]) + ", the expected " + sample.columns[i] + " value was " +
            Data.serializeCell(sample.expected[i]) + ". The grader checks every row on every dataset.";
        }
      }
    }
    return "A query passes only if every dataset matches the reference rows. The grader ignores row order and counts duplicates.";
  }

  // Build trace and SQL readers only on demand. Reopen after edits or filtering.
  function disclosure(key, title, render) {
    var details = el("details", { id: "detail-" + key, className: "inspect" }, [
      el("summary", { text: title })
    ]);
    function populate() {
      if (details.children.length === 1) details.appendChild(render());
    }
    if (state.openSections.has(key)) {
      details.open = true;
      populate();
    }
    details.addEventListener("toggle", function () {
      if (!details.isConnected) return;
      if (details.open) {
        state.openSections.add(key);
        populate();
      } else state.openSections.delete(key);
    });
    return details;
  }

  function comparisonOptions(task) {
    var select = el("select", { className: "select-compact", attrs: { "aria-label": "Choose comparison" } });
    var choices = [];
    function add(label, selected, action) {
      var value = choices.length;
      choices.push(action);
      select.appendChild(el("option", { attrs: { value: String(value), selected: selected }, text: label }));
    }
    if (!task.isTeacherOnly) {
      state.model.availablePairs.forEach(function (pair) {
        if (!task.runsByCondition[pair.left] || !task.runsByCondition[pair.right]) return;
        add(conditionName(pair.left) + " vs " + conditionName(pair.right),
          state.stageMode === "pair" && state.leftCond === pair.left && state.rightCond === pair.right,
          function () { setActivePair(pair.left, pair.right); });
      });
      task.allRuns.forEach(function (run) {
        add(conditionName(run.condition) + " only", state.stageMode === "single:" + run.condition, function () {
          state.stageMode = "single:" + run.condition;
          renderCompareStage();
        });
      });
    }
    select.addEventListener("change", function () { choices[select.selectedIndex](); });
    return el("div", { className: "comparison-options" }, [
      choices.length > 1 ? select : null,
      el("p", { text: task.task + " · " + task.family + " · " + state.model.model + " · " + state.model.sourceLabel }),
      state.model.context ? el("p", { text: state.model.context }) : null
    ]);
  }

  function renderCompareStage() {
    clear(dom.compareStage);
    var filtered = getFilteredTasks();
    var task = state.selectedTaskId && state.model.taskMap[state.selectedTaskId];
    var pos = filtered.indexOf(task);
    var browse = el("button", {
      id: "browse-questions", attrs: { type: "button", "aria-haspopup": "dialog" },
      text: hasActiveRailFilters() ? "Filtered questions" : "Browse questions",
      on: { click: openRailDrawer }
    });
    function stepButton(delta) {
      var previous = delta < 0;
      return el("button", {
        text: previous ? "←" : "→",
        attrs: { type: "button", "aria-label": previous ? "Previous question" : "Next question",
          disabled: pos < 0 || pos + delta < 0 || pos + delta >= filtered.length },
        on: { click: function () { stepTask(delta); } }
      });
    }
    dom.compareStage.appendChild(el("div", { className: "question-tools" }, [
      el("div", { className: "question-position" }, [
        stepButton(-1), el("span", { text: "Question " + (pos + 1) + " of " + filtered.length }), stepButton(1)
      ]),
      browse
    ]));
    if (!task) {
      dom.compareStage.appendChild(el("div", { className: "rail-empty" }, [
        el("p", { text: "No questions match these filters." }),
        el("button", { className: "btn", text: "Reset filters", on: { click: resetRailFilters } })
      ]));
      return;
    }
    var runs = resolveStageRuns(task);
    var sample = comparableRow(runs.left, runs.right);
    var question = summarizePrompt(task.prompt);
    dom.compareStage.appendChild(el("article", { attrs: { "aria-live": "polite" } }, [
      el("h2", { className: "question-title" + (question.length > 270 ? " long" : ""), text: question }),
      el("div", { className: "answers" }, [
        resultSummary(runs.left, sample, 0),
        runs.right ? resultSummary(runs.right, sample, 1) : null
      ]),
      el("p", { className: "explanation", text: explainComparison(runs.left, runs.right, sample) })
    ]));

    dom.compareStage.appendChild(disclosure("sql", "SQL and checks", function () {
      return renderSqlAndGraderCard(runs.left, runs.right, runs.isSingle);
    }));
    dom.compareStage.appendChild(disclosure("events", "Trace and notes", function () {
      return renderTimelineCard(runs.left, runs.right, runs.isSingle);
    }));
    dom.compareStage.appendChild(disclosure("prompt", "Prompt and schema", function () {
      return el("div", { className: "prompt-view" }, [
        el("button", { className: "btn btn-quiet btn-sm", text: "Copy prompt", on: { click: function () { copyText(task.prompt, "Prompt"); } } }),
        el("pre", { className: "prompt-text", text: task.prompt })
      ]);
    }));
    dom.compareStage.appendChild(disclosure("options", "Comparison and source", function () {
      return comparisonOptions(task);
    }));
  }

  function renderSqlAndGraderCard(leftRun, rightRun, isSingle) {
    var diffControls = !isSingle ? el("div", { className: "segmented", attrs: { role: "group", "aria-label": "SQL diff view" } }, [
      el("button", {
        className: "segmented-btn",
        text: "Side-by-side",
        attrs: { type: "button", "aria-pressed": String(state.sqlDiffMode === "side") },
        on: { click: function () { state.sqlDiffMode = "side"; renderCompareStage(); } }
      }),
      el("button", {
        className: "segmented-btn",
        text: "Unified diff",
        attrs: { type: "button", "aria-pressed": String(state.sqlDiffMode === "unified") },
        on: { click: function () { state.sqlDiffMode = "unified"; renderCompareStage(); } }
      }),
      el("button", {
        className: "segmented-btn",
        text: "Raw",
        attrs: { type: "button", "aria-pressed": String(state.sqlDiffMode === "raw") },
        on: { click: function () { state.sqlDiffMode = "raw"; renderCompareStage(); } }
      })
    ]) : null;

    // Precompute SQL diff line sets for side-by-side highlighting
    var leftChangedLines = null;
    var rightChangedLines = null;
    if (!isSingle && leftRun && rightRun && state.sqlDiffMode === "side") {
      var ops = Data.computeLineDiff(leftRun.answerText, rightRun.answerText);
      leftChangedLines = new Set();
      rightChangedLines = new Set();
      for (var i = 0; i < ops.length; i++) {
        if (ops[i].type === "del" && ops[i].leftLine) leftChangedLines.add(ops[i].leftLine);
        if (ops[i].type === "add" && ops[i].rightLine) rightChangedLines.add(ops[i].rightLine);
      }
    }

    var bodyChildren = [];

    // Unified diff block on top when unified mode selected
    if (!isSingle && state.sqlDiffMode === "unified" && leftRun && rightRun) {
      var lMeta = Data.getConditionMeta(leftRun.condition);
      var rMeta = Data.getConditionMeta(rightRun.condition);
      bodyChildren.push(el("div", { style: { marginBottom: "14px" } }, [
        el("div", { className: "section-sublabel", style: { marginBottom: "6px" } }, [
          el("span", { text: "Unified SQL Diff (" + lMeta.label + " → " + rMeta.label + ")" }),
          el("span", {
            className: "mono",
            text: leftRun.answerText.trim() === rightRun.answerText.trim() ? "Identical SQL" : "Lines changed"
          })
        ]),
        UI.renderUnifiedDiff(leftRun.answerText, rightRun.answerText, { highlightSql: true })
      ]));
    }

    // Run Panes (Side-by-side or Single)
    var panes = [];
    if (leftRun) {
      panes.push(renderRunGraderPane(leftRun, {
        changedLines: leftChangedLines,
        changeClass: "is-del",
        hideSql: !isSingle && state.sqlDiffMode === "unified",
        rawSql: state.sqlDiffMode === "raw"
      }));
    }
    if (!isSingle && rightRun) {
      panes.push(renderRunGraderPane(rightRun, {
        changedLines: rightChangedLines,
        changeClass: "is-add",
        hideSql: state.sqlDiffMode === "unified",
        rawSql: state.sqlDiffMode === "raw"
      }));
    }
    bodyChildren.push(el("div", { className: "paired-grid" + (isSingle ? " is-single" : "") }, panes));

    return el("section", { className: "card" }, [
      el("div", { className: "card-header" }, [

        diffControls
      ]),
      el("div", { className: "card-body" }, bodyChildren)
    ]);
  }

  function renderRunGraderPane(run, opts) {
    var meta = Data.getConditionMeta(run.condition);
    var paneCls = "run-pane " + (run.condition === "teacher" ? "is-teacher" : (run.passed ? "is-pass" : "is-fail"));

    var metrics = [];
    if (run.seconds !== null) metrics.push(Data.formatSeconds(run.seconds));
    if (run.tokens) {
      var tokParts = [];
      if (run.tokens.input !== null) tokParts.push("in " + Data.formatInt(run.tokens.input));
      if (run.tokens.output !== null) tokParts.push("out " + Data.formatInt(run.tokens.output));
      if (run.tokens.cached !== null) tokParts.push("cached " + Data.formatInt(run.tokens.cached));
      if (tokParts.length) metrics.push(tokParts.join(" · "));
    }
    metrics.push(run.events.length + " events");
    if (run.model) metrics.push(run.model);

    var paneChildren = [
      el("div", { className: "run-pane-head" }, [
        el("div", { className: "run-pane-title-row" }, [
          el("span", { className: "run-pane-label" }, [
            el("span", { className: "badge " + meta.badgeClass, text: meta.label }),
            el("span", { className: "run-pane-id", text: run.id })
          ]),
          el("span", {
            className: "badge " + (run.passed ? "badge-pass" : "badge-fail"),
            text: run.passed ? "PASS" : "FAIL"
          })
        ]),
        el("div", { className: "run-metrics-row" }, metrics.map(function (m) {
          return el("span", { text: m });
        }))
      ])
    ];

    // Blind Quail annotation (kept visually distinct from viewer local annotations)
    if (run.tag || run.analysis) {
      paneChildren.push(el("div", { className: "quail-review-box" }, [
        el("div", { className: "quail-review-head" }, [
          el("span", { text: "Blind Quail review" }),
          run.tag ? el("span", { className: "badge badge-quail", text: run.tag }) : null
        ]),
        run.analysis ? el("p", { className: "quail-review-text", text: run.analysis }) : null
      ]));
    }

    // Error banner
    if (run.error) {
      paneChildren.push(el("div", { className: "error-banner" }, [
        el("span", { className: "error-banner-label", text: run.rowMismatch ? "Row mismatch" : "SQL or execution error" }),
        run.error.replace(/^Row mismatch\.\s*/i, "")
      ]));
    }

    // SQL Answer
    if (!opts.hideSql) {
      paneChildren.push(el("div", { className: "sql-section" }, [
        el("div", { className: "section-sublabel" }, [
          el("span", { text: "Answer SQL" }),
          run.answerText ? el("button", {
            className: "btn btn-quiet btn-xs",
            text: "Copy SQL",
            attrs: { type: "button" },
            on: { click: function () { copyText(run.answerText, meta.label + " SQL"); } }
          }) : null
        ]),
        run.answerText
          ? UI.renderCodeLines(run.answerText, {
              highlightSql: !opts.rawSql,
              changedLineNumbers: opts.changedLines,
              changeClass: opts.changeClass
            })
          : el("div", { className: "code-block", text: "(no answer event recorded)" })
      ]));
    }

    // Actual Result Table & Check summary
    var resultsChildren = [];
    if (run.actual && !run.hasError) {
      var cmp = run.expected ? Data.compareResultTables(run.expected, run.actual) : null;
      var statusNote = plural(run.actual.length, "row");
      if (cmp) {
        statusNote += cmp.allMatch
          ? " · matches expected"
          : " · " + cmp.exactMatches + "/" + cmp.expectedCount + " expected rows matched";
      }
      resultsChildren.push(el("div", { className: "section-sublabel" }, [
        el("span", { text: "Actual Output" }),
        el("span", { className: "mono tabular", text: statusNote })
      ]));
      resultsChildren.push(UI.renderResultTable(run.actual, run.columns, cmp));
    }

    // Grader saves the first failure, or the first dataset when all pass.
    // Paired queries can therefore have different reference outputs.
    if (run.expected) {
      resultsChildren.push(el("div", { className: "section-sublabel", text: "Expected output" }));
      resultsChildren.push(UI.renderResultTable(run.expected, run.columns, null));
    }
    if (run.checks.length) {
      resultsChildren.unshift(el("p", { className: "sample-caption",
        text: run.checks.map(function (check) {
          return "Set " + (check.index + 1) + (check.passed ? " passed" : " failed");
        }).join(" · ") + (run.exampleIndex !== null ? ". Showing set " + (run.exampleIndex + 1) + "." : "")
      }));
    } else if (run.checkText) {
      resultsChildren.push(el("div", { className: "section-sublabel" }, [
        el("span", { text: "Grader Check" })
      ]));
      resultsChildren.push(el("div", { className: "code-block", text: run.checkText }));
    }

    if (resultsChildren.length) {
      paneChildren.push(el("div", { className: "results-section" }, resultsChildren));
    }

    return el("div", { className: paneCls }, paneChildren);
  }

  /* ------------------------------------------------------------------------
     View 1D: Event Timeline, Divergence Banner & Turn-Aligned Annotations
     ------------------------------------------------------------------------ */
  function eventMatchesFilter(ev, run) {
    if (!ev) return false;
    if (state.eventFilter === "all") return true;
    if (state.eventFilter === "answer_check") {
      return ev.kind === "answer" || ev.kind === "check";
    }
    if (state.eventFilter === "cmd_proc") {
      return ev.kind === "command" || ev.kind === "result" || ev.kind === "procedure";
    }
    if (state.eventFilter === "annotated") {
      return state.noteStore.getForEvent(run.id, ev.index).length > 0;
    }
    return true;
  }

  function jumpToEventRow(eventIndex, runId) {
    state.highlightedEventKey = runId ? (runId + "::" + eventIndex) : ("row::" + eventIndex);
    state.openSections.add("events");
    renderCompareStage();
    var rowEl = document.getElementById("event-row-" + eventIndex);
    if (rowEl) {
      rowEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function renderTimelineCard(leftRun, rightRun, isSingle) {
    var divergence = !isSingle ? Data.findFirstDivergence(leftRun, rightRun) : null;
    var bodyChildren = [];

    // First Divergence Callout (Autopsy-inspired)
    if (!isSingle && leftRun && rightRun) {
      if (divergence) {
        bodyChildren.push(el("div", { className: "divergence-banner is-divergent", style: { marginBottom: "12px" } }, [
          el("span", {}, [
            el("strong", { text: "First divergence at event #" + divergence.index }),
            " (" + divergence.kind + "). Zero-based event alignment across " +
            Data.getConditionMeta(leftRun.condition).label + " and " +
            Data.getConditionMeta(rightRun.condition).label + "."
          ]),
          el("button", {
            className: "btn btn-sm",
            text: "Jump to #" + divergence.index + " (d)",
            attrs: { type: "button" },
            on: {
              click: function () {
                if (state.eventFilter !== "all") {
                  state.eventFilter = "all";
                }
                jumpToEventRow(divergence.index, null);
              }
            }
          })
        ]));
      } else {
        bodyChildren.push(el("div", { className: "divergence-banner", style: { marginBottom: "12px" } }, [
          el("span", { text: "Event sequences are identical across all zero-based events." })
        ]));
      }
    }

    // Event Sparklines
    var sparkCards = [];
    if (leftRun) {
      sparkCards.push(UI.renderSparklineCard(leftRun, {
        divergenceIndex: divergence ? divergence.index : null,
        noteStore: state.noteStore,
        onSelectEvent: function (idx, rid) {
          state.eventFilter = "all";
          jumpToEventRow(idx, rid);
        }
      }));
    }
    if (!isSingle && rightRun) {
      sparkCards.push(UI.renderSparklineCard(rightRun, {
        divergenceIndex: divergence ? divergence.index : null,
        noteStore: state.noteStore,
        onSelectEvent: function (idx, rid) {
          state.eventFilter = "all";
          jumpToEventRow(idx, rid);
        }
      }));
    }
    bodyChildren.push(el("div", {
      className: "sparkline-grid" + (isSingle ? " is-single" : ""),
      style: { marginBottom: "14px" }
    }, sparkCards));

    // Paired Event Rows (zero-based)
    var maxEvents = Math.max(
      leftRun ? leftRun.events.length : 0,
      (!isSingle && rightRun) ? rightRun.events.length : 0
    );

    var rowsWrap = el("div", { className: "event-rows" });
    var renderedCount = 0;

    var cardCallbacks = {
      noteStore: state.noteStore,
      expandedKeys: state.expandedEventKeys,
      expandAll: state.expandAllEvents,
      activeEditor: state.activeNoteEditor,
      searchQuery: state.searchQuery.trim(),
      onToggleExpand: function (key) {
        if (state.expandedEventKeys.has(key)) state.expandedEventKeys.delete(key);
        else state.expandedEventKeys.add(key);
        renderCompareStage();
      },
      onOpenEditor: function (run, ev, existingNote) {
        state.activeNoteEditor = {
          runId: run.id,
          eventIndex: ev.index,
          editingNoteId: existingNote ? existingNote.id : null
        };
        renderCompareStage();
      },
      onCloseEditor: function () {
        state.activeNoteEditor = null;
        renderCompareStage();
      },
      onSaveNote: function (payload) {
        handleSaveNote(payload);
      },
      onDeleteNote: function (noteId) {
        handleDeleteNote(noteId);
      }
    };

    for (var idx = 0; idx < maxEvents; idx++) {
      var le = leftRun ? leftRun.events[idx] : null;
      var re = (!isSingle && rightRun) ? rightRun.events[idx] : null;

      var showRow = (le && eventMatchesFilter(le, leftRun)) || (re && eventMatchesFilter(re, rightRun));
      if (!showRow) continue;

      renderedCount++;
      var isDivRow = divergence && divergence.index === idx;
      var rowNodes = [];

      if (leftRun) {
        rowNodes.push(UI.renderEventCard(leftRun, le, Object.assign({}, cardCallbacks, {
          expectedIndex: idx,
          highlighted: state.highlightedEventKey === (leftRun.id + "::" + idx) || state.highlightedEventKey === ("row::" + idx)
        })));
      }
      if (!isSingle && rightRun) {
        rowNodes.push(UI.renderEventCard(rightRun, re, Object.assign({}, cardCallbacks, {
          expectedIndex: idx,
          highlighted: state.highlightedEventKey === (rightRun.id + "::" + idx) || state.highlightedEventKey === ("row::" + idx)
        })));
      }

      rowsWrap.appendChild(el("div", {
        id: "event-row-" + idx,
        className: "event-pair-row" + (isSingle ? " is-single" : "") + (isDivRow ? " is-first-divergence" : "")
      }, rowNodes));
    }

    if (renderedCount === 0) {
      rowsWrap.appendChild(el("div", { className: "rail-empty", text: "No events match this filter." }));
    }

    bodyChildren.push(rowsWrap);

    var filterDefs = [
      { key: "all", label: "All events" },
      { key: "answer_check", label: "Answers & checks" },
      { key: "cmd_proc", label: "Commands & procedures" },
      { key: "annotated", label: "Annotated only" }
    ];

    var filterSeg = el("div", { className: "segmented" }, filterDefs.map(function (fd) {
      return el("button", {
        className: "segmented-btn",
        text: fd.label,
        attrs: { type: "button", "aria-pressed": String(state.eventFilter === fd.key) },
        on: {
          click: function () {
            state.eventFilter = fd.key;
            renderCompareStage();
          }
        }
      });
    }));

    return el("section", { className: "card" }, [
      el("div", { className: "card-header" }, [

        el("div", { className: "timeline-toolbar" }, [
          filterSeg,
          el("button", {
            className: "btn btn-quiet btn-xs",
            text: state.expandAllEvents ? "Collapse long events" : "Expand all events",
            attrs: { type: "button", "aria-pressed": String(state.expandAllEvents) },
            on: {
              click: function () {
                state.expandAllEvents = !state.expandAllEvents;
                renderCompareStage();
              }
            }
          })
        ])
      ]),
      el("div", { className: "card-body" }, bodyChildren)
    ]);
  }

  function handleSaveNote(payload) {
    try {
      if (payload.existingId) {
        state.noteStore.update(payload.existingId, { label: payload.label, text: payload.text });
        showToast("Annotation updated.");
      } else {
        state.noteStore.add(payload);
        showToast("Annotation saved locally.");
      }
      state.activeNoteEditor = null;
      state.editingNoteListId = null;
      renderAll();
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function handleDeleteNote(noteId) {
    if (state.noteStore.remove(noteId)) {
      showToast("Annotation deleted.");
      renderAll();
    }
  }

  /* ------------------------------------------------------------------------
     View 2: Evidence, Family Matrix, Blind Quail Taxonomy & Runs Ledger
     ------------------------------------------------------------------------ */
  function renderEvidenceView() {
    var model = state.model;
    var conds = model.presentEvalConditions;
    var summaries = model.conditionSummaries;
    var activePair = state.rightCond ? Data.computePairStats(model, state.leftCond, state.rightCond) : null;
    var families = Data.computeFamilyBreakdown(model, state.leftCond, state.rightCond);
    var tagMatrix = Data.computeTagMatrix(model, state.leftCond, state.rightCond);

    clear(dom.viewEvidence);

    dom.viewEvidence.appendChild(el("div", { className: "view-intro" }, [
      el("div", {}, [
        el("h2", { className: "view-heading", text: "Results across questions" }),
        el("p", {
          className: "view-subtitle",
          text: "Each comparison uses the same questions in both groups. Sol demonstrations are excluded."
        })
      ])
    ]));

    // Row 1: Condition Summary + Pairwise Matched Comparisons
    var condTableBody = el("tbody");
    for (var i = 0; i < conds.length; i++) {
      var cs = summaries.byCondition[conds[i]];
      condTableBody.appendChild(el("tr", {}, [
        el("td", { text: conditionName(cs.condition) }),
        el("td", { className: "mono tabular", text: cs.commonPassed + " / " + cs.commonTotal }),
        el("td", { className: "mono tabular", text: Data.formatPct(cs.commonRate) }),
        el("td", { className: "mono tabular", text: cs.commonMismatches + " / " + cs.commonTotal }),
        el("td", { className: "mono tabular", text: cs.commonErrors + " / " + cs.commonTotal })
      ]));
    }

    var condCard = el("section", { className: "card" }, [
      el("div", { className: "card-header" }, [
        el("h3", { className: "card-title", text: "Pass rates" }),
        el("span", { className: "mono kpi-sub", text: plural(summaries.commonTaskCount, "question") + " shared by all conditions" })
      ]),
      el("div", { className: "table-scroll", style: { border: "0", borderRadius: "0" } }, [
        el("table", { className: "ledger-table" }, [
          el("thead", {}, [
            el("tr", {}, [
              el("th", { text: "Condition" }),
              el("th", { text: "Passed / Total" }),
              el("th", { text: "Rate" }),
              el("th", { text: "Row mismatches" }),
              el("th", { text: "SQL errors" })
            ])
          ]),
          condTableBody
        ])
      ])
    ]);

    // Pairwise table
    var pairBody = el("tbody");
    for (var p = 0; p < model.availablePairs.length; p++) {
      (function (ap) {
        var ps = Data.computePairStats(model, ap.left, ap.right);
        var isCurrent = ap.left === state.leftCond && ap.right === state.rightCond;
        var netCls = ps.netDelta > 0 ? "delta-pos" : ps.netDelta < 0 ? "delta-neg" : "delta-zero";
        pairBody.appendChild(el("tr", {}, [
          el("td", {}, [
            el("strong", { text: ap.label }),
            isCurrent ? el("span", { className: "badge badge-win", style: { marginLeft: "6px" }, text: "active" }) : null
          ]),
          el("td", { className: "mono tabular", text: String(ps.n) }),
          el("td", { className: "mono tabular nowrap", text: ps.leftPassed + "/" + ps.n + " → " + ps.rightPassed + "/" + ps.n }),
          el("td", { className: "mono tabular nowrap delta-pos", text: ps.wins > 0 ? "+" + ps.wins : "0" }),
          el("td", { className: "mono tabular nowrap " + (ps.regressions > 0 ? "delta-neg" : "delta-zero"), text: ps.regressions > 0 ? "-" + ps.regressions : "0" }),
          el("td", { className: "mono tabular nowrap " + netCls, text: (ps.netDelta > 0 ? "+" : "") + ps.netDelta + " (" + Data.formatDeltaPp(ps.deltaPp) + ")" }),
          el("td", {}, [
            el("button", {
              className: "btn btn-quiet btn-xs",
              text: "Compare →",
              attrs: { type: "button" },
              on: {
                click: function () {
                  setActivePair(ap.left, ap.right);
                  setView("compare");
                }
              }
            })
          ])
        ]));
      })(model.availablePairs[p]);
    }

    var pairCard = el("section", { className: "card" }, [
      el("div", { className: "card-header" }, [
        el("h3", { className: "card-title", text: "Which answers changed?" })
      ]),
      model.availablePairs.length
        ? el("div", { className: "table-scroll", style: { border: "0", borderRadius: "0" } }, [
            el("table", { className: "ledger-table" }, [
              el("thead", {}, [
                el("tr", {}, [
                  el("th", { text: "Pair" }),
                  el("th", { text: "Questions" }),
                  el("th", { text: "Passes" }),
                  el("th", { text: "Wins" }),
                  el("th", { text: "Regressions" }),
                  el("th", { text: "Net Δ" }),
                  el("th", { text: "" })
                ])
              ]),
              pairBody
            ])
          ])
        : el("div", { className: "card-body", text: "Need at least two non-teacher conditions on shared tasks for pairwise deltas." })
    ]);

    dom.viewEvidence.appendChild(condCard);
    dom.viewEvidence.appendChild(pairCard);

    // Latency & Tokens card for active pair (only honest recorded denominators)
    if (activePair && activePair.n > 0 && (activePair.seconds.n > 0 || activePair.tokensIn.n > 0 || activePair.tokensOut.n > 0)) {
      var perfItems = [];
      if (activePair.seconds.n > 0) {
        perfItems.push(el("div", { className: "kpi-card" }, [
          el("span", { className: "kpi-label", text: "Median Latency (n=" + activePair.seconds.n + "/" + activePair.n + ")" }),
          el("div", { className: "kpi-value-row" }, [
            el("span", { className: "kpi-big", text: Data.formatSeconds(activePair.seconds.leftMedian) + " → " + Data.formatSeconds(activePair.seconds.rightMedian) })
          ]),
          el("span", {
            className: "kpi-sub",
            text: "Mean: " + Data.formatSeconds(activePair.seconds.leftMean) + " (" + activePair.leftMeta.label + ") vs " + Data.formatSeconds(activePair.seconds.rightMean) + " (" + activePair.rightMeta.label + ")"
          })
        ]));
      }
      if (activePair.tokensIn.n > 0) {
        perfItems.push(el("div", { className: "kpi-card" }, [
          el("span", { className: "kpi-label", text: "Mean Input Tokens (n=" + activePair.tokensIn.n + "/" + activePair.n + ")" }),
          el("div", { className: "kpi-value-row" }, [
            el("span", { className: "kpi-big", text: Data.formatInt(activePair.tokensIn.leftMean) + " → " + Data.formatInt(activePair.tokensIn.rightMean) })
          ]),
          el("span", { className: "kpi-sub", text: activePair.leftMeta.label + " vs " + activePair.rightMeta.label + " prompt overhead" })
        ]));
      }
      if (activePair.tokensOut.n > 0) {
        perfItems.push(el("div", { className: "kpi-card" }, [
          el("span", { className: "kpi-label", text: "Mean Output Tokens (n=" + activePair.tokensOut.n + "/" + activePair.n + ")" }),
          el("div", { className: "kpi-value-row" }, [
            el("span", { className: "kpi-big", text: Data.formatInt(activePair.tokensOut.leftMean) + " → " + Data.formatInt(activePair.tokensOut.rightMean) })
          ]),
          el("span", { className: "kpi-sub", text: activePair.leftMeta.label + " vs " + activePair.rightMeta.label + " generation length" })
        ]));
      }
      dom.viewEvidence.appendChild(disclosure("performance", "Time and tokens", function () {
        return el("div", { className: "kpi-strip" }, perfItems);
      }));
    }

    // Family Breakdown Table
    var famHeadCells = [el("th", { text: "Family" })];
    for (var fc = 0; fc < conds.length; fc++) {
      famHeadCells.push(el("th", { text: Data.getConditionMeta(conds[fc]).label }));
    }
    if (activePair) {
      famHeadCells.push(
        el("th", { text: "Wins (" + activePair.leftMeta.short + "→" + activePair.rightMeta.short + ")" }),
        el("th", { text: "Regressions" }),
        el("th", { text: "Net Δ" })
      );
    }
    famHeadCells.push(el("th", { text: "" }));

    var famBody = el("tbody");
    for (var fi = 0; fi < families.length; fi++) {
      (function (f) {
        var cells = [el("td", {}, [el("strong", { className: "mono", text: f.family })])];
        for (var c2 = 0; c2 < conds.length; c2++) {
          var bc = f.byCondition[conds[c2]];
          cells.push(el("td", {
            className: "mono tabular",
            text: bc.total > 0 ? (bc.passed + "/" + bc.total) : "—"
          }));
        }
        if (activePair) {
          var nCls = f.netDelta > 0 ? "delta-pos" : f.netDelta < 0 ? "delta-neg" : "delta-zero";
          cells.push(
            el("td", { className: "mono tabular nowrap delta-pos", text: f.wins > 0 ? "+" + f.wins : "0" }),
            el("td", { className: "mono tabular nowrap " + (f.regressions > 0 ? "delta-neg" : "delta-zero"), text: f.regressions > 0 ? "-" + f.regressions : "0" }),
            el("td", { className: "mono tabular nowrap " + nCls, text: (f.netDelta > 0 ? "+" : "") + f.netDelta + " / " + f.matched })
          );
        }
        cells.push(el("td", {}, [
          el("button", {
            className: "btn btn-quiet btn-xs",
            text: "Inspect →",
            attrs: { type: "button" },
            on: {
              click: function () {
                state.familyFilter = f.family;
                state.outcomeFilter = "all";
                dom.filterFamily.value = f.family;
                dom.filterOutcome.value = "all";
                setView("compare");
              }
            }
          })
        ]));
        famBody.appendChild(el("tr", {}, cells));
      })(families[fi]);
    }

    dom.viewEvidence.appendChild(el("section", { className: "card" }, [
      el("div", { className: "card-header" }, [
        el("h3", { className: "card-title", text: "Breakdown by Task Family" })
      ]),
      families.length
        ? el("div", { className: "table-scroll", style: { border: "0", borderRadius: "0" } }, [
            el("table", { className: "ledger-table" }, [
              el("thead", {}, [el("tr", {}, famHeadCells)]),
              famBody
            ])
          ])
        : el("div", { className: "card-body", text: "No non-teacher tasks present." })
    ]));

    // Blind Quail Failure Tag Taxonomy (Autopsy Axial Codes style)
    var tagHead = [el("th", { text: "Blind Quail Tag" })];
    for (var tc = 0; tc < conds.length; tc++) {
      var ck = conds[tc];
      tagHead.push(el("th", { text: Data.getConditionMeta(ck).label + " (/" + (tagMatrix.condTotals[ck] || 0) + ")" }));
    }
    if (activePair) {
      tagHead.push(el("th", { text: "Shift (" + activePair.leftMeta.short + "→" + activePair.rightMeta.short + ")" }));
    }
    if (tagMatrix.teacherTotal > 0) {
      tagHead.push(el("th", { text: "Teacher (/" + tagMatrix.teacherTotal + ")" }));
    }
    tagHead.push(el("th", { text: "Sample Blind Comment" }), el("th", { text: "" }));

    var tagBody = el("tbody");
    for (var ti = 0; ti < tagMatrix.rows.length; ti++) {
      (function (row) {
        var cells = [el("td", {}, [el("span", { className: "badge badge-quail", text: row.tag })])];
        for (var c3 = 0; c3 < conds.length; c3++) {
          var cnt = row.counts[conds[c3]] || 0;
          cells.push(el("td", { className: "mono tabular", text: String(cnt) }));
        }
        if (activePair) {
          // Fewer failure tags is good (teal), more is bad (coral)
          var sCls = row.pairShift < 0 ? "delta-pos" : row.pairShift > 0 ? "delta-neg" : "delta-zero";
          cells.push(el("td", {
            className: "mono tabular " + sCls,
            text: (row.pairShift > 0 ? "+" : "") + row.pairShift
          }));
        }
        if (tagMatrix.teacherTotal > 0) {
          cells.push(el("td", { className: "mono tabular", text: String(row.teacherCount) }));
        }
        cells.push(
          el("td", { className: "kpi-sub", text: row.sampleAnalysis || "—" }),
          el("td", {}, [
            el("button", {
              className: "btn btn-quiet btn-xs",
              text: "Filter →",
              attrs: { type: "button" },
              on: {
                click: function () {
                  state.tagFilter = row.tag;
                  state.outcomeFilter = "all";
                  dom.filterTag.value = row.tag;
                  dom.filterOutcome.value = "all";
                  setView("compare");
                }
              }
            })
          ])
        );
        tagBody.appendChild(el("tr", {}, cells));
      })(tagMatrix.rows[ti]);
    }

    dom.viewEvidence.appendChild(el("section", { className: "card" }, [
      el("div", { className: "card-header" }, [
        el("h3", { className: "card-title", text: "Blind Quail review" }),
        el("span", { className: "kpi-sub", text: "These observations are independent of the grades." })
      ]),
      tagMatrix.rows.length
        ? el("div", { className: "table-scroll", style: { border: "0", borderRadius: "0" } }, [
            el("table", { className: "ledger-table" }, [
              el("thead", {}, [el("tr", {}, tagHead)]),
              tagBody
            ])
          ])
        : el("div", { className: "card-body", text: "No blind Quail tags recorded in this dataset." })
    ]));

    // Full Runs Ledger (all runs including teachers)
    dom.viewEvidence.appendChild(disclosure("ledger", "All saved runs", renderRunsLedgerCard));
  }

  // These panels replace their contents while filtering. Keep typing in
  // the same field, including when a match disappears or the caret moves.
  function refreshSearch(input, panel, render) {
    var start = input.selectionStart;
    var end = input.selectionEnd;
    render();
    var replacement = panel.querySelector('input[type="search"][aria-label="' + input.getAttribute("aria-label") + '"]');
    if (replacement) {
      replacement.focus({ preventScroll: true });
      replacement.setSelectionRange(start, end);
    }
  }

  function renderRunsLedgerCard() {
    var model = state.model;
    var allConds = model.presentEvalConditions.slice();
    if (model.teacherRuns.length > 0) allConds.push("teacher");

    var filteredRuns = model.runs.filter(function (r) {
      if (state.ledgerCondition !== "all" && r.condition !== state.ledgerCondition) return false;
      if (state.ledgerStatus === "pass" && !r.passed) return false;
      if (state.ledgerStatus === "fail" && r.passed) return false;
      if (state.ledgerStatus === "error" && !r.hasError) return false;
      if (state.ledgerStatus === "mismatch" && !r.rowMismatch) return false;
      if (state.ledgerQuery.trim()) {
        var q = state.ledgerQuery.trim().toLowerCase();
        var hay = (r.id + " " + r.task + " " + r.family + " " + r.condition + " " + r.tag + " " + r.error + " " + r.analysis).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    var condSelect = el("select", {
      className: "select-compact",
      attrs: { "aria-label": "Filter runs by condition" },
      style: { width: "auto" },
      on: { change: function (e) { state.ledgerCondition = e.target.value; renderEvidenceView(); } }
    }, [
      el("option", { text: "All conditions (" + model.runs.length + ")", attrs: { value: "all" } })
    ].concat(allConds.map(function (c) {
      return el("option", { text: Data.getConditionMeta(c).fullLabel, attrs: { value: c } });
    })));
    condSelect.value = state.ledgerCondition;

    var statusSelect = el("select", {
      className: "select-compact",
      attrs: { "aria-label": "Filter runs by outcome" },
      style: { width: "auto" },
      on: { change: function (e) { state.ledgerStatus = e.target.value; renderEvidenceView(); } }
    }, [
      el("option", { text: "All statuses", attrs: { value: "all" } }),
      el("option", { text: "Passed", attrs: { value: "pass" } }),
      el("option", { text: "Failed", attrs: { value: "fail" } }),
      el("option", { text: "Row mismatch", attrs: { value: "mismatch" } }),
      el("option", { text: "SQL or execution error", attrs: { value: "error" } })
    ]);
    statusSelect.value = state.ledgerStatus;

    var searchInput = el("input", {
      className: "input-search",
      attrs: { type: "search", placeholder: "Filter runs…", "aria-label": "Search runs ledger" },
      style: { width: "210px" },
      on: {
        input: function (e) {
          state.ledgerQuery = e.target.value;
          refreshSearch(e.target, dom.viewEvidence, renderEvidenceView);
        }
      }
    });
    searchInput.value = state.ledgerQuery;

    var tbody = el("tbody");
    for (var i = 0; i < filteredRuns.length; i++) {
      (function (r) {
        var meta = Data.getConditionMeta(r.condition);
        var noteCount = state.noteStore.getForRun(r.id).length;
        tbody.appendChild(el("tr", {}, [
          el("td", { className: "mono", text: r.id }),
          el("td", { className: "mono", text: r.task }),
          el("td", { className: "mono", text: r.family }),
          el("td", {}, [el("span", { className: "badge " + meta.badgeClass, text: meta.label })]),
          el("td", {}, [
            el("span", { className: r.passed ? "delta-pos" : "delta-neg", text: outcomeText(r) })
          ]),
          el("td", { className: "mono tabular", text: String(r.events.length) }),
          el("td", { className: "mono tabular", text: Data.formatSeconds(r.seconds) }),
          el("td", {}, r.tag ? [el("span", { className: "badge badge-quail", text: r.tag })] : [el("span", { text: "—" })]),
          el("td", { className: "mono tabular", text: noteCount ? "✎ " + noteCount : "—" }),
          el("td", {}, [
            el("button", {
              className: "btn btn-quiet btn-xs",
              text: "Open →",
              attrs: { type: "button" },
              on: {
                click: function () {
                  if (r.condition === "teacher") {
                    state.selectedTeacherId = r.id;
                    setView("skill");
                  } else {
                    if (hasActiveRailFilters()) resetRailFilters();
                    state.selectedTaskId = r.task;
                    if (r.condition !== state.leftCond && r.condition !== state.rightCond) {
                      state.stageMode = "single:" + r.condition;
                    } else {
                      state.stageMode = "pair";
                    }
                    setView("compare");
                  }
                }
              }
            })
          ])
        ]));
      })(filteredRuns[i]);
    }

    return el("section", { className: "card" }, [
      el("div", { className: "card-header" }, [
        el("h3", { className: "card-title", text: filteredRuns.length + " of " + plural(model.runs.length, "run") }),
        el("div", { className: "stage-header-controls" }, [searchInput, condSelect, statusSelect])
      ]),
      el("div", { className: "table-scroll", style: { border: "0", borderRadius: "0" } }, [
        el("table", { className: "ledger-table" }, [
          el("thead", {}, [
            el("tr", {}, [
              el("th", { text: "Run ID" }),
              el("th", { text: "Task" }),
              el("th", { text: "Family" }),
              el("th", { text: "Condition" }),
              el("th", { text: "Outcome" }),
              el("th", { text: "Events" }),
              el("th", { text: "Time" }),
              el("th", { text: "Quail Tag" }),
              el("th", { text: "Notes" }),
              el("th", { text: "" })
            ])
          ]),
          tbody
        ])
      ])
    ]);
  }

  /* ------------------------------------------------------------------------
     View 3: Skill Artifacts (Raw / Reviewed / Diff / Control) & Teacher Traces
     ------------------------------------------------------------------------ */
  function getAvailableArtifacts(model) {
    var items = [];
    if (model.skill) items.push({ key: "skill", label: "Raw Skill", text: model.skill });
    if (model.reviewedSkill) items.push({ key: "reviewedSkill", label: "Reviewed Skill", text: model.reviewedSkill });
    if (model.skill && model.reviewedSkill) items.push({ key: "diff", label: "Diff: Raw → Reviewed", text: "" });
    if (model.control) items.push({ key: "control", label: "Control Tips", text: model.control });
    return items;
  }

  function renderSkillArtifactCard(isDrawer) {
    var model = state.model;
    var artifacts = getAvailableArtifacts(model);

    if (!artifacts.length) {
      return el("section", { className: "card" }, [
        el("div", { className: "card-header" }, [
          el("h3", { className: "card-title", text: "Distilled Skill & Prompt Artifacts" })
        ]),
        el("div", { className: "card-body", text: "No top-level skill, reviewedSkill, or control document is included in this dataset." })
      ]);
    }

    var activeArt = null;
    for (var i = 0; i < artifacts.length; i++) {
      if (artifacts[i].key === state.skillArtifactTab) { activeArt = artifacts[i]; break; }
    }
    if (!activeArt) {
      activeArt = artifacts[0];
      state.skillArtifactTab = activeArt.key;
    }

    var tabSeg = el("div", { className: "segmented", attrs: { role: "group", "aria-label": "Skill artifact selector" } }, artifacts.map(function (a) {
      return el("button", {
        className: "segmented-btn",
        text: a.label,
        attrs: { type: "button", "aria-pressed": String(a.key === activeArt.key) },
        on: {
          click: function () {
            state.skillArtifactTab = a.key;
            if (isDrawer) renderSkillDrawerBody();
            else renderSkillAndTeacherView();
          }
        }
      });
    }));

    var bodyEl;
    var statsText = "";
    if (activeArt.key === "diff") {
      statsText = "Raw skill → Editor-reviewed skill";
      bodyEl = UI.renderUnifiedDiff(model.skill, model.reviewedSkill, { highlightSql: false });
    } else {
      var linesCount = activeArt.text.split("\n").length;
      var wordsCount = activeArt.text.trim() ? activeArt.text.trim().split(/\s+/).length : 0;
      statsText = linesCount + " lines · " + wordsCount + " words";
      bodyEl = state.skillRawMode
        ? el("pre", { className: "code-block" }, UI.renderHighlightedText(activeArt.text, state.skillSearch))
        : UI.renderSafeMarkdown(activeArt.text, state.skillSearch);
    }

    var searchBox = activeArt.key !== "diff" ? el("input", {
      className: "input-search",
      attrs: { type: "search", placeholder: "Find in document…", "aria-label": "Search inside skill document" },
      style: { width: isDrawer ? "100%" : "180px" },
      on: {
        input: function (e) {
          state.skillSearch = e.target.value;
          if (isDrawer) refreshSearch(e.target, dom.skillDrawerBody, renderSkillDrawerBody);
          else refreshSearch(e.target, dom.viewSkill, renderSkillAndTeacherView);
        }
      }
    }) : null;
    if (searchBox) searchBox.value = state.skillSearch;

    return el("section", { className: "card" }, [
      el("div", { className: "card-header" }, [
        tabSeg,
        el("div", { className: "stage-header-controls" }, [
          searchBox,
          activeArt.key !== "diff" ? el("button", {
            className: "btn btn-quiet btn-xs",
            text: state.skillRawMode ? "Rendered" : "Raw MD",
            attrs: { type: "button" },
            on: {
              click: function () {
                state.skillRawMode = !state.skillRawMode;
                if (isDrawer) renderSkillDrawerBody();
                else renderSkillAndTeacherView();
              }
            }
          }) : null,
          activeArt.key !== "diff" ? el("button", {
            className: "btn btn-quiet btn-xs",
            text: "Copy",
            attrs: { type: "button" },
            on: { click: function () { copyText(activeArt.text, activeArt.label); } }
          }) : null
        ])
      ]),
      el("div", { className: "card-body" }, [
        el("div", { className: "section-sublabel", style: { marginBottom: "10px" } }, [
          el("span", { text: activeArt.label }),
          el("span", { className: "mono tabular", text: statsText })
        ]),
        bodyEl
      ])
    ]);
  }

  function renderSkillAndTeacherView() {
    var model = state.model;
    clear(dom.viewSkill);

    var tSum = model.conditionSummaries.teacher;
    dom.viewSkill.appendChild(el("div", { className: "view-intro" }, [
      el("div", {}, [
        el("h2", { className: "view-heading", text: "Instructions and teacher examples" }),
        el("p", {
          className: "view-subtitle",
          text: tSum.total > 0
            ? (tSum.passed + " of " + tSum.total + " Sol demonstrations passed. We exclude these examples from the student scores.")
            : "Read the distilled skill, edited skill and general SQL tips."
        })
      ])
    ]));

    var teacherPanel = renderTeacherInspectorCard();

    dom.viewSkill.appendChild(el("div", { className: "skill-teacher-grid" }, [
      renderSkillArtifactCard(false),
      teacherPanel
    ]));
  }

  function renderTeacherInspectorCard() {
    var model = state.model;
    var teachers = model.teacherRuns;

    if (!teachers.length) {
      return el("section", { className: "card" }, [
        el("div", { className: "card-header" }, [
          el("h3", { className: "card-title", text: "Teacher Traces (Sol)" })
        ]),
        el("div", { className: "card-body", text: "No teacher runs found in runs.json or ../study/teachers.json." })
      ]);
    }

    var q = state.teacherSearch.trim().toLowerCase();
    var filteredTeachers = teachers.filter(function (r) {
      if (!q) return true;
      var hay = (r.id + " " + r.task + " " + r.family + " " + r.prompt + " " + r.answerText + " " +
        r.events.map(function (e) { return e.text; }).join(" ")).toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    var activeTeacher = null;
    for (var i = 0; i < filteredTeachers.length; i++) {
      if (filteredTeachers[i].id === state.selectedTeacherId) { activeTeacher = filteredTeachers[i]; break; }
    }
    if (!activeTeacher && filteredTeachers.length) {
      activeTeacher = filteredTeachers[0];
      state.selectedTeacherId = activeTeacher.id;
    }

    var searchInput = el("input", {
      className: "input-search",
      attrs: { type: "search", placeholder: "Search teacher traces…", "aria-label": "Search teacher traces" },
      style: { width: "200px" },
      on: {
        input: function (e) {
          state.teacherSearch = e.target.value;
          refreshSearch(e.target, dom.viewSkill, renderSkillAndTeacherView);
          syncUrlHash();
        }
      }
    });
    searchInput.value = state.teacherSearch;

    var bodyChildren = [];
    if (activeTeacher) {
      bodyChildren.push(el("select", {
        className: "select-compact teacher-select",
        attrs: { "aria-label": "Teacher demonstration" },
        on: {
          change: function (event) {
            state.selectedTeacherId = event.target.value;
            state.activeNoteEditor = null;
            syncUrlHash();
            renderSkillAndTeacherView();
          }
        }
      }, filteredTeachers.map(function (tr) {
        var count = state.noteStore.getForRun(tr.id).length;
        return el("option", {
          text: tr.id + " · " + tr.family + " · " + outcomeText(tr) + (count ? " · " + plural(count, "note") : ""),
          attrs: { value: tr.id, selected: tr.id === activeTeacher.id }
        });
      })));
    }

    if (!activeTeacher) {
      bodyChildren.push(el("div", { className: "rail-empty", text: "No teacher traces match that search." }));
    } else {
      bodyChildren.push(renderRunGraderPane(activeTeacher, {
        changedLines: null,
        hideSql: false,
        rawSql: false
      }));

      bodyChildren.push(el("div", { style: { marginTop: "14px", marginBottom: "10px" } }, [
        UI.renderSparklineCard(activeTeacher, {
          divergenceIndex: null,
          noteStore: state.noteStore,
          onSelectEvent: function (idx) {
            var target = document.getElementById("teacher-ev-" + idx);
            if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        })
      ]));

      var evWrap = el("div", { className: "event-rows" });
      for (var ei = 0; ei < activeTeacher.events.length; ei++) {
        var ev = activeTeacher.events[ei];
        var card = UI.renderEventCard(activeTeacher, ev, {
          expectedIndex: ei,
          noteStore: state.noteStore,
          expandedKeys: state.expandedEventKeys,
          expandAll: state.teacherExpandAll,
          activeEditor: state.activeNoteEditor,
          searchQuery: state.teacherSearch.trim(),
          onToggleExpand: function (key) {
            if (state.expandedEventKeys.has(key)) state.expandedEventKeys.delete(key);
            else state.expandedEventKeys.add(key);
            renderSkillAndTeacherView();
          },
          onOpenEditor: function (run, evObj, existing) {
            state.activeNoteEditor = {
              runId: run.id,
              eventIndex: evObj.index,
              editingNoteId: existing ? existing.id : null
            };
            renderSkillAndTeacherView();
          },
          onCloseEditor: function () {
            state.activeNoteEditor = null;
            renderSkillAndTeacherView();
          },
          onSaveNote: handleSaveNote,
          onDeleteNote: handleDeleteNote
        });
        card.id = "teacher-ev-" + ei;
        evWrap.appendChild(card);
      }
      bodyChildren.push(evWrap);
    }

    return el("section", { className: "card" }, [
      el("div", { className: "card-header" }, [
        el("h3", {
          className: "card-title",
          text: "Sol demonstrations (" + filteredTeachers.length + "/" + teachers.length + ")"
        }),
        el("div", { className: "stage-header-controls" }, [
          searchInput,
          el("button", {
            className: "btn btn-quiet btn-xs",
            text: state.teacherExpandAll ? "Collapse long" : "Expand all",
            attrs: { type: "button", "aria-pressed": String(state.teacherExpandAll) },
            on: {
              click: function () {
                state.teacherExpandAll = !state.teacherExpandAll;
                renderSkillAndTeacherView();
              }
            }
          })
        ])
      ]),
      el("div", { className: "card-body" }, bodyChildren)
    ]);
  }

  /* ------------------------------------------------------------------------
     View 4: Local Viewer Annotations Manager (Export / Import / Jump)
     ------------------------------------------------------------------------ */
  function renderNotesView() {
    var model = state.model;
    var store = state.noteStore;
    var allNotes = store.getAll();

    clear(dom.viewNotes);

    var importInput = el("input", {
      className: "sr-only",
      id: "notes-import-input",
      attrs: { type: "file", accept: ".json,application/json" },
      on: {
        change: function (e) {
          var file = e.target.files && e.target.files[0];
          if (!file) return;
          var reader = new FileReader();
          reader.onload = function () {
            try {
              var parsed = JSON.parse(String(reader.result || ""));
              var res = store.importPayload(parsed, state.importMode);
              showToast("Imported notes (" + state.importMode + "): +" + res.added + " added, " + res.updated + " updated" + (res.skipped ? ", " + res.skipped + " skipped" : "") + ".");
              renderAll();
            } catch (err) {
              showToast("Import failed: " + err.message, true);
            }
          };
          reader.readAsText(file);
          e.target.value = "";
        }
      }
    });

    var distinctRuns = new Set(allNotes.map(function (n) { return n.runId; }));
    var distinctLabels = [];
    var labelSet = Object.create(null);
    for (var li = 0; li < allNotes.length; li++) {
      if (allNotes[li].label && !labelSet[allNotes[li].label]) {
        labelSet[allNotes[li].label] = true;
        distinctLabels.push(allNotes[li].label);
      }
    }
    distinctLabels.sort();

    dom.viewNotes.appendChild(el("div", { className: "view-intro" }, [
      el("div", {}, [
        el("h2", { className: "view-heading", text: "Your notes (" + allNotes.length + ")" }),
        el("p", {
          className: "view-subtitle",
          text: (store.isPersistent() ? "Saved in this browser" : "Saved for this session only") +
            " · " + plural(distinctRuns.size, "annotated run")
        })
      ]),
      el("div", { className: "stage-header-controls" }, [
        el("button", {
          className: "btn btn-primary btn-sm",
          text: "Export Notes (.json)",
          attrs: { type: "button", disabled: allNotes.length === 0 },
          on: { click: exportNotesJson }
        }),
        el("div", { className: "segmented", attrs: { role: "group", "aria-label": "Import strategy" } }, [
          el("button", {
            className: "segmented-btn",
            text: "Merge",
            attrs: { type: "button", "aria-pressed": String(state.importMode === "merge") },
            on: { click: function () { state.importMode = "merge"; renderNotesView(); } }
          }),
          el("button", {
            className: "segmented-btn",
            text: "Replace",
            attrs: { type: "button", "aria-pressed": String(state.importMode === "replace") },
            on: { click: function () { state.importMode = "replace"; renderNotesView(); } }
          })
        ]),
        el("label", {
          className: "btn btn-sm file-trigger",
          text: "Import JSON…",
          attrs: { for: "notes-import-input" }
        }),
        importInput,
        allNotes.length > 0 ? el("button", {
          className: "btn btn-danger btn-sm",
          text: state.confirmClearNotes ? "Confirm clear all?" : "Clear all",
          attrs: { type: "button" },
          on: {
            click: function () {
              if (!state.confirmClearNotes) {
                state.confirmClearNotes = true;
                renderNotesView();
              } else {
                store.clearAll();
                state.confirmClearNotes = false;
                showToast("All local annotations cleared.");
                renderAll();
              }
            }
          }
        }) : null
      ])
    ]));

    // Filter toolbar
    var searchInput = el("input", {
      className: "input-search",
      attrs: { type: "search", placeholder: "Search notes by text, run, task, or label…", "aria-label": "Search annotations" },
      style: { width: "280px" },
      on: { input: function (e) { state.notesSearch = e.target.value; refreshSearch(e.target, dom.viewNotes, renderNotesView); } }
    });
    searchInput.value = state.notesSearch;

    var labelSelect = el("select", {
      className: "select-compact",
      attrs: { "aria-label": "Filter annotations by label" },
      style: { width: "auto" },
      on: { change: function (e) { state.notesLabelFilter = e.target.value; renderNotesView(); } }
    }, [
      el("option", { text: "All labels", attrs: { value: "all" } })
    ].concat(distinctLabels.map(function (lb) {
      return el("option", { text: lb, attrs: { value: lb } });
    })));
    labelSelect.value = state.notesLabelFilter;

    var filtered = allNotes.filter(function (n) {
      if (state.notesLabelFilter !== "all" && n.label !== state.notesLabelFilter) return false;
      if (state.notesSearch.trim()) {
        var q = state.notesSearch.trim().toLowerCase();
        var hay = (n.text + " " + n.label + " " + n.runId + " " + n.task + " " + n.condition).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    dom.viewNotes.appendChild(el("div", { className: "notes-toolbar" }, [
      el("div", { className: "stage-header-controls" }, [searchInput, labelSelect]),
      el("span", { className: "rail-counter", text: "Showing " + filtered.length + " / " + allNotes.length })
    ]));

    if (!filtered.length) {
      dom.viewNotes.appendChild(el("div", { className: "card" }, [
        el("div", { className: "card-body" }, [
          el("p", {
            text: allNotes.length === 0
              ? "Open Trace and notes under Question, then choose “+ Note” on any event."
              : "No annotations match your current search or label filter."
          })
        ])
      ]));
      return;
    }

    var listWrap = el("div", { className: "notes-list" });
    for (var i = 0; i < filtered.length; i++) {
      (function (note) {
        var run = model.runById[note.runId] || null;
        var ev = (run && run.events[note.eventIndex]) ? run.events[note.eventIndex] : null;
        var hashMismatch = Boolean(ev && note.eventHash && ev.hash && note.eventHash !== ev.hash);
        var condMeta = Data.getConditionMeta(note.condition || (run ? run.condition : ""));
        var taskLabel = note.task || (run ? run.task : "unknown task");

        var cardChildren = [
          el("div", { className: "note-card-top" }, [
            el("div", { className: "note-anchor-row" }, [
              el("span", { className: "badge " + condMeta.badgeClass, text: condMeta.label }),
              el("strong", { className: "mono", text: taskLabel }),
              el("span", { className: "mono kpi-sub", text: note.runId + " · event #" + note.eventIndex + (note.eventKind ? " (" + note.eventKind + ")" : "") }),
              note.label ? el("span", { className: "badge badge-note", text: note.label }) : null,
              !run ? el("span", { className: "badge badge-error", text: "run not in dataset" }) : null,
              hashMismatch ? el("span", { className: "badge badge-error", text: "event content changed" }) : null,
              el("span", { className: "kpi-sub", text: UI.formatTimestamp(note.updatedAt) })
            ]),
            el("div", { className: "note-item-actions" }, [
              run ? el("button", {
                className: "btn btn-quiet btn-xs",
                text: "Jump to event →",
                attrs: { type: "button" },
                on: {
                  click: function () {
                    jumpToAnnotatedEvent(run, note.eventIndex);
                  }
                }
              }) : null,
              el("button", {
                className: "btn btn-quiet btn-xs",
                text: "Delete",
                attrs: { type: "button" },
                on: { click: function () { handleDeleteNote(note.id); } }
              })
            ])
          ]),
          ev ? el("div", { className: "note-excerpt", text: "#" + ev.index + " " + ev.kind + ": " + ev.text.replace(/\s+/g, " ").slice(0, 180) }) : null,
          el("p", { className: "note-item-body", text: note.text })
        ];

        listWrap.appendChild(el("article", { className: "note-card-full" }, cardChildren));
      })(filtered[i]);
    }
    dom.viewNotes.appendChild(listWrap);
  }

  function jumpToAnnotatedEvent(run, eventIndex) {
    if (run.condition === "teacher") {
      state.selectedTeacherId = run.id;
      state.teacherSearch = "";
      setView("skill");
      setTimeout(function () {
        var elEv = document.getElementById("teacher-ev-" + eventIndex);
        if (elEv) elEv.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 40);
      return;
    }

    state.selectedTaskId = run.task;
    state.eventFilter = "all";
    if (run.condition !== state.leftCond && run.condition !== state.rightCond) {
      state.stageMode = "single:" + run.condition;
    } else {
      state.stageMode = "pair";
    }
    state.highlightedEventKey = run.id + "::" + eventIndex;
    state.openSections.add("events");
    if (hasActiveRailFilters()) resetRailFilters();
    setView("compare");
    setTimeout(function () {
      var row = document.getElementById("event-row-" + eventIndex);
      if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 40);
  }

  function exportNotesJson() {
    var payload = state.noteStore.buildExportPayload(state.model);
    var jsonStr = JSON.stringify(payload, null, 2);
    var blob = new Blob([jsonStr], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    var dateStamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = "distill-viewer-notes-" + dateStamp + ".json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast("Exported " + payload.count + " annotation(s).");
  }

  /* ------------------------------------------------------------------------
     Drawers, Modals & Responsive Controls
     ------------------------------------------------------------------------ */
  function openRailDrawer() {
    if (!dom.traceRail.open) dom.traceRail.showModal();
    dom.railSearch.focus();
  }

  function closeRailDrawer() {
    if (!dom.traceRail.open) return;
    dom.traceRail.close();
    syncUrlHash();
    var trigger = document.getElementById("browse-questions");
    if (trigger) trigger.focus({ preventScroll: true });
  }

  function openSkillDrawer() {
    if (!state.model) return;
    state.skillDrawerOpen = true;
    dom.skillDrawer.hidden = false;
    dom.skillDrawerBackdrop.hidden = false;
    renderSkillDrawerBody();
    dom.btnCloseSkillDrawer.focus();
  }

  function closeSkillDrawer() {
    state.skillDrawerOpen = false;
    dom.skillDrawer.hidden = true;
    dom.skillDrawerBackdrop.hidden = true;
  }

  function renderSkillDrawerBody() {
    clear(dom.skillDrawerBody);
    dom.skillDrawerBody.appendChild(renderSkillArtifactCard(true));
  }

  function openShortcutsModal() {
    state.shortcutsOpen = true;
    dom.shortcutsModal.hidden = false;
    dom.shortcutsBackdrop.hidden = false;
    dom.btnCloseShortcuts.focus();
  }

  function closeShortcutsModal() {
    state.shortcutsOpen = false;
    dom.shortcutsModal.hidden = true;
    dom.shortcutsBackdrop.hidden = true;
  }

  /* ------------------------------------------------------------------------
     Event Wiring & Keyboard Shortcuts
     ------------------------------------------------------------------------ */
  function isEditableTarget(target) {
    if (!target) return false;
    var tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
  }

  function bindEvents() {
    for (var i = 0; i < dom.tabs.length; i++) {
      dom.tabs[i].addEventListener("click", function (e) {
        var btn = e.currentTarget;
        if (!state.model) return;
        setView(btn.dataset.view);
      });
    }

    dom.railSearch.addEventListener("input", function (e) {
      state.searchQuery = e.target.value;
      renderTraceRail();
      renderCompareStage();
    });

    dom.railSearchClear.addEventListener("click", function () {
      state.searchQuery = "";
      dom.railSearch.value = "";
      dom.railSearch.focus();
      renderTraceRail();
      renderCompareStage();
    });

    dom.filterOutcome.addEventListener("change", function (e) {
      state.outcomeFilter = e.target.value;
      renderTraceRail();
      renderCompareStage();
    });

    dom.filterFamily.addEventListener("change", function (e) {
      state.familyFilter = e.target.value;
      renderTraceRail();
      renderCompareStage();
    });

    dom.filterTag.addEventListener("change", function (e) {
      state.tagFilter = e.target.value;
      renderTraceRail();
      renderCompareStage();
    });

    dom.toggleIncludeTeacher.addEventListener("change", function (e) {
      state.includeTeacherOnly = e.target.checked;
      renderTraceRail();
      renderCompareStage();
    });

    dom.btnResetFilters.addEventListener("click", resetRailFilters);
    dom.btnCloseRail.addEventListener("click", closeRailDrawer);
    dom.traceRail.addEventListener("cancel", function (event) {
      event.preventDefault();
      closeRailDrawer();
    });
    dom.traceRail.addEventListener("click", function (event) {
      if (event.target !== dom.traceRail) return;
      var r = dom.traceRail.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) closeRailDrawer();
    });
    document.getElementById("btn-load-dataset").addEventListener("click", function () { dom.datasetFileInput.click(); });

    dom.btnOpenSkillDrawer.addEventListener("click", function () {
      if (state.skillDrawerOpen) closeSkillDrawer();
      else openSkillDrawer();
    });
    dom.btnCloseSkillDrawer.addEventListener("click", closeSkillDrawer);
    dom.skillDrawerBackdrop.addEventListener("click", closeSkillDrawer);
    dom.btnDrawerOpenTab.addEventListener("click", function () {
      closeSkillDrawer();
      setView("skill");
    });

    dom.btnShortcuts.addEventListener("click", function () {
      if (state.shortcutsOpen) closeShortcutsModal();
      else openShortcutsModal();
    });
    dom.btnCloseShortcuts.addEventListener("click", closeShortcutsModal);
    dom.shortcutsBackdrop.addEventListener("click", closeShortcutsModal);

    dom.datasetFileInput.addEventListener("change", function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var parsed = JSON.parse(String(reader.result || ""));
          applyLoadedDataset(parsed, { sourceLabel: file.name, extraTeachers: [] });
          showToast("Loaded " + file.name + ".");
        } catch (err) {
          showToast("Could not load JSON: " + err.message, true);
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    global.addEventListener("keydown", function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "Escape") {
        if (state.shortcutsOpen) { closeShortcutsModal(); return; }
        if (state.skillDrawerOpen) { closeSkillDrawer(); return; }
        if (dom.traceRail.open) { e.preventDefault(); closeRailDrawer(); return; }
        if (state.activeNoteEditor) {
          state.activeNoteEditor = null;
          renderAll();
          return;
        }
        if (isEditableTarget(e.target)) {
          e.target.blur();
        }
        return;
      }

      if (isEditableTarget(e.target) || dom.traceRail.open) return;
      if (dom.tabs.includes(e.target) && ["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) {
        e.preventDefault();
        var i = dom.tabs.indexOf(e.target);
        var next = e.key === "Home" ? 0 : e.key === "End" ? dom.tabs.length - 1
          : (i + dom.tabs.length + (e.key === "ArrowRight" ? 1 : -1)) % dom.tabs.length;
        dom.tabs[next].focus();
        setView(dom.tabs[next].dataset.view);
        return;
      }

      if (e.key === "?") {
        e.preventDefault();
        if (state.shortcutsOpen) closeShortcutsModal();
        else openShortcutsModal();
        return;
      }

      if (!state.model) return;

      if (e.key === "/") {
        e.preventDefault();
        if (state.view !== "compare") setView("compare");
        openRailDrawer();
        dom.railSearch.focus();
        dom.railSearch.select();
      } else if (e.key === "1") {
        setView("compare");
      } else if (e.key === "2") {
        setView("evidence");
      } else if (e.key === "3") {
        setView("skill");
      } else if (e.key === "4") {
        setView("notes");
      } else if (e.key === "s" && state.view === "compare") {
        e.preventDefault();
        var sql = document.getElementById("detail-sql");
        if (sql) sql.open = !sql.open;
      } else if (e.key === "g") {
        e.preventDefault();
        if (state.skillDrawerOpen) closeSkillDrawer();
        else openSkillDrawer();
      } else if ((e.key === "j" || e.key === "ArrowDown") && state.view === "compare") {
        e.preventDefault();
        stepTask(1);
      } else if ((e.key === "k" || e.key === "ArrowUp") && state.view === "compare") {
        e.preventDefault();
        stepTask(-1);
      } else if (e.key === "d" && state.view === "compare") {
        var taskObj = state.selectedTaskId ? state.model.taskMap[state.selectedTaskId] : null;
        if (!taskObj) return;
        var resolved = resolveStageRuns(taskObj);
        if (!resolved.isSingle && resolved.left && resolved.right) {
          var div = Data.findFirstDivergence(resolved.left, resolved.right);
          if (div) {
            e.preventDefault();
            state.eventFilter = "all";
            jumpToEventRow(div.index, null);
          }
        }
      }
    });
  }

  /* ------------------------------------------------------------------------
     Bootstrap
     ------------------------------------------------------------------------ */
  document.addEventListener("DOMContentLoaded", function () {
    cacheDom();
    bindEvents();
    loadDefaultDataset();
  });
})(window);
