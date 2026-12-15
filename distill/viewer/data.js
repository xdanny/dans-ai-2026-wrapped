/* ==========================================================================
   data.js — Strict dataset validation, content-based fingerprinting,
   task-matched denominators, diffing & analysis.
   Pure client-side logic; zero external dependencies; treats all text untrusted.
   ========================================================================== */
(function (global) {
  "use strict";

  var CONDITION_ORDER = ["base", "control", "skill", "reviewed"];

  var CONDITION_META = {
    base: {
      key: "base",
      label: "Base",
      fullLabel: "Base (no skill)",
      short: "B",
      badgeClass: "badge-neutral",
      kpiClass: "",
      barClass: ""
    },
    control: {
      key: "control",
      label: "Control",
      fullLabel: "Control (SQL tips)",
      short: "C",
      badgeClass: "badge-control",
      kpiClass: "",
      barClass: "is-slate"
    },
    skill: {
      key: "skill",
      label: "Skill",
      fullLabel: "Skill (raw distilled)",
      short: "S",
      badgeClass: "badge-win",
      kpiClass: "is-skill",
      barClass: "is-teal"
    },
    reviewed: {
      key: "reviewed",
      label: "Reviewed",
      fullLabel: "Reviewed (edited skill)",
      short: "R",
      badgeClass: "badge-reviewed",
      kpiClass: "is-reviewed",
      barClass: "is-reviewed"
    },
    teacher: {
      key: "teacher",
      label: "Teacher",
      fullLabel: "Teacher (Sol)",
      short: "T",
      badgeClass: "badge-teacher",
      kpiClass: "",
      barClass: ""
    }
  };

  function isPlainObject(val) {
    return val !== null && typeof val === "object" && !Array.isArray(val);
  }

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function getConditionMeta(cond) {
    var key = String(cond || "").trim();
    if (hasOwn(CONDITION_META, key)) {
      return CONDITION_META[key];
    }
    return {
      key: key || "unknown",
      label: key ? key.charAt(0).toUpperCase() + key.slice(1) : "Unknown",
      fullLabel: key || "Unknown",
      short: key ? key.charAt(0).toUpperCase() : "?",
      badgeClass: "badge-neutral",
      kpiClass: "",
      barClass: ""
    };
  }

  function asOptionalString(val) {
    if (val === null || val === undefined) return "";
    if (typeof val === "string") return val;
    if (typeof val === "number" || typeof val === "boolean") return String(val);
    return "";
  }

  function asFiniteNumber(val) {
    return typeof val === "number" && Number.isFinite(val) ? val : null;
  }

  /* ------------------------------------------------------------------------
     Deterministic 64-bit (two-lane FNV-1a) content hash for note keying
     ------------------------------------------------------------------------ */
  function hashContent(str) {
    var h1 = 0x811c9dc5;
    var h2 = 0x9e3779b9;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 ^= ch;
      h1 = Math.imul(h1, 16777619);
      h2 ^= (ch + (i & 255));
      h2 = Math.imul(h2, 2246822519);
    }
    return (h1 >>> 0).toString(36) + "-" + (h2 >>> 0).toString(36);
  }

  function computeEventHash(ev) {
    return hashContent(String(ev.kind || "") + "\u001f" + String(ev.text || ""));
  }

  /**
   * Computes a deterministic fingerprint from all comparable run IDs and event
   * contents (independent of title, model display labels, or array ordering),
   * so cosmetic label updates never orphan local viewer annotations.
   */
  function computeDatasetFingerprint(runs) {
    var ordered = runs.slice().sort(function (a, b) {
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    var parts = [];
    for (var i = 0; i < ordered.length; i++) {
      var r = ordered[i];
      var evHashes = [];
      for (var j = 0; j < r.events.length; j++) {
        evHashes.push(r.events[j].index + ":" + r.events[j].hash);
      }
      parts.push(r.id + "\u001e" + r.task + "\u001e" + r.condition + "\u001e" + evHashes.join(","));
    }
    return "content-" + hashContent(parts.join("\u001d"));
  }

  function normalizeEvent(ev, idx, runId) {
    if (!isPlainObject(ev)) {
      throw new Error("Run '" + runId + "' event #" + idx + " must be a JSON object.");
    }
    if (typeof ev.kind !== "string" || !ev.kind.trim()) {
      throw new Error("Run '" + runId + "' event #" + idx + " is missing a string 'kind'.");
    }
    if (typeof ev.text !== "string") {
      throw new Error("Run '" + runId + "' event #" + idx + " is missing a string 'text'.");
    }
    var normalized = {
      index: idx,
      kind: ev.kind.trim(),
      text: ev.text,
      exit: typeof ev.exit === "number" && Number.isFinite(ev.exit) ? ev.exit : null
    };
    normalized.hash = computeEventHash(normalized);
    return normalized;
  }

  function normalizeRowMatrix(val, fieldName, runId) {
    if (val === undefined || val === null) return null;
    if (!Array.isArray(val)) {
      throw new Error("Run '" + runId + "' field '" + fieldName + "' must be an array of rows when provided.");
    }
    return val.map(function (row) {
      if (Array.isArray(row)) return row.slice();
      return [row];
    });
  }

  function normalizeRun(raw, idx, sourceName) {
    if (!isPlainObject(raw)) {
      throw new Error(sourceName + " run at index " + idx + " must be a JSON object.");
    }

    if (typeof raw.id !== "string" || !raw.id.trim()) {
      throw new Error(sourceName + " run at index " + idx + " is missing a non-empty string 'id'.");
    }
    var id = raw.id.trim();

    if (typeof raw.task !== "string" || !raw.task.trim()) {
      throw new Error("Run '" + id + "' is missing a non-empty string 'task'.");
    }
    if (typeof raw.condition !== "string" || !raw.condition.trim()) {
      throw new Error("Run '" + id + "' is missing a non-empty string 'condition'.");
    }
    if (typeof raw.model !== "string" || !raw.model.trim()) {
      throw new Error("Run '" + id + "' is missing a non-empty string 'model'.");
    }
    if (typeof raw.family !== "string" || !raw.family.trim()) {
      throw new Error("Run '" + id + "' is missing a non-empty string 'family'.");
    }
    if (typeof raw.prompt !== "string" || !raw.prompt.trim()) {
      throw new Error("Run '" + id + "' is missing a non-empty string 'prompt'.");
    }
    if (typeof raw.passed !== "boolean") {
      throw new Error("Run '" + id + "' has non-boolean 'passed' field (got " + typeof raw.passed + ").");
    }
    if (!Array.isArray(raw.events)) {
      throw new Error("Run '" + id + "' is missing required 'events' array.");
    }

    var events = [];
    for (var e = 0; e < raw.events.length; e++) {
      events.push(normalizeEvent(raw.events[e], e, id));
    }

    var tokens = null;
    if (raw.tokens !== undefined && raw.tokens !== null) {
      if (!isPlainObject(raw.tokens)) {
        throw new Error("Run '" + id + "' field 'tokens' must be a plain object when provided.");
      }
      var tin = asFiniteNumber(raw.tokens.input);
      var tout = asFiniteNumber(raw.tokens.output);
      var tcached = asFiniteNumber(raw.tokens.cached);
      if (tin !== null || tout !== null || tcached !== null) {
        tokens = { input: tin, output: tout, cached: tcached };
      }
    }

    var expected = normalizeRowMatrix(raw.expected, "expected", id);
    var actual = normalizeRowMatrix(raw.actual, "actual", id);
    var columns = null;
    if (raw.columns !== undefined && raw.columns !== null) {
      if (!Array.isArray(raw.columns)) {
        throw new Error("Run '" + id + "' field 'columns' must be an array when provided.");
      }
      columns = raw.columns.map(function (c) { return serializeCell(c); });
    }

    var errorStr = asOptionalString(raw.error).trim();
    // The grader also uses "error" for valid SQL with incorrect output.
    var mismatch = /^row mismatch\b/i.test(errorStr) ||
      (!raw.passed && !errorStr && actual && expected && !compareResultTables(expected, actual).allMatch);
    var checks = Array.isArray(raw.checks) ? raw.checks.filter(function (c) {
      return isPlainObject(c) && typeof c.passed === "boolean" && Number.isInteger(c.replicate) && c.replicate >= 0;
    }).map(function (c) {
      return { index: c.replicate, passed: c.passed, error: asOptionalString(c.error) };
    }) : [];
    var tagStr = asOptionalString(raw.tag).trim();
    var analysisStr = asOptionalString(raw.analysis).trim();

    return {
      id: id,
      task: raw.task.trim(),
      family: raw.family.trim(),
      condition: raw.condition.trim(),
      model: raw.model.trim(),
      prompt: raw.prompt,
      passed: raw.passed,
      seconds: asFiniteNumber(raw.seconds),
      started: asOptionalString(raw.started).trim(),
      finished: asOptionalString(raw.finished).trim(),
      tokens: tokens,
      tag: tagStr,
      analysis: analysisStr,
      error: errorStr,
      hasError: errorStr.length > 0 && !mismatch,
      rowMismatch: Boolean(mismatch),
      exampleIndex: Number.isInteger(raw.exampleIndex) && raw.exampleIndex >= 0 ? raw.exampleIndex : null,
      checks: checks,
      events: events,
      expected: expected,
      actual: actual,
      columns: columns,
      answerText: extractAnswerFromEvents(events),
      checkText: extractCheckFromEvents(events)
    };
  }

  function extractAnswerFromEvents(events) {
    if (!Array.isArray(events)) return "";
    var last = "";
    for (var i = 0; i < events.length; i++) {
      if (events[i].kind === "answer") {
        last = events[i].text;
      }
    }
    return last;
  }

  function extractCheckFromEvents(events) {
    if (!Array.isArray(events)) return "";
    var parts = [];
    for (var i = 0; i < events.length; i++) {
      if (events[i].kind === "check" && events[i].text) {
        parts.push(events[i].text);
      }
    }
    return parts.join("\n");
  }

  function eventsIdentical(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i].hash !== b[i].hash) return false;
    }
    return true;
  }

  function validateAndBuildModel(raw, options) {
    options = options || {};
    var sourceLabel = options.sourceLabel || "../study/runs.json";
    var extraTeachers = Array.isArray(options.extraTeachers) ? options.extraTeachers : [];

    if (!isPlainObject(raw)) {
      throw new Error("Dataset JSON must be a plain object with title, version, model, and runs.");
    }
    if (typeof raw.version !== "number" || !Number.isInteger(raw.version) || raw.version < 1) {
      throw new Error("Dataset JSON is missing a valid positive integer 'version'.");
    }
    if (typeof raw.title !== "string" || !raw.title.trim()) {
      throw new Error("Dataset JSON is missing a non-empty string 'title'.");
    }
    if (typeof raw.model !== "string" || !raw.model.trim()) {
      throw new Error("Dataset JSON is missing a non-empty string 'model'.");
    }
    if (!Array.isArray(raw.runs)) {
      throw new Error("Dataset JSON is missing required 'runs' array.");
    }

    var title = raw.title.trim();
    var version = raw.version;
    var modelName = raw.model.trim();
    var context = asOptionalString(raw.context).trim();
    var skill = asOptionalString(raw.skill);
    var reviewedSkill = asOptionalString(raw.reviewedSkill);
    var controlText = asOptionalString(raw.control);

    var runs = [];
    var seenIds = Object.create(null);
    var seenTaskCond = Object.create(null);
    var taskPrompts = Object.create(null);

    function registerRun(nr, allowIdenticalTeacherSkip) {
      var tcKey = nr.task + "\u001f" + nr.condition;

      if (seenIds[nr.id]) {
        var existingById = seenIds[nr.id];
        if (allowIdenticalTeacherSkip &&
            existingById.condition === "teacher" &&
            nr.condition === "teacher" &&
            existingById.task === nr.task &&
            existingById.prompt === nr.prompt &&
            eventsIdentical(existingById.events, nr.events)) {
          return false;
        }
        throw new Error("Duplicate run id detected: '" + nr.id + "'.");
      }

      if (seenTaskCond[tcKey]) {
        var existingByTc = seenTaskCond[tcKey];
        if (allowIdenticalTeacherSkip &&
            existingByTc.condition === "teacher" &&
            nr.condition === "teacher" &&
            existingByTc.prompt === nr.prompt &&
            eventsIdentical(existingByTc.events, nr.events)) {
          return false;
        }
        throw new Error("Duplicate (task, condition) row detected: task '" + nr.task + "', condition '" + nr.condition + "' (runs '" + existingByTc.id + "' and '" + nr.id + "').");
      }

      if (taskPrompts[nr.task] !== undefined) {
        if (taskPrompts[nr.task].prompt !== nr.prompt) {
          throw new Error(
            "Inconsistent prompt across conditions for task '" + nr.task +
            "' (run '" + taskPrompts[nr.task].runId + "' vs run '" + nr.id + "')."
          );
        }
      } else {
        taskPrompts[nr.task] = { prompt: nr.prompt, runId: nr.id };
      }

      seenIds[nr.id] = nr;
      seenTaskCond[tcKey] = nr;
      runs.push(nr);
      return true;
    }

    for (var i = 0; i < raw.runs.length; i++) {
      var nr = normalizeRun(raw.runs[i], i, "Dataset");
      registerRun(nr, false);
    }

    var mergedTeacherCount = 0;
    for (var j = 0; j < extraTeachers.length; j++) {
      var tr = normalizeRun(extraTeachers[j], j, "teachers.json");
      if (tr.condition !== "teacher") {
        throw new Error("teachers.json run '" + tr.id + "' must have condition 'teacher' (got '" + tr.condition + "').");
      }
      if (registerRun(tr, true)) {
        mergedTeacherCount++;
      }
    }

    // Group validated runs by task
    var taskMap = Object.create(null);
    var taskOrder = [];
    var runById = Object.create(null);
    var conditionSet = Object.create(null);
    var familySet = Object.create(null);
    var tagSet = Object.create(null);

    for (var k = 0; k < runs.length; k++) {
      var r = runs[k];
      runById[r.id] = r;
      conditionSet[r.condition] = true;
      familySet[r.family] = true;
      if (r.tag) tagSet[r.tag] = true;

      if (!taskMap[r.task]) {
        taskMap[r.task] = {
          task: r.task,
          family: r.family,
          prompt: r.prompt,
          runsByCondition: Object.create(null),
          allRuns: [],
          evalConditions: [],
          hasTeacher: false,
          isTeacherOnly: false,
          tags: [],
          hasAnyError: false
        };
        taskOrder.push(r.task);
      }

      var t = taskMap[r.task];
      t.allRuns.push(r);
      t.runsByCondition[r.condition] = r;
      if (r.condition === "teacher") {
        t.hasTeacher = true;
      } else if (t.evalConditions.indexOf(r.condition) === -1) {
        t.evalConditions.push(r.condition);
      }
      if (r.tag && t.tags.indexOf(r.tag) === -1) {
        t.tags.push(r.tag);
      }
      if (r.hasError) {
        t.hasAnyError = true;
      }
    }

    var tasks = taskOrder.map(function (tid) {
      var t = taskMap[tid];
      t.isTeacherOnly = t.evalConditions.length === 0 && t.hasTeacher;
      t.evalConditions.sort(compareConditionKeys);
      return t;
    });

    var presentEvalConditions = Object.keys(conditionSet)
      .filter(function (c) { return c !== "teacher"; })
      .sort(compareConditionKeys);

    var teacherRuns = runs.filter(function (r) { return r.condition === "teacher"; });
    var evalRuns = runs.filter(function (r) { return r.condition !== "teacher"; });
    var families = Object.keys(familySet).sort();
    var tags = Object.keys(tagSet).sort();

    var defaultPair = chooseDefaultPair(presentEvalConditions);
    var fingerprint = computeDatasetFingerprint(runs);

    var model = {
      version: version,
      title: title,
      model: modelName,
      context: context,
      skill: skill,
      reviewedSkill: reviewedSkill,
      control: controlText,
      sourceLabel: sourceLabel,
      mergedTeacherCount: mergedTeacherCount,
      fingerprint: fingerprint,
      runs: runs,
      evalRuns: evalRuns,
      teacherRuns: teacherRuns,
      runById: runById,
      tasks: tasks,
      taskMap: taskMap,
      evalTasks: tasks.filter(function (t) { return !t.isTeacherOnly; }),
      teacherTasks: tasks.filter(function (t) { return t.hasTeacher; }),
      presentEvalConditions: presentEvalConditions,
      defaultPair: defaultPair,
      families: families,
      tags: tags
    };

    model.conditionSummaries = computeConditionSummaries(model);
    model.availablePairs = buildAvailablePairs(model);

    return model;
  }

  function compareConditionKeys(a, b) {
    var ia = CONDITION_ORDER.indexOf(a);
    var ib = CONDITION_ORDER.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  }

  function chooseDefaultPair(conds) {
    if (conds.indexOf("base") !== -1 && conds.indexOf("skill") !== -1) {
      return { left: "base", right: "skill" };
    }
    if (conds.length >= 2) {
      return { left: conds[0], right: conds[1] };
    }
    if (conds.length === 1) {
      return { left: conds[0], right: null };
    }
    return { left: "teacher", right: null };
  }

  function buildAvailablePairs(model) {
    var conds = model.presentEvalConditions;
    var pairs = [];
    var preferred = [
      ["base", "skill"],
      ["base", "reviewed"],
      ["skill", "reviewed"],
      ["base", "control"],
      ["control", "skill"],
      ["control", "reviewed"]
    ];
    var added = Object.create(null);

    function tryAdd(l, r) {
      var key = l + "::" + r;
      if (added[key]) return;
      if (conds.indexOf(l) === -1 || conds.indexOf(r) === -1) return;
      var matchedCount = 0;
      for (var i = 0; i < model.evalTasks.length; i++) {
        var rc = model.evalTasks[i].runsByCondition;
        if (rc[l] && rc[r]) matchedCount++;
      }
      if (matchedCount > 0) {
        added[key] = true;
        pairs.push({
          key: key,
          left: l,
          right: r,
          matchedCount: matchedCount,
          label: getConditionMeta(l).label + " vs " + getConditionMeta(r).label
        });
      }
    }

    for (var p = 0; p < preferred.length; p++) {
      tryAdd(preferred[p][0], preferred[p][1]);
    }
    for (var i = 0; i < conds.length; i++) {
      for (var j = i + 1; j < conds.length; j++) {
        tryAdd(conds[i], conds[j]);
      }
    }
    return pairs;
  }

  function computeConditionSummaries(model) {
    var conds = model.presentEvalConditions;
    var commonTasks = model.evalTasks.filter(function (t) {
      for (var i = 0; i < conds.length; i++) {
        if (!t.runsByCondition[conds[i]]) return false;
      }
      return conds.length > 0;
    });

    var byCondition = Object.create(null);
    for (var i = 0; i < conds.length; i++) {
      var c = conds[i];
      var allForCond = [];
      var passedAll = 0;
      var errorsAll = 0;
      for (var k = 0; k < model.evalTasks.length; k++) {
        var run = model.evalTasks[k].runsByCondition[c];
        if (run) {
          allForCond.push(run);
          if (run.passed) passedAll++;
          if (run.hasError) errorsAll++;
        }
      }
      var passedCommon = 0;
      var mismatchedCommon = 0;
      var errorsCommon = 0;
      for (var m = 0; m < commonTasks.length; m++) {
        var commonRun = commonTasks[m].runsByCondition[c];
        if (commonRun.passed) passedCommon++;
        if (commonRun.rowMismatch) mismatchedCommon++;
        if (commonRun.hasError) errorsCommon++;
      }

      byCondition[c] = {
        condition: c,
        meta: getConditionMeta(c),
        total: allForCond.length,
        passed: passedAll,
        errors: errorsAll,
        rate: allForCond.length > 0 ? passedAll / allForCond.length : null,
        commonTotal: commonTasks.length,
        commonPassed: passedCommon,
        commonMismatches: mismatchedCommon,
        commonErrors: errorsCommon,
        commonRate: commonTasks.length > 0 ? passedCommon / commonTasks.length : null,
        fullyMatched: allForCond.length === commonTasks.length && commonTasks.length > 0
      };
    }

    var teacherPassed = 0;
    var teacherErrors = 0;
    for (var t = 0; t < model.teacherRuns.length; t++) {
      if (model.teacherRuns[t].passed) teacherPassed++;
      if (model.teacherRuns[t].hasError) teacherErrors++;
    }

    return {
      commonTaskCount: commonTasks.length,
      evalTaskCount: model.evalTasks.length,
      byCondition: byCondition,
      teacher: {
        total: model.teacherRuns.length,
        passed: teacherPassed,
        errors: teacherErrors,
        rate: model.teacherRuns.length > 0 ? teacherPassed / model.teacherRuns.length : null,
        excludedFromEval: true
      }
    };
  }

  function classifyPairOutcome(leftRun, rightRun) {
    if (!leftRun && !rightRun) return "none";
    if (!leftRun || !rightRun) return "partial";
    if (!leftRun.passed && rightRun.passed) return "win";
    if (leftRun.passed && !rightRun.passed) return "regression";
    if (leftRun.passed && rightRun.passed) return "both_pass";
    return "both_fail";
  }

  function median(nums) {
    if (!nums.length) return null;
    var sorted = nums.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  }

  function mean(nums) {
    if (!nums.length) return null;
    var sum = 0;
    for (var i = 0; i < nums.length; i++) sum += nums[i];
    return sum / nums.length;
  }

  function computePairStats(model, leftCond, rightCond) {
    var matched = [];
    var unmatchedLeft = 0;
    var unmatchedRight = 0;

    for (var i = 0; i < model.evalTasks.length; i++) {
      var t = model.evalTasks[i];
      var l = leftCond ? t.runsByCondition[leftCond] : null;
      var r = rightCond ? t.runsByCondition[rightCond] : null;
      if (l && r) {
        matched.push({ task: t, left: l, right: r, outcome: classifyPairOutcome(l, r) });
      } else if (l) {
        unmatchedLeft++;
      } else if (r) {
        unmatchedRight++;
      }
    }

    var n = matched.length;
    var leftPassed = 0;
    var rightPassed = 0;
    var wins = 0;
    var regressions = 0;
    var bothPass = 0;
    var bothFail = 0;
    var leftErrors = 0;
    var rightErrors = 0;
    var tasksWithError = 0;

    var secLeft = [];
    var secRight = [];
    var tokInLeft = [];
    var tokInRight = [];
    var tokOutLeft = [];
    var tokOutRight = [];

    for (var k = 0; k < n; k++) {
      var p = matched[k];
      if (p.left.passed) leftPassed++;
      if (p.right.passed) rightPassed++;
      if (p.outcome === "win") wins++;
      else if (p.outcome === "regression") regressions++;
      else if (p.outcome === "both_pass") bothPass++;
      else if (p.outcome === "both_fail") bothFail++;

      if (p.left.hasError) leftErrors++;
      if (p.right.hasError) rightErrors++;
      if (p.left.hasError || p.right.hasError) tasksWithError++;

      if (p.left.seconds !== null && p.right.seconds !== null) {
        secLeft.push(p.left.seconds);
        secRight.push(p.right.seconds);
      }
      if (p.left.tokens && p.right.tokens &&
          p.left.tokens.input !== null && p.right.tokens.input !== null) {
        tokInLeft.push(p.left.tokens.input);
        tokInRight.push(p.right.tokens.input);
      }
      if (p.left.tokens && p.right.tokens &&
          p.left.tokens.output !== null && p.right.tokens.output !== null) {
        tokOutLeft.push(p.left.tokens.output);
        tokOutRight.push(p.right.tokens.output);
      }
    }

    var leftRate = n > 0 ? leftPassed / n : null;
    var rightRate = n > 0 ? rightPassed / n : null;
    var netDelta = rightPassed - leftPassed;
    var deltaPp = n > 0 ? (rightRate - leftRate) * 100 : null;

    return {
      leftCond: leftCond,
      rightCond: rightCond,
      leftMeta: getConditionMeta(leftCond),
      rightMeta: getConditionMeta(rightCond),
      n: n,
      unmatchedLeft: unmatchedLeft,
      unmatchedRight: unmatchedRight,
      leftPassed: leftPassed,
      rightPassed: rightPassed,
      leftRate: leftRate,
      rightRate: rightRate,
      wins: wins,
      regressions: regressions,
      bothPass: bothPass,
      bothFail: bothFail,
      netDelta: netDelta,
      deltaPp: deltaPp,
      leftErrors: leftErrors,
      rightErrors: rightErrors,
      tasksWithError: tasksWithError,
      seconds: {
        n: secLeft.length,
        leftMedian: median(secLeft),
        rightMedian: median(secRight),
        leftMean: mean(secLeft),
        rightMean: mean(secRight)
      },
      tokensIn: {
        n: tokInLeft.length,
        leftMean: mean(tokInLeft),
        rightMean: mean(tokInRight)
      },
      tokensOut: {
        n: tokOutLeft.length,
        leftMean: mean(tokOutLeft),
        rightMean: mean(tokOutRight)
      }
    };
  }

  function computeFamilyBreakdown(model, leftCond, rightCond) {
    var conds = model.presentEvalConditions;
    var evalFamilies = Object.create(null);
    for (var i = 0; i < model.evalTasks.length; i++) {
      var t = model.evalTasks[i];
      if (!evalFamilies[t.family]) evalFamilies[t.family] = [];
      evalFamilies[t.family].push(t);
    }

    return Object.keys(evalFamilies).sort().map(function (fam) {
      var fTasks = evalFamilies[fam];
      var byCond = Object.create(null);
      for (var c = 0; c < conds.length; c++) {
        var ck = conds[c];
        var passed = 0;
        var total = 0;
        var errs = 0;
        for (var j = 0; j < fTasks.length; j++) {
          var run = fTasks[j].runsByCondition[ck];
          if (run) {
            total++;
            if (run.passed) passed++;
            if (run.hasError) errs++;
          }
        }
        byCond[ck] = { passed: passed, total: total, errors: errs };
      }

      var matched = 0;
      var wins = 0;
      var regressions = 0;
      var errors = 0;
      for (var m = 0; m < fTasks.length; m++) {
        var l = leftCond ? fTasks[m].runsByCondition[leftCond] : null;
        var r = rightCond ? fTasks[m].runsByCondition[rightCond] : null;
        if (l && r) {
          matched++;
          var out = classifyPairOutcome(l, r);
          if (out === "win") wins++;
          else if (out === "regression") regressions++;
          if (l.hasError || r.hasError) errors++;
        }
      }

      return {
        family: fam,
        taskCount: fTasks.length,
        byCondition: byCond,
        matched: matched,
        wins: wins,
        regressions: regressions,
        netDelta: wins - regressions,
        pairErrors: errors
      };
    });
  }

  function computeTagMatrix(model, leftCond, rightCond) {
    var conds = model.presentEvalConditions;
    var rowsByTag = Object.create(null);
    var condTotals = Object.create(null);
    for (var c = 0; c < conds.length; c++) condTotals[conds[c]] = 0;
    var teacherTotal = model.teacherRuns.length;

    function ensureRow(tagName) {
      if (!rowsByTag[tagName]) {
        var counts = Object.create(null);
        for (var ci = 0; ci < conds.length; ci++) counts[conds[ci]] = 0;
        rowsByTag[tagName] = {
          tag: tagName,
          isUntagged: tagName === "",
          counts: counts,
          teacherCount: 0,
          totalEval: 0,
          sampleAnalysis: "",
          tasks: []
        };
      }
      return rowsByTag[tagName];
    }

    for (var i = 0; i < model.evalRuns.length; i++) {
      var r = model.evalRuns[i];
      condTotals[r.condition] = (condTotals[r.condition] || 0) + 1;
      if (r.tag) {
        var row = ensureRow(r.tag);
        row.counts[r.condition] = (row.counts[r.condition] || 0) + 1;
        row.totalEval++;
        if (!row.sampleAnalysis && r.analysis) row.sampleAnalysis = r.analysis;
        if (row.tasks.indexOf(r.task) === -1) row.tasks.push(r.task);
      }
    }

    for (var j = 0; j < model.teacherRuns.length; j++) {
      var tr = model.teacherRuns[j];
      if (tr.tag) {
        var trow = ensureRow(tr.tag);
        trow.teacherCount++;
      }
    }

    var rows = Object.keys(rowsByTag).map(function (k) {
      var row = rowsByTag[k];
      var leftCount = leftCond ? (row.counts[leftCond] || 0) : 0;
      var rightCount = rightCond ? (row.counts[rightCond] || 0) : 0;
      row.pairShift = rightCount - leftCount;
      return row;
    });

    rows.sort(function (a, b) {
      if (b.totalEval !== a.totalEval) return b.totalEval - a.totalEval;
      return a.tag.localeCompare(b.tag);
    });

    return {
      rows: rows,
      condTotals: condTotals,
      teacherTotal: teacherTotal
    };
  }

  /* ------------------------------------------------------------------------
     Line-by-Line LCS Diff (for SQL answers & Raw vs Reviewed Skill comparison)
     ------------------------------------------------------------------------ */
  function computeLineDiff(leftStr, rightStr) {
    var a = leftStr ? leftStr.replace(/\r\n/g, "\n").split("\n") : [];
    var b = rightStr ? rightStr.replace(/\r\n/g, "\n").split("\n") : [];
    var m = a.length;
    var n = b.length;

    if (m * n > 250000) {
      var fallback = [];
      for (var fi = 0; fi < m; fi++) fallback.push({ type: "del", leftLine: fi + 1, rightLine: null, text: a[fi] });
      for (var fj = 0; fj < n; fj++) fallback.push({ type: "add", leftLine: null, rightLine: fj + 1, text: b[fj] });
      return fallback;
    }

    var dp = new Array(m + 1);
    for (var i = 0; i <= m; i++) {
      dp[i] = new Int32Array(n + 1);
    }

    for (var ii = m - 1; ii >= 0; ii--) {
      for (var jj = n - 1; jj >= 0; jj--) {
        if (a[ii] === b[jj]) {
          dp[ii][jj] = dp[ii + 1][jj + 1] + 1;
        } else {
          dp[ii][jj] = dp[ii + 1][jj] >= dp[ii][jj + 1] ? dp[ii + 1][jj] : dp[ii][jj + 1];
        }
      }
    }

    var ops = [];
    var x = 0;
    var y = 0;
    while (x < m && y < n) {
      if (a[x] === b[y]) {
        ops.push({ type: "same", leftLine: x + 1, rightLine: y + 1, text: a[x] });
        x++;
        y++;
      } else if (dp[x + 1][y] >= dp[x][y + 1]) {
        ops.push({ type: "del", leftLine: x + 1, rightLine: null, text: a[x] });
        x++;
      } else {
        ops.push({ type: "add", leftLine: null, rightLine: y + 1, text: b[y] });
        y++;
      }
    }
    while (x < m) {
      ops.push({ type: "del", leftLine: x + 1, rightLine: null, text: a[x] });
      x++;
    }
    while (y < n) {
      ops.push({ type: "add", leftLine: null, rightLine: y + 1, text: b[y] });
      y++;
    }
    return ops;
  }

  /* ------------------------------------------------------------------------
     Result Table Comparison (Row-order-independent multiset + cell matching)
     ------------------------------------------------------------------------ */
  function serializeCell(v) {
    if (v === null) return "NULL";
    if (v === undefined) return "";
    if (typeof v === "object") {
      try {
        return JSON.stringify(v);
      } catch (_err) {
        return String(v);
      }
    }
    return String(v);
  }

  function serializeRow(row) {
    if (!Array.isArray(row)) return serializeCell(row);
    return JSON.stringify(row);
  }

  function compareResultTables(expected, actual) {
    if (!Array.isArray(expected) || !Array.isArray(actual)) {
      return null;
    }

    var expRemaining = Object.create(null);
    for (var i = 0; i < expected.length; i++) {
      var key = serializeRow(expected[i]);
      expRemaining[key] = (expRemaining[key] || 0) + 1;
    }

    var rowStatuses = [];
    var matchedExpectedByKey = Object.create(null);
    var exactMatches = 0;

    for (var j = 0; j < actual.length; j++) {
      var aKey = serializeRow(actual[j]);
      if (expRemaining[aKey] > 0) {
        expRemaining[aKey]--;
        matchedExpectedByKey[aKey] = (matchedExpectedByKey[aKey] || 0) + 1;
        exactMatches++;
        rowStatuses.push({ match: true, cellDiffs: [] });
      } else {
        rowStatuses.push({ match: false, cellDiffs: [] });
      }
    }

    var unmatchedExpByFirst = Object.create(null);
    var usedExp = Object.create(null);
    for (var e = 0; e < expected.length; e++) {
      var ek = serializeRow(expected[e]);
      if (matchedExpectedByKey[ek] > 0) {
        matchedExpectedByKey[ek]--;
        usedExp[e] = true;
      } else if (Array.isArray(expected[e]) && expected[e].length > 0) {
        var firstKey = serializeCell(expected[e][0]);
        if (!unmatchedExpByFirst[firstKey]) unmatchedExpByFirst[firstKey] = [];
        unmatchedExpByFirst[firstKey].push(expected[e]);
      }
    }

    for (var r = 0; r < actual.length; r++) {
      if (rowStatuses[r].match) continue;
      var aRow = actual[r];
      if (!Array.isArray(aRow)) continue;
      var candidate = null;
      if (aRow.length > 0) {
        var fk = serializeCell(aRow[0]);
        if (unmatchedExpByFirst[fk] && unmatchedExpByFirst[fk].length > 0) {
          candidate = unmatchedExpByFirst[fk].shift();
        }
      }
      if (!candidate && expected[r] && !usedExp[r] && Array.isArray(expected[r])) {
        candidate = expected[r];
      }
      if (candidate) {
        var diffs = [];
        var maxCols = Math.max(aRow.length, candidate.length);
        for (var col = 0; col < maxCols; col++) {
          if (aRow[col] !== candidate[col]) {
            diffs.push(col);
          }
        }
        rowStatuses[r].cellDiffs = diffs;
        rowStatuses[r].expectedHint = candidate;
      }
    }

    var allMatch = exactMatches === expected.length && actual.length === expected.length;
    return {
      allMatch: allMatch,
      exactMatches: exactMatches,
      expectedCount: expected.length,
      actualCount: actual.length,
      rowStatuses: rowStatuses
    };
  }

  /* ------------------------------------------------------------------------
     First Divergent Event Detection (zero-based, Autopsy-style)
     ------------------------------------------------------------------------ */
  function findFirstDivergence(leftRun, rightRun) {
    if (!leftRun || !rightRun) return null;
    var le = leftRun.events || [];
    var re = rightRun.events || [];
    var maxLen = Math.max(le.length, re.length);

    for (var i = 0; i < maxLen; i++) {
      var a = le[i];
      var b = re[i];
      if (!a || !b) {
        return {
          index: i,
          reason: !a ? "right_extra" : "left_extra",
          kind: (a && a.kind) || (b && b.kind) || "event"
        };
      }
      if (a.kind !== b.kind) {
        return { index: i, reason: "kind_diff", kind: a.kind + " vs " + b.kind };
      }
      if (a.text.trim() !== b.text.trim()) {
        return { index: i, reason: "text_diff", kind: a.kind };
      }
      if (a.exit !== b.exit) {
        return { index: i, reason: "exit_diff", kind: a.kind };
      }
    }
    return null;
  }

  /* ------------------------------------------------------------------------
     Formatting helpers
     ------------------------------------------------------------------------ */
  function formatPct(rate) {
    if (rate === null || rate === undefined || !Number.isFinite(rate)) return "—";
    return (rate * 100).toFixed(1) + "%";
  }

  function formatDeltaPp(pp) {
    if (pp === null || pp === undefined || !Number.isFinite(pp)) return "—";
    var sign = pp > 0 ? "+" : "";
    return sign + pp.toFixed(1) + " pp";
  }

  function formatSeconds(sec) {
    if (sec === null || sec === undefined || !Number.isFinite(sec)) return "—";
    return sec.toFixed(sec >= 10 ? 1 : 2) + "s";
  }

  function formatInt(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return "—";
    return Math.round(n).toLocaleString();
  }

  function matchesSearchQuery(taskObj, query, notesForTask) {
    if (!query) return true;
    var q = query.toLowerCase();
    if (taskObj.task.toLowerCase().indexOf(q) !== -1) return true;
    if (taskObj.family.toLowerCase().indexOf(q) !== -1) return true;
    if (taskObj.prompt.toLowerCase().indexOf(q) !== -1) return true;

    for (var i = 0; i < taskObj.allRuns.length; i++) {
      var r = taskObj.allRuns[i];
      if (r.id.toLowerCase().indexOf(q) !== -1) return true;
      if (r.condition.toLowerCase().indexOf(q) !== -1) return true;
      if (r.tag.toLowerCase().indexOf(q) !== -1) return true;
      if (r.analysis.toLowerCase().indexOf(q) !== -1) return true;
      if (r.error.toLowerCase().indexOf(q) !== -1) return true;
      for (var e = 0; e < r.events.length; e++) {
        if (r.events[e].text.toLowerCase().indexOf(q) !== -1) return true;
        if (r.events[e].kind.toLowerCase().indexOf(q) !== -1) return true;
      }
    }

    if (notesForTask && notesForTask.length) {
      for (var n = 0; n < notesForTask.length; n++) {
        if (notesForTask[n].text.toLowerCase().indexOf(q) !== -1) return true;
        if (notesForTask[n].label.toLowerCase().indexOf(q) !== -1) return true;
      }
    }
    return false;
  }

  global.DistillData = {
    CONDITION_ORDER: CONDITION_ORDER,
    isPlainObject: isPlainObject,
    getConditionMeta: getConditionMeta,
    computeEventHash: computeEventHash,
    computeDatasetFingerprint: computeDatasetFingerprint,
    validateAndBuildModel: validateAndBuildModel,
    classifyPairOutcome: classifyPairOutcome,
    computePairStats: computePairStats,
    computeFamilyBreakdown: computeFamilyBreakdown,
    computeTagMatrix: computeTagMatrix,
    computeLineDiff: computeLineDiff,
    compareResultTables: compareResultTables,
    findFirstDivergence: findFirstDivergence,
    serializeCell: serializeCell,
    formatPct: formatPct,
    formatDeltaPp: formatDeltaPp,
    formatSeconds: formatSeconds,
    formatInt: formatInt,
    matchesSearchQuery: matchesSearchQuery
  };
})(window);
