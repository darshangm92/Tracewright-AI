// GEN-07 inline edit and GEN-08 diff: case <-> form values, validation, re-masking, field-by-field comparison.
// Pure module (panel and worker). Owner decision 11: stored cases stay masked; the editor may show original values.
import { validate, TEST_CASE_SCHEMA } from './schema.js';
import { normalizeTestCase } from './testcases.js';
import { masking } from './dual.js';

const lines = (t) => String(t || '').split('\n').map((x) => x.trim()).filter(Boolean);
const commaList = (t) => String(t || '').split(',').map((x) => x.trim()).filter(Boolean);

/**
 * GEN-07 A case as editable form values: lists one per line, tags and criteria comma-separated, steps as rows.
 * @param {any} c Appendix A.1 case
 */
export function caseToForm(c) {
  return {
    title: c.title || '',
    type: c.type || 'Functional',
    priority: c.priority || 'Medium',
    module: c.module || '',
    sfObject: c.sfObject || '',
    tags: (c.tags || []).join(', '),
    acceptanceCriteria: (c.acceptanceCriteria || []).join(', '),
    userContext: c.userContext || '',
    preconditions: (c.preconditions || []).join('\n'),
    dataSetup: (c.dataSetup || []).join('\n'),
    testData: (c.testData || []).join('\n'),
    steps: (c.steps || []).map((s) => ({ action: s.action || '', expected: s.expected || '' })),
    expectedResult: c.expectedResult || '',
    automationCandidate: !!(c.automationCandidate && c.automationCandidate.value),
    automationReason: (c.automationCandidate && c.automationCandidate.reason) || '',
  };
}

/**
 * GEN-07 Form values back to a case. The id never changes; steps are renumbered; empty step rows are dropped;
 * the case is marked `edited`. Fields the form does not hold (manual) are kept.
 * @param {ReturnType<typeof caseToForm>} f
 * @param {any} original
 */
export function formToCase(f, original) {
  const c = normalizeTestCase({
    ...original,
    title: f.title,
    type: f.type,
    priority: f.priority,
    module: f.module,
    sfObject: f.sfObject,
    tags: commaList(f.tags),
    acceptanceCriteria: commaList(f.acceptanceCriteria).map((x) => x.toUpperCase()),
    userContext: f.userContext,
    preconditions: lines(f.preconditions),
    dataSetup: lines(f.dataSetup),
    testData: lines(f.testData),
    steps: (f.steps || []).filter((s) => String(s.action || '').trim() || String(s.expected || '').trim())
      .map((s, i) => ({ step: i + 1, action: String(s.action || '').trim(), expected: String(s.expected || '').trim() })),
    expectedResult: f.expectedResult,
    automationCandidate: { value: !!f.automationCandidate, reason: String(f.automationReason || '').trim() },
  });
  c.id = original.id;
  c.edited = true;
  return c;
}

/**
 * GEN-07 Validation against Appendix A.1, in words a tester understands. Criterion ids must exist in the run.
 * @param {any} c
 * @param {string[]} [criterionIds] the run's criteria; unknown ids are an error
 * @returns {string[]}
 */
export function validateCase(c, criterionIds) {
  const out = [];
  if (!String(c.title || '').trim()) out.push('Enter a title.');
  if (!c.steps || !c.steps.length) out.push('Add at least one step.');
  else c.steps.forEach((s, i) => { if (!String(s.action || '').trim()) out.push(`Step ${i + 1} needs an action.`); });
  if (!String(c.expectedResult || '').trim()) out.push('Enter the expected result.');
  if (criterionIds) {
    const known = new Set(criterionIds);
    const bad = (c.acceptanceCriteria || []).filter((x) => !known.has(x));
    if (bad.length) out.push(`Unknown acceptance criteria: ${bad.join(', ')}. Use ${criterionIds.length ? criterionIds.join(', ') : 'none (this run has no criteria)'}.`);
  }
  if (!out.length) {
    const errs = validate(c, TEST_CASE_SCHEMA);
    if (errs.length) out.push(`The case does not match the test case format: ${errs.slice(0, 2).join('; ')}`);
  }
  return out;
}

/**
 * Owner decision 11 (plan assumption 4) Mask an edited case again before it is stored: known original values go back
 * to their placeholders, and a newly typed value a detector matches gets a new placeholder.
 * @param {any} c the case as edited (may hold original values)
 * @param {{placeholder:string, value:string}[]} maskMap the run's mapping
 * @param {string[]} [detectors]
 * @returns {{testCase:any, maskMap:{placeholder:string, value:string}[]}}
 */
export function remaskCase(c, maskMap, detectors) {
  const seed = maskMap || [];
  const masker = masking.createMasker({ detectors, seed });
  // Known values first, longest first, so a value that a detector would no longer match still goes back.
  const known = seed.filter((m) => String(m.value).length >= 3).sort((a, b) => String(b.value).length - String(a.value).length);
  const back = (s) => {
    let t = String(s);
    for (const m of known) t = t.split(m.value).join(m.placeholder);
    return masker.maskText(t);
  };
  const walk = (v) => {
    if (typeof v === 'string') return back(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'id' ? x : walk(x)]));
    return v;
  };
  return { testCase: walk(c), maskMap: masker.mapping() };
}

/** GEN-08 / GEN-09 A short stable hash of a case's content (review scores go stale when it changes). */
export function caseHash(c) {
  const content = JSON.stringify([c.title, c.type, c.priority, c.module, c.sfObject, c.tags, c.acceptanceCriteria, c.userContext,
    c.preconditions, c.dataSetup, c.testData, (c.steps || []).map((s) => [s.action, s.expected]), c.expectedResult]);
  let h = 5381;
  for (let i = 0; i < content.length; i++) h = ((h * 33) ^ content.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const FIELDS = [
  ['title', 'Title'], ['type', 'Type'], ['priority', 'Priority'], ['module', 'Module'], ['sfObject', 'Salesforce object'],
  ['tags', 'Tags'], ['acceptanceCriteria', 'Acceptance criteria'], ['userContext', 'User context'],
  ['preconditions', 'Preconditions'], ['dataSetup', 'Data setup'], ['testData', 'Test data'], ['steps', 'Steps'],
  ['expectedResult', 'Expected result'], ['automationCandidate', 'Automation candidate'],
];

function text(key, v) {
  if (v == null) return '';
  if (key === 'steps') return (v || []).map((s) => `${s.step}. ${s.action}${s.expected ? `\n   => ${s.expected}` : ''}`).join('\n');
  if (key === 'automationCandidate') return v ? `${v.value ? 'Yes' : 'No'}${v.reason ? ` (${v.reason})` : ''}` : '';
  if (key === 'tags' || key === 'acceptanceCriteria') return (v || []).join(', ');
  if (Array.isArray(v)) return v.join('\n');
  return String(v);
}

/**
 * GEN-08 Field-by-field comparison for the side-by-side diff.
 * @returns {{field:string, label:string, before:string, after:string, changed:boolean}[]}
 */
export function diffCases(a, b) {
  return FIELDS.map(([key, label]) => {
    const before = text(key, a && a[key]);
    const after = text(key, b && b[key]);
    return { field: key, label, before, after, changed: before !== after };
  });
}
