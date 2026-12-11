// AUTO-04 / owner decision 32: data-driven scripts. Code decides which cases may share one parameterized test (the
// same normalized steps), and code checks the model's data file before it is accepted: provenance of every value, no
// case or row omitted, rows mapped to case IDs, expected results with their own row. Pure module.
import { parseDataFile } from './data-file.js';
import { missingCases } from './automation.js';

const PLACEHOLDER = /<[A-Z]+_\d+>|<MASKED>/g;

/** Test data values of a case ("Field = value" entries). */
function dataValues(c) {
  return (c.testData || []).map((t) => String(t).split('=').slice(1).join('=').trim()).filter((v) => v.length >= 2);
}

/**
 * Owner decision 32 A case's executable step structure: the step actions with its own test data values, masked
 * placeholders and numbers replaced, case and spacing ignored. Field labels and buttons stay, so two cases only match
 * when they do the same things in the same order.
 */
export function stepSignature(c) {
  const values = dataValues(c).sort((a, b) => b.length - a.length);
  return (c.steps || []).map((s) => {
    let a = String(s.action || '');
    for (const v of values) a = a.split(v).join('<v>');
    return a.replace(PLACEHOLDER, '<v>').replace(/\d+(?:[.,]\d+)*/g, '<n>').replace(/\s+/g, ' ').trim().toLowerCase();
  }).join(' | ');
}

/**
 * Owner decision 32 Groups of selected cases that may be consolidated: two or more cases with the same signature.
 * @param {any[]} cases the selected cases
 * @returns {{id:string, caseIds:string[]}[]}
 */
export function dataDrivenGroups(cases) {
  const by = new Map();
  for (const c of cases || []) {
    const sig = stepSignature(c);
    if (!sig) continue;
    if (!by.has(sig)) by.set(sig, []);
    by.get(sig).push(c.id);
  }
  return [...by.values()].filter((ids) => ids.length > 1).map((caseIds, i) => ({ id: `G${i + 1}`, caseIds }));
}

/** The data file's case ID column: "caseId", "case_id", "Case ID" and the like. */
export function caseIdColumn(columns) {
  return (columns || []).find((c) => /^case[\s_-]?id$/i.test(String(c).trim())) || '';
}

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Owner decision 32 Check a data-driven answer before it is accepted. Problems mean the consolidation falls back to
 * separate tests.
 * @param {{files:{path:string, role:string, content:string}[], groups:{id:string, caseIds:string[]}[],
 *          cases:any[], caseIds:string[], sourceText:string, caseText:(id:string)=>string, truncated?:boolean}} o
 *   `sourceText` is everything the model was given (the masked user message: recording, cases, context fields,
 *   reference); `caseText(id)` is one case's own text, for expected-result columns.
 * @returns {{ok:boolean, problems:string[], rows:number, consolidated:string[]}}
 */
export function validateDataDriven(o) {
  const problems = [];
  const dataFiles = (o.files || []).filter((f) => f.role === 'data');
  const groupOf = new Map();
  for (const g of o.groups || []) for (const id of g.caseIds) groupOf.set(id, g.id);
  const source = norm(o.sourceText);
  const consolidated = [];
  let rowCount = 0;
  for (const f of dataFiles) {
    const parsed = parseDataFile(f.content, f.path);
    if (parsed.error) { problems.push(`${f.path}: ${parsed.error}`); continue; }
    const idCol = caseIdColumn(parsed.columns);
    if (!idCol) { problems.push(`${f.path}: no caseId column, so the rows cannot be mapped to their cases.`); continue; }
    if (!parsed.rows.length) { problems.push(`${f.path}: no rows.`); continue; }
    const groupsHere = new Set();
    for (const [i, row] of parsed.rows.entries()) {
      rowCount++;
      const id = String(row[idCol] || '').trim().toUpperCase();
      const where = `${f.path} row ${i + 1}${id ? ` (${id})` : ''}`;
      if (!o.caseIds.includes(id)) { problems.push(`${where}: "${row[idCol]}" is not one of the selected cases.`); continue; }
      if (!groupOf.has(id)) { problems.push(`${where}: ${id} does not share its steps with another selected case, so it cannot be consolidated.`); continue; }
      groupsHere.add(groupOf.get(id));
      if (!consolidated.includes(id)) consolidated.push(id);
      for (const col of parsed.columns) {
        if (col === idCol) continue;
        const v = String(row[col] == null ? '' : row[col]).trim();
        if (!v || /^(true|false)$/i.test(v)) continue;
        if (/^expect/i.test(col)) {
          // Expected results stay with their own row: the value must come from that row's case.
          if (!norm(o.caseText(id)).includes(norm(v))) problems.push(`${where}: the expected value "${v}" in "${col}" is not in ${id}.`);
        } else if (!source.includes(norm(v))) {
          problems.push(`${where}: the value "${v}" in "${col}" is not in the recording, the test cases, the context or the reference script.`);
        }
      }
    }
    if (groupsHere.size > 1) problems.push(`${f.path}: rows from cases with different steps (${[...groupsHere].join(', ')}) share one data file.`);
  }
  // No case silently omitted: every selected case is a test or a data row. A cut-off answer is AUTO-09's job.
  const missing = o.truncated ? [] : missingCases(o.files || [], o.caseIds);
  if (missing.length) problems.push(`No test and no data row for ${missing.join(', ')}.`);
  return { ok: !problems.length, problems, rows: rowCount, consolidated };
}
