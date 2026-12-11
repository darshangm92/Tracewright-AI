// REC-13 interactions (hover, drag, upload, date pickers) and REC-14 grid edits, SF-06 CPQ named steps and line
// editor snapshot, SF-07 Revenue Cloud line editor. DOM reading is kept thin; the decisions are pure functions that
// take plain data, so they are unit-tested in Node. Every selector comes from `sfConfig` (owner decision 20: starting
// values, NOT YET CONFIRMED).
//
// Dual script: no import/export. Runs as a classic content script and as an ES module (shared/dual.js).
(function (root) {
  'use strict';
  const TW = (root.TW = root.TW || {});

  /** REC-13 hover: rest time, the window for a popup to appear, the popup roles. */
  const HOVER_REST_MS = 600;
  const HOVER_POPUP_MS = 1000;
  const POPUP_ROLES = ['menu', 'tooltip', 'dialog'];
  /** REC-13 pointer drag: minimum movement in CSS pixels. */
  const DRAG_MIN_PX = 30;
  const CELL_TEXT_MAX = 120;

  const lower = (s) => String(s == null ? '' : s).trim().toLowerCase();
  function clean(s, max) {
    const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    const m = max || CELL_TEXT_MAX;
    return t.length > m ? t.slice(0, m) : t;
  }

  function safeMatches(el, sel) {
    try { return !!(el && el.matches && el.matches(sel)); } catch { return false; }
  }
  function matchesAny(el, sels) {
    return (sels || []).some((s) => safeMatches(el, s));
  }
  function safeAll(node, sel) {
    try { return node && node.querySelectorAll ? Array.from(node.querySelectorAll(sel)) : []; } catch { return []; }
  }

  /** Nearest ancestor-or-self matching any selector, crossing shadow boundaries. */
  function closestAny(el, sels) {
    let node = el;
    while (node) {
      if (node.nodeType === 1 && matchesAny(node, sels)) return node;
      if (node.parentElement) node = node.parentElement;
      else {
        const r = node.getRootNode && node.getRootNode();
        node = r && r.host ? r.host : null;
      }
    }
    return null;
  }

  function textOf(el) {
    if (!el) return '';
    return clean(el.innerText != null ? el.innerText : el.textContent);
  }

  // ------------------------------------------------------------------ pure decisions

  /**
   * REC-14 Pick the row key and label from a row's cells (plain data). The key is the first cell whose column
   * (header text or field) is listed in `rowKeyColumns`, in list order; else `aria-rowindex`.
   * @param {{header:string, field:string, text:string}[]} cells
   * @param {string|null} ariaRowIndex
   * @param {{rowKeyColumns:string[], rowLabelColumns:string[]}} gridCfg
   * @returns {{rowKey:string, rowKeyFrom:'column'|'aria-rowindex'|'', rowKeyColumn:string, rowLabel:string}}
   */
  function chooseRowKey(cells, ariaRowIndex, gridCfg) {
    const find = (names) => {
      for (const n of names || []) {
        const c = cells.find((x) => x.text && (lower(x.header) === lower(n) || lower(x.field) === lower(n)));
        if (c) return { cell: c, column: n };
      }
      return null;
    };
    const key = find(gridCfg.rowKeyColumns);
    const label = find(gridCfg.rowLabelColumns);
    if (key) {
      return { rowKey: key.cell.text, rowKeyFrom: 'column', rowKeyColumn: key.cell.header || key.cell.field, rowLabel: label && label.cell !== key.cell ? label.cell.text : '' };
    }
    if (label) {
      return { rowKey: label.cell.text, rowKeyFrom: 'column', rowKeyColumn: label.cell.header || label.cell.field, rowLabel: '' };
    }
    if (ariaRowIndex) return { rowKey: `row ${ariaRowIndex}`, rowKeyFrom: 'aria-rowindex', rowKeyColumn: '', rowLabel: '' };
    return { rowKey: '', rowKeyFrom: '', rowKeyColumn: '', rowLabel: '' };
  }

  /**
   * SF-06 The CPQ named action a clicked control stands for, by exact name (case-insensitive) or configured selector.
   * An action limited to some screens only matches there.
   * @param {string} name accessible name of the clicked control
   * @param {(sel:string)=>boolean} matches selector test on the control
   * @param {string} screen current screen ('' for the line editor)
   * @param {{actions:{name:string, labels:string[], selectors:string[], screens?:string[]}[]}} cpqCfg
   */
  function matchCpqAction(name, matches, screen, cpqCfg) {
    const n = lower(name);
    for (const a of (cpqCfg && cpqCfg.actions) || []) {
      if (a.screens && a.screens.length && !a.screens.includes(screen)) continue;
      if ((a.selectors || []).some((s) => { try { return matches(s); } catch { return false; } })) return a.name;
      if (n && (a.labels || []).some((l) => lower(l) === n)) return a.name;
    }
    return '';
  }

  /** SF-06 Columns of a line editor snapshot that hold a quantity or a price (by header or field, case-insensitive). */
  function classifyColumns(columns, cpqCfg) {
    const has = (list, c) => (list || []).some((x) => lower(x) === lower(c.header) || (c.field && lower(x) === lower(c.field)));
    return columns.map((c) => ({ ...c, quantity: has(cpqCfg.quantityColumns, c), price: has(cpqCfg.priceColumns, c) }));
  }

  /** REC-13 Is a value a hover popup role? */
  function isPopupRole(role) {
    return POPUP_ROLES.includes(lower(role));
  }

  /** REC-13 Pointer drag distance. */
  function distance(a, b) {
    return Math.hypot((b.x || 0) - (a.x || 0), (b.y || 0) - (a.y || 0));
  }

  /** REC-14 Value of a grid control or cell, as recorded: checkboxes are "checked" / "unchecked". */
  function controlValue(el) {
    if (!el) return '';
    const tag = (el.tagName || '').toLowerCase();
    const type = lower(el.type);
    if (tag === 'input' && (type === 'checkbox' || type === 'radio')) return el.checked ? 'checked' : 'unchecked';
    if (el.getAttribute && el.getAttribute('aria-checked') != null) return el.getAttribute('aria-checked') === 'true' ? 'checked' : 'unchecked';
    if (tag === 'select') return clean(Array.from(el.selectedOptions || []).map((o) => o.textContent).join(', '));
    if ('value' in el && (tag === 'input' || tag === 'textarea')) return String(el.value);
    if (el.isContentEditable) return clean(el.innerText);
    return textOf(el);
  }

  // ------------------------------------------------------------------ DOM reading

  /** REC-13 / A15 The date picker container around an element, or null. */
  function datePickerOf(el, cfg) {
    const dp = (cfg && cfg.datePicker) || {};
    return closestAny(el, dp.containers || []);
  }

  /**
   * REC-13 Does a changed input belong to the same date field as a picker? True when the nearest field wrapper
   * (`datePicker.fields`) around the input also holds the picker.
   */
  function sameDateField(input, picker, cfg) {
    if (!input || !picker) return false;
    const dp = (cfg && cfg.datePicker) || {};
    for (const sel of dp.fields || []) {
      const f = closestAny(input, [sel]);
      if (f && (f.contains(picker) || (picker.getRootNode && picker.getRootNode().host && f.contains(picker.getRootNode().host)))) return true;
    }
    return false;
  }

  /** REC-14 The grid an element is in (crossing shadow roots), or null. Date pickers are not grids. */
  function gridOf(el, cfg) {
    if (datePickerOf(el, cfg)) return null;
    return closestAny(el, ((cfg && cfg.grid) || {}).roots || []);
  }

  function cellsOfRow(row, g) {
    // Direct cells of this row (not of a nested grid).
    const all = [];
    for (const sel of g.cells || []) for (const c of safeAll(row, sel)) if (!all.includes(c)) all.push(c);
    return all.filter((c) => !all.some((o) => o !== c && o.contains(c))).sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
  }

  function headerCells(grid, g) {
    const out = [];
    for (const sel of g.headers || []) for (const h of safeAll(grid, sel)) if (!out.includes(h)) out.push(h);
    return out.sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
  }

  /** Header text without sort hints and hidden helper text. */
  function headerText(h) {
    if (!h) return '';
    const al = h.getAttribute && h.getAttribute('aria-label');
    const t = textOf(h).replace(/^sort by:?\s*/i, '').replace(/\s*(sorted (ascending|descending)|click to sort.*)$/i, '');
    return clean(t || al || '');
  }

  /** The header for a cell: same `field`, same `aria-colindex`, else the same position. */
  function headerFor(cell, row, grid, g) {
    const attr = g.columnFieldAttr || 'field';
    const heads = headerCells(grid, g);
    const field = cell.getAttribute(attr) || '';
    if (field) {
      const h = heads.find((x) => x.getAttribute(attr) === field);
      if (h) return { header: headerText(h), field };
    }
    const ci = cell.getAttribute('aria-colindex');
    if (ci) {
      const h = heads.find((x) => x.getAttribute('aria-colindex') === ci);
      if (h) return { header: headerText(h), field };
    }
    const idx = cellsOfRow(row, g).indexOf(cell);
    const headRow = heads.length ? closestAny(heads[0], g.rows || []) : null;
    const rowHeads = headRow ? heads.filter((x) => closestAny(x, g.rows || []) === headRow) : heads;
    return { header: idx >= 0 && rowHeads[idx] ? headerText(rowHeads[idx]) : '', field };
  }

  /**
   * REC-14 Where an element sits in a grid: row key and label, column header and field. Null when it is not inside a
   * grid row (for example the grid's own header or toolbar).
   * @returns {null|{grid:Element, gridName:string, row:Element, cell:Element|null, column:string, columnField:string,
   *   rowKey:string, rowKeyFrom:string, rowKeyColumn:string, rowLabel:string, isHeaderRow:boolean}}
   */
  function gridCellInfo(el, cfg) {
    const g = (cfg && cfg.grid) || {};
    const grid = gridOf(el, cfg);
    if (!grid) return null;
    const row = closestAny(el, g.rows || []);
    if (!row || !grid.contains(row)) return { grid, gridName: gridName(grid), row: null, cell: null, column: '', columnField: '', rowKey: '', rowKeyFrom: '', rowKeyColumn: '', rowLabel: '', isHeaderRow: false };
    const isHeaderRow = headerCells(grid, g).some((h) => row.contains(h));
    const cells = cellsOfRow(row, g);
    const attr = g.columnFieldAttr || 'field';
    const fieldCell = closestAny(el, [`[${attr}]`]);
    const cell = cells.find((c) => c === el || c.contains(el)) || (fieldCell && row.contains(fieldCell) ? fieldCell : null);
    const col = cell ? headerFor(cell, row, grid, g) : { header: '', field: '' };
    const plain = cells.map((c) => {
      const hf = headerFor(c, row, grid, g);
      return { header: hf.header, field: hf.field, text: textOf(c) };
    });
    const key = chooseRowKey(plain, row.getAttribute('aria-rowindex'), g);
    return {
      grid, gridName: gridName(grid), row, cell,
      column: col.header, columnField: col.field || (fieldCell ? fieldCell.getAttribute(attr) || '' : ''),
      ...key, isHeaderRow,
    };
  }

  function gridName(grid) {
    const al = grid.getAttribute && grid.getAttribute('aria-label');
    if (al) return clean(al);
    const lb = grid.getAttribute && grid.getAttribute('aria-labelledby');
    if (lb && grid.getRootNode) {
      const r = grid.getRootNode();
      const n = r.getElementById ? r.getElementById(lb.split(/\s+/)[0]) : null;
      if (n) return textOf(n);
    }
    return '';
  }

  /** REC-14 Is this control a grid inline-edit trigger (the pencil button of a datatable cell)? */
  function isEditTrigger(el, cfg) {
    return matchesAny(el, ((cfg && cfg.grid) || {}).editTriggers || []);
  }

  /** REC-13 Is an element a hover candidate: it, or its interactive ancestor, has aria-haspopup, aria-expanded or title. */
  function hoverCandidate(el) {
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 4; n = n.parentElement, i++) {
      if (n.hasAttribute('aria-haspopup') || n.hasAttribute('aria-expanded') || n.hasAttribute('title')) return n;
    }
    return null;
  }

  /** REC-13 Visible popups (menu, tooltip, dialog) in the given roots. */
  function visiblePopups(roots, isVisible, ownHost) {
    const out = [];
    for (const r of roots) {
      for (const n of safeAll(r, POPUP_ROLES.map((x) => `[role="${x}"]`).join(','))) {
        if (n.id === 'auraError' || (ownHost && ownHost(n)) || !isVisible(n)) continue;
        out.push(n);
      }
    }
    return out;
  }

  /** SF-06 Is this frame the CPQ Quote Line Editor (URL or Visualforce host marker)? */
  function isCpqFrame(loc, cfg) {
    const pages = (cfg && cfg.cpqLineEditorPages) || [];
    const m = /^\/apex\/([^/?#]+)/i.exec(loc.pathname || '');
    if (m && pages.some((p) => lower(p) === lower(m[1]))) return true;
    const marker = cfg && cfg.cpqHostMarker;
    return !!(marker && lower(loc.host).includes(lower(marker)));
  }

  /** SF-06 The CPQ screen currently shown: the first screen whose marker is visible, else '' (the line editor). */
  function cpqScreen(roots, cfg, isVisible) {
    const screens = (cfg && cfg.cpq && cfg.cpq.screens) || {};
    for (const [name, markers] of Object.entries(screens)) {
      for (const r of roots) for (const sel of markers) if (safeAll(r, sel).some((n) => isVisible(n))) return name;
    }
    return '';
  }

  /**
   * SF-06 / SF-07 Line editor snapshot: visible columns and, per line, the row key and label, quantity and price
   * fields. Lines are capped (`cpq.maxLines`).
   * @returns {null|{name:string, columns:{header:string, field:string, quantity:boolean, price:boolean}[],
   *   lines:{rowKey:string, rowLabel:string, quantity:string, prices:Record<string,string>}[], truncated:boolean}}
   */
  function lineSnapshot(grid, cfg, isVisible) {
    const g = (cfg && cfg.grid) || {};
    const cpq = (cfg && cfg.cpq) || {};
    const heads = headerCells(grid, g).filter((h) => isVisible(h));
    const attr = g.columnFieldAttr || 'field';
    const columns = classifyColumns(heads.map((h) => ({ header: headerText(h), field: h.getAttribute(attr) || '' })).filter((c) => c.header || c.field), cpq);
    const rows = [];
    for (const sel of g.rows || []) for (const r of safeAll(grid, sel)) if (!rows.includes(r)) rows.push(r);
    const dataRows = rows.filter((r) => isVisible(r) && !heads.some((h) => r.contains(h)));
    const max = cpq.maxLines || 50;
    const lines = [];
    for (const row of dataRows.slice(0, max)) {
      const cells = cellsOfRow(row, g);
      const plain = cells.map((c) => {
        const hf = headerFor(c, row, grid, g);
        const ctl = c.querySelector && c.querySelector('input,select,textarea');
        return { header: hf.header, field: hf.field, text: ctl ? controlValue(ctl) : textOf(c) };
      });
      const key = chooseRowKey(plain, row.getAttribute('aria-rowindex'), g);
      const line = { rowKey: key.rowKey, rowLabel: key.rowLabel, quantity: '', prices: {} };
      for (const p of plain) {
        const col = columns.find((c) => (p.field && c.field === p.field) || (p.header && c.header === p.header));
        if (!col) continue;
        if (col.quantity) line.quantity = p.text;
        else if (col.price) line.prices[col.header || col.field] = p.text;
      }
      lines.push(line);
    }
    return { name: gridName(grid), columns, lines, truncated: dataRows.length > max };
  }

  /** SF-07 A Revenue Cloud line editor grid on the page: visible, and not inside a related-list container. */
  function revenueCloudGrid(roots, cfg, isVisible) {
    const rc = (cfg && cfg.revenueCloud) || {};
    for (const r of roots) {
      for (const sel of rc.lineEditor || []) {
        for (const g of safeAll(r, sel)) {
          if (!isVisible(g) || closestAny(g, rc.notInside || []) || datePickerOf(g, cfg)) continue;
          return g;
        }
      }
    }
    return null;
  }

  /**
   * SF-06 The line editor grid in a CPQ frame: the first visible grid with `field` cells (the SBQQ API names), else
   * the first visible grid.
   */
  function lineEditorGrid(roots, cfg, isVisible) {
    const g = (cfg && cfg.grid) || {};
    const attr = g.columnFieldAttr || 'field';
    const grids = [];
    for (const r of roots) for (const sel of g.roots || []) for (const n of safeAll(r, sel)) if (!grids.includes(n) && isVisible(n) && !datePickerOf(n, cfg)) grids.push(n);
    return grids.find((n) => safeAll(n, `[${attr}]`).length) || grids[0] || null;
  }

  TW.interactions = {
    HOVER_REST_MS, HOVER_POPUP_MS, POPUP_ROLES, DRAG_MIN_PX,
    // pure
    chooseRowKey, matchCpqAction, classifyColumns, isPopupRole, distance, controlValue, clean,
    // DOM
    closestAny, datePickerOf, sameDateField, gridOf, gridCellInfo, isEditTrigger, hoverCandidate, visiblePopups,
    isCpqFrame, cpqScreen, lineSnapshot, revenueCloudGrid, lineEditorGrid,
  };
})(globalThis);
