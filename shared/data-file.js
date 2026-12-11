// AUTO-04 Data files for data-driven scripts: read JSON or CSV, write CSV and JSON. Pure module.
// The CSV is read by test code (JUnit @CsvFileSource and the like), so cells are quoted but NOT prefixed with the
// EXP-01 / SEC-06 spreadsheet guard: a leading "=" or "-" is test data, and a prefix would change the value the test
// types (raised in the Phase 4 report).

const BOM = '﻿';

/** RFC 4180 CSV to rows of cells (quoted cells, doubled quotes, newlines inside quotes). */
export function parseCsv(text) {
  const s = String(text || '').replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false;
      else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}

const cellText = (v) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/**
 * AUTO-04 Read a data file the model wrote: a JSON array of objects (or {"rows": [...]}) or a CSV with a header row.
 * @param {string} content
 * @param {string} [path] decides the format by extension; otherwise by content
 * @returns {{format:'json'|'csv', columns:string[], rows:Record<string,string>[], error:string}}
 */
export function parseDataFile(content, path = '') {
  const text = String(content || '').trim();
  const isJson = /\.json$/i.test(path) || (!/\.csv$/i.test(path) && /^[[{]/.test(text));
  if (isJson) {
    let v;
    try { v = JSON.parse(text); } catch (e) { return { format: 'json', columns: [], rows: [], error: `The data file is not valid JSON: ${/** @type {Error} */ (e).message}` }; }
    const arr = Array.isArray(v) ? v : v && Array.isArray(v.rows) ? v.rows : null;
    if (!arr || !arr.every((r) => r && typeof r === 'object' && !Array.isArray(r))) {
      return { format: 'json', columns: [], rows: [], error: 'The data file is not an array of rows (objects).' };
    }
    const columns = [];
    for (const r of arr) for (const k of Object.keys(r)) if (!columns.includes(k)) columns.push(k);
    return { format: 'json', columns, rows: arr.map((r) => Object.fromEntries(columns.map((c) => [c, cellText(r[c])]))), error: '' };
  }
  const cells = parseCsv(text);
  if (!cells.length) return { format: 'csv', columns: [], rows: [], error: 'The data file is empty.' };
  const columns = cells[0].map((c) => c.trim());
  const rows = cells.slice(1).map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i] == null ? '' : r[i]])));
  return { format: 'csv', columns, rows, error: '' };
}

/** AUTO-04 Rows to CSV (every cell quoted, inner quotes doubled, CRLF, UTF-8 BOM, header first). */
export function rowsToCsv(columns, rows) {
  const q = (v) => `"${cellText(v).replace(/\r\n?/g, '\n').replace(/"/g, '""')}"`;
  return BOM + [columns.map(q).join(','), ...rows.map((r) => columns.map((c) => q(r[c])).join(','))].join('\r\n') + '\r\n';
}

/** AUTO-04 Rows to a JSON array (two-space indent), as Playwright TS/JS loops read it. */
export function rowsToJson(rows) {
  return JSON.stringify(rows, null, 2) + '\n';
}
