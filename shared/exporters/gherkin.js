// EXP-05 Gherkin export: one `.feature` file per module (owner decision 24), Scenario Outline when a field repeats in
// the test data (owner decision 25). English keywords whatever the case language. Pure module.
import { slugPart } from './filenames.js';

const oneLine = (s) => String(s == null ? '' : s).replace(/\s*\r?\n\s*/g, ' ').trim();

/** Gherkin table cell: escape backslash, pipe and newline. */
export function tableCell(s) {
  return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '\\n');
}

/** EXP-05 Tag text: `@` + the value with spaces and `&` runs replaced by `-`, other unsafe characters removed. */
export function tag(value) {
  const t = String(value || '').trim().replace(/[\s&]+/g, '-').replace(/[^\w.\-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return t ? '@' + t : '';
}

/**
 * Split "Field = value" test data entries. Entries without " = " are kept as plain lines.
 * @returns {{pairs:{field:string, value:string}[], plain:string[]}}
 */
export function splitTestData(testData) {
  const pairs = [];
  const plain = [];
  for (const entry of testData || []) {
    const s = String(entry);
    const i = s.indexOf('=');
    if (i > 0 && s.slice(0, i).trim()) pairs.push({ field: s.slice(0, i).trim(), value: s.slice(i + 1).trim() });
    else if (s.trim()) plain.push(s.trim());
  }
  return { pairs, plain };
}

/**
 * Owner decision 25: the Examples of a case, when a field appears more than once in its test data.
 * Columns are the repeated fields (first-seen order); row i holds the i-th value of each (empty when missing).
 * @returns {{columns:string[], rows:string[][]}|null}
 */
export function outlineExamples(testData) {
  const { pairs } = splitTestData(testData);
  const values = new Map();
  for (const { field, value } of pairs) {
    if (!values.has(field)) values.set(field, []);
    values.get(field).push(value);
  }
  const columns = [...values.keys()].filter((f) => values.get(f).length > 1);
  if (!columns.length) return null;
  const n = Math.max(...columns.map((c) => values.get(c).length));
  const rows = [];
  for (let i = 0; i < n; i++) rows.push(columns.map((c) => values.get(c)[i] ?? ''));
  return { columns, rows };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Replace the first value of each outline column with its `<Field>` placeholder in a step text. Only whole tokens are
 * replaced: "10" is not replaced inside "WID-100".
 */
function parameterize(text, examples) {
  let s = String(text == null ? '' : text);
  if (!examples) return s;
  examples.columns.forEach((col, i) => {
    const first = examples.rows[0][i];
    if (first) s = s.replace(new RegExp(`(?<![\\w.])${escapeRe(first)}(?![\\w])`, 'g'), `<${col}>`);
  });
  return s;
}

/**
 * EXP-05 One scenario.
 * @param {object} c Appendix A.1 case
 * @returns {string[]} lines, indented for a Feature
 */
export function scenarioLines(c) {
  const examples = outlineExamples(c.testData);
  const out = [];
  const tags = [c.id, c.priority, c.type, ...(c.acceptanceCriteria || [])].map(tag).filter(Boolean);
  if (tags.length) out.push('  ' + tags.join(' '));
  out.push(`  ${examples ? 'Scenario Outline' : 'Scenario'}: ${oneLine(c.title)}`);

  let last = '';
  const step = (kw, text) => {
    const t = oneLine(text);
    if (!t) return;
    out.push(`    ${kw === last ? 'And' : kw} ${t}`);
    last = kw;
  };
  for (const p of c.preconditions || []) step('Given', p);
  for (const d of c.dataSetup || []) step('Given', d);

  const { pairs, plain } = splitTestData(c.testData);
  if (pairs.length || plain.length) {
    const repeated = new Set(examples ? examples.columns : []);
    const rows = [];
    const done = new Set();
    for (const { field, value } of pairs) {
      if (repeated.has(field)) {
        if (done.has(field)) continue;
        done.add(field);
        rows.push([field, `<${field}>`]);
      } else rows.push([field, value]);
    }
    for (const p of plain) rows.push([p, '']);
    out.push(`    ${last === 'Given' ? 'And' : 'Given'} the test data:`);
    last = 'Given';
    out.push('      | Field | Value |');
    for (const [f, v] of rows) out.push(`      | ${tableCell(f)} | ${tableCell(v)} |`);
  }

  for (const s of c.steps || []) {
    step('When', parameterize(s.action, examples));
    step('Then', parameterize(s.expected, examples));
  }
  step('Then', parameterize(c.expectedResult, examples));

  if (examples) {
    out.push('', '    Examples:');
    out.push('      | ' + examples.columns.map(tableCell).join(' | ') + ' |');
    for (const r of examples.rows) out.push('      | ' + r.map(tableCell).join(' | ') + ' |');
  }
  return out;
}

/**
 * EXP-05 / owner decision 24 One feature file per module, in the order modules first appear.
 * @param {object[]} cases
 * @returns {{module:string, filename:string, text:string}[]}
 */
export function testCasesToGherkin(cases) {
  const modules = new Map();
  for (const c of cases || []) {
    const m = oneLine(c.module) || 'General';
    if (!modules.has(m)) modules.set(m, []);
    modules.get(m).push(c);
  }
  const used = new Set();
  const files = [];
  for (const [module, list] of modules) {
    const base = slugPart(module) || 'feature';
    let filename = `${base}.feature`;
    for (let i = 2; used.has(filename); i++) filename = `${base}-${i}.feature`;
    used.add(filename);
    const lines = [`Feature: ${module}`];
    for (const c of list) lines.push('', ...scenarioLines(c));
    files.push({ module, filename, text: lines.join('\n') + '\n' });
  }
  return files;
}

/** EXP-05 `.txt` form: every feature file, each under a `# <filename>` comment line. */
export function gherkinToText(files) {
  return files.map((f) => `# ${f.filename}\n${f.text}`).join('\n');
}
