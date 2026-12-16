/* ==========================================================================
   notes.js — Locally persisted viewer annotations (event-anchored)
   Keyed by deterministic dataset content fingerprint (run IDs + event hashes)
   so label-only dataset edits never orphan notes.
   Separate from dataset blind Quail tags/analysis. Safe JSON export/import.
   ========================================================================== */
(function (global) {
  "use strict";

  var STORAGE_PREFIX = "distill-autopsy-notes:v2:";
  var NOTE_PRESETS = [
    "win-driver",
    "regression-cause",
    "sql-bug",
    "skill-applied",
    "skill-gap",
    "grader-edge",
    "follow-up"
  ];

  function isPlainObject(val) {
    return val !== null && typeof val === "object" && !Array.isArray(val);
  }

  function createNoteId() {
    var rand = Math.random().toString(36).slice(2, 8);
    return "note-" + Date.now().toString(36) + "-" + rand;
  }

  function isValidIso(str) {
    if (typeof str !== "string" || !str.trim()) return false;
    var d = new Date(str);
    return !Number.isNaN(d.getTime());
  }

  function sanitizeNote(raw) {
    if (!isPlainObject(raw)) return null;
    var runId = typeof raw.runId === "string" ? raw.runId.trim() : "";
    var text = typeof raw.text === "string" ? raw.text.trim() : "";
    var evIdx = typeof raw.eventIndex === "number" &&
      Number.isInteger(raw.eventIndex) &&
      raw.eventIndex >= 0 &&
      raw.eventIndex <= 1000000
      ? raw.eventIndex
      : null;

    if (!runId || !text || evIdx === null) return null;

    var now = new Date().toISOString();
    return {
      id: (typeof raw.id === "string" && raw.id.trim()) ? raw.id.trim().slice(0, 128) : createNoteId(),
      runId: runId.slice(0, 256),
      task: typeof raw.task === "string" ? raw.task.trim().slice(0, 256) : "",
      condition: typeof raw.condition === "string" ? raw.condition.trim().slice(0, 64) : "",
      eventIndex: evIdx,
      eventKind: typeof raw.eventKind === "string" ? raw.eventKind.trim().slice(0, 64) : "",
      eventHash: typeof raw.eventHash === "string" ? raw.eventHash.trim().slice(0, 64) : "",
      label: typeof raw.label === "string" ? raw.label.trim().slice(0, 48) : "",
      text: text.slice(0, 4000),
      createdAt: isValidIso(raw.createdAt) ? raw.createdAt : now,
      updatedAt: isValidIso(raw.updatedAt) ? raw.updatedAt : now
    };
  }

  function extractNoteArray(parsed) {
    if (Array.isArray(parsed)) return parsed;
    if (isPlainObject(parsed) && Array.isArray(parsed.notes)) return parsed.notes;
    return null;
  }

  function createStore(fingerprint) {
    var safeKeyPart = typeof fingerprint === "string" && fingerprint.trim()
      ? fingerprint.trim()
      : "default";
    var storageKey = STORAGE_PREFIX + safeKeyPart;
    var storageAvailable = true;
    var notes = [];

    function load() {
      try {
        var raw = global.localStorage.getItem(storageKey);
        if (!raw) {
          notes = [];
          return;
        }
        var parsed = JSON.parse(raw);
        var arr = extractNoteArray(parsed);
        if (!arr) {
          notes = [];
          return;
        }
        var clean = [];
        var seenIds = Object.create(null);
        for (var i = 0; i < arr.length; i++) {
          var n = sanitizeNote(arr[i]);
          if (n && !seenIds[n.id]) {
            seenIds[n.id] = true;
            clean.push(n);
          }
        }
        notes = clean;
      } catch (_err) {
        storageAvailable = false;
        notes = [];
      }
    }

    function save() {
      if (!storageAvailable) return false;
      try {
        global.localStorage.setItem(storageKey, JSON.stringify({
          schema: "distill-viewer-notes-v2",
          fingerprint: safeKeyPart,
          updatedAt: new Date().toISOString(),
          notes: notes
        }));
        return true;
      } catch (_err) {
        storageAvailable = false;
        return false;
      }
    }

    load();

    return {
      storageKey: storageKey,
      isPersistent: function () { return storageAvailable; },

      getAll: function () {
        return notes.slice().sort(function (a, b) {
          return b.updatedAt.localeCompare(a.updatedAt);
        });
      },

      count: function () {
        return notes.length;
      },

      getForEvent: function (runId, eventIndex) {
        return notes.filter(function (n) {
          return n.runId === runId && n.eventIndex === eventIndex;
        });
      },

      getForRun: function (runId) {
        return notes.filter(function (n) { return n.runId === runId; });
      },

      getForTask: function (taskId, runIds) {
        var idSet = null;
        if (Array.isArray(runIds)) {
          idSet = Object.create(null);
          for (var i = 0; i < runIds.length; i++) idSet[runIds[i]] = true;
        }
        return notes.filter(function (n) {
          if (idSet && idSet[n.runId]) return true;
          return n.task && n.task === taskId;
        });
      },

      add: function (entry) {
        if (!isPlainObject(entry)) {
          throw new Error("Annotation entry must be a plain object.");
        }
        var now = new Date().toISOString();
        var clean = sanitizeNote({
          id: createNoteId(),
          runId: entry.runId,
          task: entry.task || "",
          condition: entry.condition || "",
          eventIndex: entry.eventIndex,
          eventKind: entry.eventKind || "",
          eventHash: entry.eventHash || "",
          label: entry.label || "",
          text: entry.text || "",
          createdAt: now,
          updatedAt: now
        });
        if (!clean) {
          throw new Error("Note requires runId, zero-based eventIndex, and non-empty text.");
        }
        notes.push(clean);
        save();
        return clean;
      },

      update: function (id, patch) {
        if (!isPlainObject(patch)) {
          throw new Error("Update patch must be a plain object.");
        }
        for (var i = 0; i < notes.length; i++) {
          if (notes[i].id === id) {
            var nextText = typeof patch.text === "string" ? patch.text.trim() : notes[i].text;
            if (!nextText) throw new Error("Note text cannot be empty.");
            notes[i].text = nextText.slice(0, 4000);
            if (typeof patch.label === "string") {
              notes[i].label = patch.label.trim().slice(0, 48);
            }
            notes[i].updatedAt = new Date().toISOString();
            save();
            return notes[i];
          }
        }
        return null;
      },

      remove: function (id) {
        var before = notes.length;
        notes = notes.filter(function (n) { return n.id !== id; });
        if (notes.length !== before) {
          save();
          return true;
        }
        return false;
      },

      clearAll: function () {
        notes = [];
        save();
      },

      buildExportPayload: function (datasetModel) {
        return {
          schema: "distill-viewer-notes-v2",
          exportedAt: new Date().toISOString(),
          dataset: datasetModel ? {
            title: datasetModel.title,
            version: datasetModel.version,
            model: datasetModel.model,
            fingerprint: datasetModel.fingerprint
          } : null,
          count: notes.length,
          notes: this.getAll()
        };
      },

      importPayload: function (rawData, mode) {
        var arr = extractNoteArray(rawData);
        if (!arr) {
          throw new Error("Expected a JSON object with a 'notes' array (or an array of note objects).");
        }

        var parsed = [];
        var seenImportIds = Object.create(null);
        var skipped = 0;
        for (var i = 0; i < arr.length; i++) {
          var clean = sanitizeNote(arr[i]);
          if (clean && !seenImportIds[clean.id]) {
            seenImportIds[clean.id] = true;
            parsed.push(clean);
          } else {
            skipped++;
          }
        }

        if (arr.length > 0 && parsed.length === 0) {
          throw new Error("None of the " + arr.length + " entries were valid note objects (requires runId, integer eventIndex >= 0, and non-empty text).");
        }

        if (mode === "replace") {
          notes = parsed;
          save();
          return { added: parsed.length, updated: 0, skipped: skipped, total: notes.length };
        }

        var byId = Object.create(null);
        var bySig = Object.create(null);
        for (var j = 0; j < notes.length; j++) {
          byId[notes[j].id] = j;
          bySig[notes[j].runId + "\u001f" + notes[j].eventIndex + "\u001f" + notes[j].text] = j;
        }

        var added = 0;
        var updated = 0;
        for (var k = 0; k < parsed.length; k++) {
          var item = parsed[k];
          var sig = item.runId + "\u001f" + item.eventIndex + "\u001f" + item.text;
          if (byId[item.id] !== undefined) {
            notes[byId[item.id]] = item;
            updated++;
          } else if (bySig[sig] !== undefined) {
            notes[bySig[sig]].label = item.label || notes[bySig[sig]].label;
            notes[bySig[sig]].eventHash = item.eventHash || notes[bySig[sig]].eventHash;
            updated++;
          } else {
            notes.push(item);
            byId[item.id] = notes.length - 1;
            bySig[sig] = notes.length - 1;
            added++;
          }
        }
        save();
        return { added: added, updated: updated, skipped: skipped, total: notes.length };
      }
    };
  }

  global.DistillNotes = {
    NOTE_PRESETS: NOTE_PRESETS,
    sanitizeNote: sanitizeNote,
    createStore: createStore
  };
})(window);
