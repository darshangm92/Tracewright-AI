// EXP-06 Requirements traceability matrix as `.csv` (the full matrix) and `.md` (list form). Pure module.
import { traceability } from '../criteria.js';
import { toCsvText } from './csv.js';
import { mdCell } from './md.js';

/**
 * EXP-06 / plan assumption 16 CSV: AC ID, Criterion, Status, Covered by, then one column per case with "X".
 * @param {{id:string, text:string}[]} criteria
 * @param {{id:string, acceptanceCriteria?:string[]}[]} cases
 */
export function rtmToCsv(criteria, cases) {
  const t = traceability(criteria, cases);
  const ids = (cases || []).map((c) => c.id);
  const header = ['AC ID', 'Criterion', 'Status', 'Covered by', ...ids];
  const rows = t.rows.map((r) => [r.id, r.text, r.covered ? 'Covered' : 'Not covered', r.cases.join(', '), ...ids.map((id) => (r.cases.includes(id) ? 'X' : ''))]);
  return toCsvText(header, rows);
}

/**
 * EXP-06 / EXP-04 Markdown list form: criterion, cases that cover it, status. Uncovered criteria say "Not covered" in
 * bold, so the status never depends on color.
 * @param {{id:string, text:string}[]} criteria
 * @param {{id:string, acceptanceCriteria?:string[]}[]} cases
 * @param {{heading?:string}} [opts]
 */
export function rtmToMarkdownLines(criteria, cases, opts = {}) {
  const t = traceability(criteria, cases);
  const out = [];
  if (opts.heading) out.push(opts.heading, '');
  const covered = t.rows.length - t.uncovered.length;
  out.push(`${covered} of ${t.rows.length} criteria covered.`, '');
  out.push('| Criterion | Text | Covered by | Status |', '|---|---|---|---|');
  for (const r of t.rows) out.push(`| ${mdCell(r.id)} | ${mdCell(r.text)} | ${mdCell(r.cases.join(', '))} | ${r.covered ? 'Covered' : '**Not covered**'} |`);
  out.push('');
  return out;
}

/** EXP-06 Standalone `.md` file. */
export function rtmToMarkdown(criteria, cases, title = 'Requirements traceability') {
  return rtmToMarkdownLines(criteria, cases, { heading: `# ${title}` }).join('\n');
}
