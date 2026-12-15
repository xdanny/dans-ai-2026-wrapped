/* ==========================================================================
   render.js — Pure safe DOM builders (zero innerHTML, untrusted-text safe)
   ========================================================================== */
(function (global) {
  "use strict";

  var Data = global.DistillData;
  var Notes = global.DistillNotes;

  var SQL_KEYWORDS = new Set([
    "SELECT", "FROM", "WHERE", "WITH", "AS", "JOIN", "LEFT", "RIGHT", "INNER",
    "OUTER", "CROSS", "ON", "GROUP", "BY", "ORDER", "HAVING", "LIMIT", "OFFSET",
    "UNION", "ALL", "DISTINCT", "CASE", "WHEN", "THEN", "ELSE", "END", "AND",
    "OR", "NOT", "IN", "IS", "NULL", "EXISTS", "BETWEEN", "LIKE", "OVER",
    "PARTITION", "ROW_NUMBER", "RANK", "DENSE_RANK", "COUNT", "SUM", "AVG",
    "MIN", "MAX", "COALESCE", "CAST", "INTEGER", "REAL", "TEXT", "DESC", "ASC",
    "CREATE", "TABLE", "PRIMARY", "KEY", "ROUND", "ABS", "IFNULL", "NULLIF"
  ]);

  function clear(node) {
    while (node && node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function el(tag, opts, children) {
    var node = document.createElement(tag);
    if (opts) {
      if (opts.className) node.className = opts.className;
      if (opts.id) node.id = opts.id;
      if (opts.text !== undefined && opts.text !== null) {
        node.textContent = String(opts.text);
      }
      if (opts.attrs) {
        var keys = Object.keys(opts.attrs);
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i];
          var v = opts.attrs[k];
          if (v !== undefined && v !== null && v !== false) {
            node.setAttribute(k, v === true ? "" : String(v));
          }
        }
      }
      if (opts.dataset) {
        var dkeys = Object.keys(opts.dataset);
        for (var j = 0; j < dkeys.length; j++) {
          node.dataset[dkeys[j]] = String(opts.dataset[dkeys[j]]);
        }
      }
      if (opts.style) {
        var skeys = Object.keys(opts.style);
        for (var s = 0; s < skeys.length; s++) {
          node.style[skeys[s]] = opts.style[skeys[s]];
        }
      }
      if (opts.on) {
        var okeys = Object.keys(opts.on);
        for (var o = 0; o < okeys.length; o++) {
          node.addEventListener(okeys[o], opts.on[okeys[o]]);
        }
      }
    }
    if (children !== undefined && children !== null) {
      appendChildren(node, children);
    }
    return node;
  }

  function appendChildren(parent, children) {
    if (Array.isArray(children)) {
      for (var i = 0; i < children.length; i++) {
        appendChildren(parent, children[i]);
      }
    } else if (children instanceof Node) {
      parent.appendChild(children);
    } else if (children !== null && children !== undefined && children !== false) {
      parent.appendChild(document.createTextNode(String(children)));
    }
  }

  function formatTimestamp(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    try {
      return d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch (_err) {
      return iso.slice(0, 16).replace("T", " ");
    }
  }

  function renderHighlightedText(text, query) {
    var frag = document.createDocumentFragment();
    var str = String(text || "");
    var q = (query || "").trim();
    if (!q) {
      frag.appendChild(document.createTextNode(str));
      return frag;
    }
    var lower = str.toLowerCase();
    var qLower = q.toLowerCase();
    var pos = 0;
    var idx = lower.indexOf(qLower, pos);
    while (idx !== -1) {
      if (idx > pos) {
        frag.appendChild(document.createTextNode(str.slice(pos, idx)));
      }
      frag.appendChild(el("mark", { className: "search-hit", text: str.slice(idx, idx + q.length) }));
      pos = idx + q.length;
      idx = lower.indexOf(qLower, pos);
    }
    if (pos < str.length) {
      frag.appendChild(document.createTextNode(str.slice(pos)));
    }
    return frag;
  }

  /* ------------------------------------------------------------------------
     Safe SQL Line Tokenizer (pure text nodes + styled spans)
     ------------------------------------------------------------------------ */
  function renderSqlLineTokens(line) {
    var frag = document.createDocumentFragment();
    var str = String(line || "");
    var re = /(--[^\n]*)|('(?:''|[^'])*')|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
    var last = 0;
    var m;
    while ((m = re.exec(str)) !== null) {
      if (m.index > last) {
        frag.appendChild(document.createTextNode(str.slice(last, m.index)));
      }
      if (m[1]) {
        frag.appendChild(el("span", { className: "tok-com", text: m[1] }));
      } else if (m[2]) {
        frag.appendChild(el("span", { className: "tok-str", text: m[2] }));
      } else if (m[3]) {
        frag.appendChild(el("span", { className: "tok-num", text: m[3] }));
      } else if (m[4]) {
        if (SQL_KEYWORDS.has(m[4].toUpperCase())) {
          frag.appendChild(el("span", { className: "tok-kw", text: m[4] }));
        } else {
          frag.appendChild(document.createTextNode(m[4]));
        }
      }
      last = re.lastIndex;
    }
    if (last < str.length) {
      frag.appendChild(document.createTextNode(str.slice(last)));
    }
    return frag;
  }

  function renderCodeLines(text, options) {
    options = options || {};
    var highlightSql = Boolean(options.highlightSql);
    var changedSet = options.changedLineNumbers || null;
    var changeClass = options.changeClass || "is-changed";
    var lines = text ? text.replace(/\r\n/g, "\n").split("\n") : [];

    if (!lines.length) {
      return el("div", { className: "code-block", text: "(empty)" });
    }

    var wrap = el("div", { className: "code-block code-lines" });
    for (var i = 0; i < lines.length; i++) {
      var lineNo = i + 1;
      var isChanged = changedSet && changedSet.has(lineNo);
      var row = el("div", {
        className: "code-line" + (isChanged ? " " + changeClass : "")
      }, [
        el("span", { className: "code-line-num", text: String(lineNo) }),
        el("span", { className: "code-line-sign", text: isChanged ? (changeClass === "is-add" ? "+" : changeClass === "is-del" ? "−" : "·") : " " }),
        el("span", {}, highlightSql ? renderSqlLineTokens(lines[i]) : lines[i])
      ]);
      wrap.appendChild(row);
    }
    return wrap;
  }

  function renderUnifiedDiff(leftStr, rightStr, options) {
    options = options || {};
    var highlightSql = Boolean(options.highlightSql);
    var ops = Data.computeLineDiff(leftStr, rightStr);
    var wrap = el("div", { className: "code-block code-lines" });
    if (!ops.length) {
      wrap.textContent = "(both empty)";
      return wrap;
    }
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      var cls = "code-line";
      var sign = " ";
      var num = "";
      if (op.type === "add") {
        cls += " is-add";
        sign = "+";
        num = String(op.rightLine);
      } else if (op.type === "del") {
        cls += " is-del";
        sign = "−";
        num = String(op.leftLine);
      } else {
        num = String(op.rightLine);
      }
      wrap.appendChild(el("div", { className: cls }, [
        el("span", { className: "code-line-num", text: num }),
        el("span", { className: "code-line-sign", text: sign }),
        el("span", {}, highlightSql ? renderSqlLineTokens(op.text) : op.text)
      ]));
    }
    return wrap;
  }

  /* ------------------------------------------------------------------------
     Safe Result Table Renderer
     ------------------------------------------------------------------------ */
  function renderResultTable(rows, columns, comparison) {
    if (!Array.isArray(rows)) {
      return el("div", { className: "muted-note", text: "No structured result rows recorded." });
    }
    if (rows.length === 0) {
      return el("div", { className: "table-scroll" }, [
        el("table", { className: "data-table" }, [
          columns && columns.length
            ? el("thead", {}, [
                el("tr", {}, columns.map(function (c) { return el("th", { text: c }); }))
              ])
            : null,
          el("tbody", {}, [
            el("tr", {}, [
              el("td", {
                attrs: { colspan: String(Math.max(1, (columns && columns.length) || 1)) },
                text: "(0 rows returned)"
              })
            ])
          ])
        ])
      ]);
    }

    var colCount = (columns && columns.length) || (Array.isArray(rows[0]) ? rows[0].length : 1);
    var headers = [];
    for (var c = 0; c < colCount; c++) {
      headers.push(columns && columns[c] !== undefined ? columns[c] : ("col_" + c));
    }

    var tbody = el("tbody");
    for (var r = 0; r < rows.length; r++) {
      var rowData = Array.isArray(rows[r]) ? rows[r] : [rows[r]];
      var status = comparison && comparison.rowStatuses ? comparison.rowStatuses[r] : null;
      var trClass = "";
      if (status) {
        trClass = status.match ? "row-match" : "row-mismatch";
      }
      var tr = el("tr", { className: trClass });
      for (var j = 0; j < colCount; j++) {
        var val = j < rowData.length ? Data.serializeCell(rowData[j]) : "";
        var isCellDiff = status && !status.match && status.cellDiffs && status.cellDiffs.indexOf(j) !== -1;
        var cellAttrs = {};
        if (isCellDiff && status.expectedHint && j < status.expectedHint.length) {
          cellAttrs.title = "Expected: " + Data.serializeCell(status.expectedHint[j]);
        }
        tr.appendChild(el("td", {
          className: isCellDiff ? "cell-mismatch" : "",
          text: val,
          attrs: cellAttrs
        }));
      }
      tbody.appendChild(tr);
    }

    return el("div", { className: "table-scroll" }, [
      el("table", { className: "data-table" }, [
        el("thead", {}, [
          el("tr", {}, headers.map(function (h) { return el("th", { text: h }); }))
        ]),
        tbody
      ])
    ]);
  }

  /* ------------------------------------------------------------------------
     Safe Pure-DOM Markdown Renderer (for Skill, Reviewed Skill, Control Tips)
     ------------------------------------------------------------------------ */
  function renderInlineMarkdown(text, query) {
    var frag = document.createDocumentFragment();
    var str = String(text || "");
    var re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)/g;
    var last = 0;
    var m;
    while ((m = re.exec(str)) !== null) {
      if (m.index > last) {
        frag.appendChild(renderHighlightedText(str.slice(last, m.index), query));
      }
      if (m[1]) {
        frag.appendChild(el("code", {}, renderHighlightedText(m[1].slice(1, -1), query)));
      } else if (m[2]) {
        frag.appendChild(el("strong", {}, renderHighlightedText(m[2].slice(2, -2), query)));
      } else if (m[3]) {
        frag.appendChild(el("em", {}, renderHighlightedText(m[3].slice(1, -1), query)));
      }
      last = re.lastIndex;
    }
    if (last < str.length) {
      frag.appendChild(renderHighlightedText(str.slice(last), query));
    }
    return frag;
  }

  function renderSafeMarkdown(md, searchQuery) {
    var container = el("div", { className: "skill-prose" });
    var text = String(md || "").replace(/\r\n/g, "\n");
    if (!text.trim()) {
      container.appendChild(el("p", { text: "No document text provided in this dataset." }));
      return container;
    }

    var lines = text.split("\n");
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];

      // Fenced code block
      if (/^```/.test(line.trim())) {
        var codeLines = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i].trim())) {
          codeLines.push(lines[i]);
          i++;
        }
        i++; // skip closing fence
        container.appendChild(el("pre", {}, [
          el("code", {}, renderHighlightedText(codeLines.join("\n"), searchQuery))
        ]));
        continue;
      }

      // Blank line
      if (!line.trim()) {
        i++;
        continue;
      }

      // Headings
      var hMatch = /^(#{1,4})\s+(.+)$/.exec(line);
      if (hMatch) {
        var level = hMatch[1].length;
        container.appendChild(el("h" + level, {}, renderInlineMarkdown(hMatch[2], searchQuery)));
        i++;
        continue;
      }

      // Blockquote
      if (/^>\s?/.test(line)) {
        var quoteLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^>\s?/, ""));
          i++;
        }
        container.appendChild(el("blockquote", {}, renderInlineMarkdown(quoteLines.join(" "), searchQuery)));
        continue;
      }

      // Unordered list
      if (/^\s*[-*]\s+/.test(line)) {
        var ul = el("ul");
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          var itemText = lines[i].replace(/^\s*[-*]\s+/, "");
          ul.appendChild(el("li", {}, renderInlineMarkdown(itemText, searchQuery)));
          i++;
        }
        container.appendChild(ul);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        var ol = el("ol");
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          var oText = lines[i].replace(/^\s*\d+\.\s+/, "");
          ol.appendChild(el("li", {}, renderInlineMarkdown(oText, searchQuery)));
          i++;
        }
        container.appendChild(ol);
        continue;
      }

      // Paragraph
      var paraLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^```/.test(lines[i].trim()) &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^>\s?/.test(lines[i]) &&
        !/^\s*[-*]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        paraLines.push(lines[i]);
        i++;
      }
      container.appendChild(el("p", {}, renderInlineMarkdown(paraLines.join(" "), searchQuery)));
    }

    return container;
  }

  /* ------------------------------------------------------------------------
     Sparkline Event Strip (Autopsy-inspired)
     ------------------------------------------------------------------------ */
  function shortKind(kind) {
    var k = String(kind || "ev").toLowerCase();
    if (k === "command") return "cmd";
    if (k === "result") return "res";
    if (k === "answer") return "ans";
    if (k === "procedure") return "proc";
    if (k === "check") return "chk";
    return k.slice(0, 6);
  }

  function renderSparklineCard(run, options) {
    options = options || {};
    var meta = Data.getConditionMeta(run.condition);
    var divIdx = options.divergenceIndex;
    var noteStore = options.noteStore;
    var onSelectEvent = options.onSelectEvent;

    var track = el("div", { className: "sparkline-track" });
    var events = run.events || [];

    if (!events.length) {
      track.appendChild(el("span", { className: "rail-counter", text: "No events recorded" }));
    } else {
      for (var i = 0; i < events.length; i++) {
        (function (ev) {
          var evNotes = noteStore ? noteStore.getForEvent(run.id, ev.index) : [];
          var kindClass = "kind-" + ev.kind.toLowerCase().replace(/[^a-z0-9_-]/g, "");
          var cls = "spark-pill " + kindClass;
          if (ev.kind === "check") {
            cls += run.passed ? " is-pass" : " is-fail";
          }
          if (ev.exit !== null && ev.exit !== 0) {
            cls += " is-fail";
          }
          if (divIdx !== null && divIdx !== undefined && ev.index === divIdx) {
            cls += " is-divergent";
          }
          var titleParts = ["Event #" + ev.index + " (" + ev.kind + ")"];
          if (ev.exit !== null) titleParts.push("exit " + ev.exit);
          if (evNotes.length) titleParts.push(evNotes.length + " note(s)");
          if (divIdx === ev.index) titleParts.push("first divergence");

          var pill = el("button", {
            className: cls,
            attrs: { type: "button", title: titleParts.join(" · ") },
            on: {
              click: function () {
                if (onSelectEvent) onSelectEvent(ev.index, run.id);
              }
            }
          }, [
            el("span", { text: "#" + ev.index + " " + shortKind(ev.kind) }),
            evNotes.length ? el("span", { className: "spark-note-dot", attrs: { "aria-hidden": "true" } }) : null
          ]);
          track.appendChild(pill);
        })(events[i]);
      }
    }

    return el("div", { className: "sparkline-card" }, [
      el("div", { className: "sparkline-head" }, [
        el("strong", { text: meta.label + " · " + run.id }),
        el("span", { className: "mono tabular", text: events.length + " events" })
      ]),
      track
    ]);
  }

  /* ------------------------------------------------------------------------
     Event Card with Expand/Collapse & Inline Turn-Aligned Note Composer
     ------------------------------------------------------------------------ */
  function shouldDefaultCollapse(ev) {
    if (!ev || !ev.text) return false;
    var lineCount = ev.text.split("\n").length;
    if (ev.kind === "task" && (lineCount > 6 || ev.text.length > 360)) return true;
    if (ev.kind === "command" && (lineCount > 6 || ev.text.length > 360)) return true;
    if (ev.kind === "procedure" && (lineCount > 7 || ev.text.length > 420)) return true;
    if (lineCount > 12 || ev.text.length > 720) return true;
    return false;
  }

  function renderEventCard(run, ev, options) {
    options = options || {};
    if (!ev) {
      return el("div", { className: "event-card is-empty" }, [
        el("span", { text: "No event at #" + options.expectedIndex + " (" + Data.getConditionMeta(run.condition).label + ")" })
      ]);
    }

    var noteStore = options.noteStore;
    var expandedKeys = options.expandedKeys;
    var expandAll = Boolean(options.expandAll);
    var activeEditor = options.activeEditor; // { runId, eventIndex, editingNoteId }
    var onToggleExpand = options.onToggleExpand;
    var onOpenEditor = options.onOpenEditor;
    var onCloseEditor = options.onCloseEditor;
    var onSaveNote = options.onSaveNote;
    var onDeleteNote = options.onDeleteNote;
    var highlighted = Boolean(options.highlighted);
    var searchQuery = options.searchQuery || "";

    var cardKey = run.id + "::" + ev.index;
    var longText = shouldDefaultCollapse(ev);
    var isExpanded = expandAll || !longText || (expandedKeys && expandedKeys.has(cardKey));
    var evNotes = noteStore ? noteStore.getForEvent(run.id, ev.index) : [];
    var isEditingHere = activeEditor && activeEditor.runId === run.id && activeEditor.eventIndex === ev.index;

    var kindSlug = ev.kind.toLowerCase().replace(/[^a-z0-9_-]/g, "");
    var meta = Data.getConditionMeta(run.condition);

    var headLeft = el("div", { className: "event-head-left" }, [
      el("span", { className: "event-index", text: "#" + ev.index }),
      el("span", { className: "event-kind kind-" + kindSlug, text: ev.kind }),
      ev.exit !== null
        ? el("span", {
            className: "exit-badge" + (ev.exit !== 0 ? " is-nonzero" : ""),
            text: "exit " + ev.exit
          })
        : null,
      el("span", { className: "event-cond-tag", text: meta.label })
    ]);

    var noteBtn = el("button", {
      className: "btn btn-quiet btn-xs",
      text: evNotes.length ? "+ Note (" + evNotes.length + ")" : "+ Note",
      attrs: {
        type: "button",
        "aria-label": "Add annotation to " + run.id + " event #" + ev.index
      },
      on: {
        click: function () {
          if (onOpenEditor) onOpenEditor(run, ev, null);
        }
      }
    });

    var isProse = ev.kind === "task" || ev.kind === "procedure" || ev.kind === "check";
    var bodyContent = ev.kind === "answer" && !searchQuery
      ? el("pre", { className: "event-text" + (!isExpanded ? " is-collapsed" : "") }, renderSqlLineTokens(ev.text))
      : el("pre", {
          className: "event-text" + (isProse ? " is-prose" : "") + (!isExpanded ? " is-collapsed" : "")
        }, renderHighlightedText(ev.text || "(empty)", searchQuery));

    var bodyWrap = el("div", { className: "event-body-wrap" }, [bodyContent]);

    if (longText && !expandAll) {
      var lineTotal = ev.text.split("\n").length;
      bodyWrap.appendChild(el("button", {
        className: "btn btn-quiet btn-xs event-expand-btn",
        text: isExpanded ? "Collapse" : "Expand " + ev.kind + " (" + lineTotal + " lines)",
        attrs: { type: "button", "aria-expanded": String(isExpanded) },
        on: {
          click: function () {
            if (onToggleExpand) onToggleExpand(cardKey);
          }
        }
      }));
    }

    var cardChildren = [
      el("div", { className: "event-card-head" }, [headLeft, noteBtn]),
      bodyWrap
    ];

    if (evNotes.length > 0 || isEditingHere) {
      var tray = el("div", { className: "event-notes-tray" });

      for (var n = 0; n < evNotes.length; n++) {
        (function (note) {
          if (isEditingHere && activeEditor.editingNoteId === note.id) {
            tray.appendChild(renderInlineNoteEditor(run, ev, note, onSaveNote, onCloseEditor));
            return;
          }
          tray.appendChild(el("div", { className: "note-item" }, [
            el("div", { className: "note-item-head" }, [
              el("div", { className: "note-item-meta" }, [
                el("strong", { text: "My note" }),
                note.label ? el("span", { className: "note-label-pill", text: note.label }) : null,
                el("span", { text: formatTimestamp(note.updatedAt) })
              ]),
              el("div", { className: "note-item-actions" }, [
                el("button", {
                  className: "btn btn-quiet btn-xs",
                  text: "Edit",
                  attrs: { type: "button" },
                  on: {
                    click: function () {
                      if (onOpenEditor) onOpenEditor(run, ev, note);
                    }
                  }
                }),
                el("button", {
                  className: "btn btn-quiet btn-xs",
                  text: "Delete",
                  attrs: { type: "button" },
                  on: {
                    click: function () {
                      if (onDeleteNote) onDeleteNote(note.id);
                    }
                  }
                })
              ])
            ]),
            el("p", { className: "note-item-body", text: note.text })
          ]));
        })(evNotes[n]);
      }

      if (isEditingHere && !activeEditor.editingNoteId) {
        tray.appendChild(renderInlineNoteEditor(run, ev, null, onSaveNote, onCloseEditor));
      }

      cardChildren.push(tray);
    }

    return el("article", {
      className: "event-card" + (highlighted ? " is-highlighted" : ""),
      dataset: { runId: run.id, eventIndex: String(ev.index) }
    }, cardChildren);
  }

  function renderInlineNoteEditor(run, ev, existingNote, onSaveNote, onCloseEditor) {
    var selectedLabel = existingNote ? existingNote.label : "";

    var labelInput = el("input", {
      className: "note-input",
      attrs: {
        type: "text",
        placeholder: "Optional label (or pick a chip above)",
        maxlength: "48",
        "aria-label": "Annotation label"
      },
      style: { padding: "5px 8px", width: "100%" }
    });
    labelInput.value = selectedLabel;

    var presetWrap = el("div", { className: "note-presets" });
    var chipButtons = [];

    function syncChips() {
      var cur = labelInput.value.trim();
      for (var i = 0; i < chipButtons.length; i++) {
        var b = chipButtons[i];
        b.setAttribute("aria-pressed", String(b.dataset.preset === cur));
      }
    }

    for (var p = 0; p < Notes.NOTE_PRESETS.length; p++) {
      (function (preset) {
        var btn = el("button", {
          className: "preset-chip",
          text: preset,
          dataset: { preset: preset },
          attrs: { type: "button", "aria-pressed": String(selectedLabel === preset) },
          on: {
            click: function () {
              labelInput.value = labelInput.value.trim() === preset ? "" : preset;
              syncChips();
            }
          }
        });
        chipButtons.push(btn);
        presetWrap.appendChild(btn);
      })(Notes.NOTE_PRESETS[p]);
    }
    labelInput.addEventListener("input", syncChips);

    var textarea = el("textarea", {
      className: "note-textarea",
      attrs: {
        placeholder: "Write an observation anchored to " + run.id + " event #" + ev.index + " (" + ev.kind + ")…",
        "aria-label": "Annotation text"
      }
    });
    textarea.value = existingNote ? existingNote.text : "";

    function handleSave() {
      var val = textarea.value.trim();
      if (!val) {
        textarea.focus();
        return;
      }
      if (onSaveNote) {
        onSaveNote({
          existingId: existingNote ? existingNote.id : null,
          runId: run.id,
          task: run.task,
          condition: run.condition,
          eventIndex: ev.index,
          eventKind: ev.kind,
          eventHash: ev.hash || "",
          label: labelInput.value.trim(),
          text: val
        });
      }
    }

    textarea.addEventListener("keydown", function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        handleSave();
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (onCloseEditor) onCloseEditor();
      }
    });

    // Focus textarea on next paint
    setTimeout(function () {
      textarea.focus();
    }, 10);

    return el("div", { className: "note-editor" }, [
      presetWrap,
      labelInput,
      textarea,
      el("div", { className: "note-editor-foot" }, [
        el("span", { className: "note-editor-hint", text: "Saved locally · Cmd/Ctrl+Enter to save" }),
        el("div", { className: "note-editor-buttons" }, [
          el("button", {
            className: "btn btn-quiet btn-xs",
            text: "Cancel",
            attrs: { type: "button" },
            on: { click: function () { if (onCloseEditor) onCloseEditor(); } }
          }),
          el("button", {
            className: "btn btn-primary btn-xs",
            text: existingNote ? "Update note" : "Save note",
            attrs: { type: "button" },
            on: { click: handleSave }
          })
        ])
      ])
    ]);
  }

  global.DistillRender = {
    clear: clear,
    el: el,
    formatTimestamp: formatTimestamp,
    renderHighlightedText: renderHighlightedText,
    renderSqlLineTokens: renderSqlLineTokens,
    renderCodeLines: renderCodeLines,
    renderUnifiedDiff: renderUnifiedDiff,
    renderResultTable: renderResultTable,
    renderSafeMarkdown: renderSafeMarkdown,
    renderSparklineCard: renderSparklineCard,
    renderEventCard: renderEventCard
  };
})(window);
