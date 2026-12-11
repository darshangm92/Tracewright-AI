// EXP-01 Generic CSV export with SEC-06 CSV injection protection. Pure module.

export const CSV_COLUMNS = [
  'ID', 'Title', 'Module', 'Salesforce Object', 'Type', 'Priority', 'Tags', 'Acceptance Criteria', 'Preconditions',
  'Data Setup', 'Test Data', 'Steps', 'Step Expected Results', 'Expected Result', 'Automation Candidate', 'Review Score',
];

const BOM = '﻿';
const CRLF = '\r\n';

/** SEC-06 / EXP-01 Prefix cells starting with = + - @ tab or CR with a single quote. */
export function guardCell(value) {
  const s = value == null ? '' : String(value);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

/**
 * EXP-01 Every cell quoted; inner quotes doubled; multi-line values kept inside the cell (LF). `exact` (owner
 * decision 44, importer files) skips the SEC-06 prefix and keeps the value as it is.
 */
export function csvCell(value, exact = false) {
  const s = (exact ? (value == null ? '' : String(value)) : guardCell(value)).replace(/\r\n?/g, '\n');
  return '"' + s.replace(/"/g, '""') + '"';
}

/**
 * Build CSV text from rows (arrays of cell values). Owner decisions 35 and 44: human-oriented exports are guarded;
 * machine and import input (`{exact: true}`) keeps exact values, with the same quoting and escaping.
 */
export function toCsvText(header, rows, opts = {}) {
  const exact = !!opts.exact;
  return BOM + [header, ...rows].map((r) => r.map((v) => csvCell(v, exact)).join(',')).join(CRLF) + CRLF;
}

const lines = (arr) => (arr || []).join('\n');
const numbered = (arr) => (arr || []).map((x, i) => `${i + 1}. ${x}`).join('\n');

/**
 * EXP-01 Test cases to the generic CSV layout.
 * @param {object[]} cases Appendix A.1 cases
 * @param {{scores?: Record<string, number>}} [extra] review scores by case id (Phase 4)
 */
export function testCasesToCsv(cases, extra = {}) {
  const scores = extra.scores || {};
  const rows = cases.map((c) => [
    c.id,
    c.title,
    c.module,
    c.sfObject,
    c.type,
    c.priority,
    (c.tags || []).join(', '),
    (c.acceptanceCriteria || []).join(', '),
    lines(c.preconditions),
    lines(c.dataSetup),
    lines(c.testData),
    numbered((c.steps || []).map((s) => s.action)),
    numbered((c.steps || []).map((s) => s.expected)),
    c.expectedResult,
    c.automationCandidate ? `${c.automationCandidate.value ? 'Yes' : 'No'}${c.automationCandidate.reason ? ' - ' + c.automationCandidate.reason : ''}` : '',
    scores[c.id] != null ? String(scores[c.id]) : '',
  ]);
  return toCsvText(CSV_COLUMNS, rows);
}
