import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, TEST_CASE_SCHEMA } from '../shared/schema.js';
import { processSuite, normalizeTestCase, duplicateCase, nextId, filterCases, formatId, exportSelection } from '../shared/testcases.js';
import { suiteFromText } from '../background/parse-suite.js';
import { sampleSuite } from './helpers.js';

test('LLM-07 schema validator: types, enums, required, nested arrays', () => {
  const schema = { type: 'object', required: ['a'], properties: { a: { type: 'integer', minimum: 1 }, b: { type: 'array', minItems: 1, items: { type: 'string', enum: ['x'] } } } };
  assert.deepEqual(validate({ a: 1, b: ['x'] }, schema), []);
  assert.deepEqual(validate({ b: [] }, schema), ['$.a: required', '$.b: needs at least 1 item(s)']);
  assert.deepEqual(validate({ a: 0, b: ['y'] }, schema), ['$.a: below 1', '$.b[0]: must be one of x']);
  assert.deepEqual(validate('s', schema), ['$: expected object, got string']);
});

test('LLM-07 Appendix A.1: the sample cases are valid', () => {
  for (const c of sampleSuite().testCases) assert.deepEqual(validate(c, TEST_CASE_SCHEMA), [], c.id);
});

test('GEN-05 normalization fixes enum case, string arrays and step strings without inventing content', () => {
  const c = normalizeTestCase({
    id: 'TC-001', title: 'T', type: 'negative', priority: 'HIGH', tags: 'one', preconditions: null,
    testData: { Stage: 'Closed Won' }, steps: ['Click "Save"'], expectedResult: 'Saved', automationCandidate: 'yes',
  });
  assert.equal(c.type, 'Negative');
  assert.equal(c.priority, 'High');
  assert.deepEqual(c.tags, ['one']);
  assert.deepEqual(c.preconditions, []);
  assert.deepEqual(c.testData, ['Stage = Closed Won']);
  assert.deepEqual(c.steps, [{ step: 1, action: 'Click "Save"', expected: '' }]);
  assert.deepEqual(c.automationCandidate, { value: true, reason: '' });
  assert.deepEqual(validate(c, TEST_CASE_SCHEMA), []);
  const missing = normalizeTestCase({ id: 'TC-002', type: 'Functional', priority: 'Low', steps: [] });
  assert.ok(validate(missing, TEST_CASE_SCHEMA).length > 0);
});

test('GEN-05 drops invalid cases with a warning, renumbers, warns on short count and truncation', () => {
  const good = sampleSuite().testCases[0];
  const out = processSuite({
    summary: 'S',
    testCases: [
      { ...good, id: 'TC-004' },
      { id: 'TC-005', title: 'No steps', type: 'Functional', priority: 'High', steps: [], expectedResult: 'x' },
      { ...good, id: 'TC-009', type: 'Not a type' },
      { ...good, id: 'TC-010' },
    ],
  }, { requested: 5, truncated: true });
  assert.deepEqual(out.testCases.map((c) => c.id), ['TC-001', 'TC-002']);
  assert.equal(out.warnings.filter((w) => w.startsWith('Dropped')).length, 2);
  assert.ok(out.warnings.some((w) => w.includes('renumbered')));
  assert.ok(out.warnings.some((w) => w.includes('cut off')));
  assert.ok(out.warnings.some((w) => w.includes('2 of 5')));
});

test('GEN-05 consecutive ids are kept and produce no renumber warning', () => {
  const s = sampleSuite();
  const out = processSuite({ summary: s.summary, testCases: s.testCases }, { requested: 2 });
  assert.deepEqual(out.warnings, []);
  assert.equal(out.summary, s.summary);
});

test('GEN-05 a response without testCases is reported, not thrown', () => {
  const out = processSuite({ cases: [] }, { requested: 3 });
  assert.equal(out.testCases.length, 0);
  assert.match(out.warnings[0], /does not match/);
});

test('GEN-05 / LLM-07 suiteFromText salvages complete cases from truncated output', () => {
  const s = sampleSuite();
  const full = JSON.stringify({ summary: 'x', testCases: s.testCases });
  const cut = full.slice(0, full.indexOf('"TC-002"') + 20);
  const out = suiteFromText(cut, { requested: 2, truncated: true });
  assert.equal(out.testCases.length, 1);
  assert.ok(out.warnings.some((w) => w.includes('incomplete JSON')));
  assert.throws(() => suiteFromText('sorry, I cannot', { requested: 2, truncated: false }), /could not be read/);
});

test('GEN-07 duplicate inserts a copy after the source with the next free id', () => {
  const cases = sampleSuite().testCases;
  const out = duplicateCase(cases, 'TC-001');
  assert.deepEqual(out.map((c) => c.id), ['TC-001', 'TC-003', 'TC-002']);
  assert.equal(out[1].edited, true);
  assert.match(out[1].title, /\(copy\)$/);
  assert.equal(nextId([]), 'TC-001');
  assert.equal(formatId(12), 'TC-012');
});

test('GEN-07 filters: search, priority, type, module, object, tag', () => {
  const cases = sampleSuite().testCases;
  assert.equal(filterCases(cases, { search: 'formula' }).length, 1);
  assert.equal(filterCases(cases, { search: 'opportunity name' }).length, 2);
  assert.equal(filterCases(cases, { priority: 'High' }).length, 1);
  assert.equal(filterCases(cases, { type: 'Negative' }).length, 1);
  assert.equal(filterCases(cases, { module: 'Opportunities', sfObject: 'Opportunity' }).length, 2);
  assert.equal(filterCases(cases, { tag: 'smoke' }).length, 1);
});

test('EXP-01 EXP-03 EXP-04 export scope (decision 10): selection first, else the filter, else everything', () => {
  const base = sampleSuite().testCases[0];
  const cases = ['High', 'Medium', 'High', 'Low'].map((priority, i) => ({ ...base, id: formatId(i + 1), priority }));
  const ids = (x) => x.cases.map((c) => c.id);

  // Selected cases win over the filter, keep suite order, and ignore stale ids.
  const sel = exportSelection(cases, ['TC-004', 'TC-002', 'TC-999'], { priority: 'High' });
  assert.equal(sel.scope, 'selected');
  assert.deepEqual(ids(sel), ['TC-002', 'TC-004']);

  // No selection (or only stale ids): the cases matching the filter.
  const filtered = exportSelection(cases, ['TC-999'], { priority: 'High', search: '' });
  assert.equal(filtered.scope, 'filtered');
  assert.deepEqual(ids(filtered), ['TC-001', 'TC-003']);
  assert.equal(exportSelection(cases, [], { priority: 'Low', search: 'no such text' }).cases.length, 0);

  // No selection and no active filter (blank values count as off): every case, as a copy.
  for (const f of [undefined, {}, { priority: '', search: '   ' }]) {
    const all = exportSelection(cases, undefined, f);
    assert.equal(all.scope, 'all');
    assert.deepEqual(ids(all), ['TC-001', 'TC-002', 'TC-003', 'TC-004']);
    assert.notEqual(all.cases, cases);
  }
});
