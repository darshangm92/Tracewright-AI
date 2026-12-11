// GEN-07 inline edit and criterion filter, GEN-08 regenerate, GEN-09 review, GEN-13 run comparison, exports with
// review scores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { golden, sampleSuite } from './helpers.js';
import { caseToForm, formToCase, validateCase, remaskCase, diffCases, caseHash } from '../shared/case-edit.js';
import { reviewModelFor, reviewerChoices, processReview, caseReview, exportScores, clampScore, scoreBand } from '../shared/review.js';
import { modelIdentity, sameModel } from '../shared/local-model.js';
import { validate, REVIEW_SCHEMA, LOCATOR_FIX_SCHEMA } from '../shared/schema.js';
import { compareRuns } from '../shared/run-compare.js';
import { filterCases, exportSelection } from '../shared/testcases.js';
import { testCasesToCsv } from '../shared/exporters/csv.js';
import { testCasesToMarkdown } from '../shared/exporters/md.js';
import { buildReviewPrompt } from '../background/prompts/review.js';
import { buildRegeneratePrompt } from '../background/prompts/regenerate.js';
import { buildReviewRequest, buildRegenerateRequest, requiredFieldLabels, caseForModel } from '../background/quality-input.js';
import { defaultSettings } from '../shared/settings.js';

const cases = () => structuredClone(sampleSuite().testCases);

// ------------------------------------------------------------------ GEN-07 inline edit

test('GEN-07 inline edit: a case round-trips through the form unchanged except the edited flag', () => {
  const c = cases()[0];
  const back = formToCase(caseToForm(c), c);
  assert.equal(back.edited, true);
  const { edited, ...rest } = back;
  assert.deepEqual(rest, c);
});

test('GEN-07 inline edit: lists one per line, steps renumbered, empty step rows dropped, id kept', () => {
  const c = cases()[0];
  const f = caseToForm(c);
  f.preconditions = 'First\n\n  Second  ';
  f.tags = 'a, b,,c';
  f.acceptanceCriteria = 'ac-1';
  f.steps = [{ action: '', expected: '' }, { action: 'Click "Save"', expected: 'Saved' }, { action: 'Open it', expected: '' }];
  f.title = 'New title';
  const out = formToCase(f, c);
  assert.equal(out.id, 'TC-001');
  assert.deepEqual(out.preconditions, ['First', 'Second']);
  assert.deepEqual(out.tags, ['a', 'b', 'c']);
  assert.deepEqual(out.acceptanceCriteria, ['AC-1']);
  assert.deepEqual(out.steps.map((s) => s.step), [1, 2]);
  assert.equal(out.title, 'New title');
});

test('GEN-07 inline edit validation names the problem: title, steps, expected result, unknown criteria', () => {
  const c = formToCase({ ...caseToForm(cases()[0]), title: ' ', steps: [], expectedResult: '' }, cases()[0]);
  const errs = validateCase(c, ['AC-1']);
  assert.ok(errs.includes('Enter a title.'));
  assert.ok(errs.includes('Add at least one step.'));
  assert.ok(errs.includes('Enter the expected result.'));
  const bad = formToCase({ ...caseToForm(cases()[0]), acceptanceCriteria: 'AC-1, AC-9' }, cases()[0]);
  assert.match(validateCase(bad, ['AC-1']).join(' '), /Unknown acceptance criteria: AC-9/);
  assert.deepEqual(validateCase(formToCase(caseToForm(cases()[0]), cases()[0]), ['AC-1']), []);
});

test('decision 11 GEN-07 an edited case is masked again: known values get their placeholder, new emails a new one', () => {
  const c = cases()[0];
  c.testData = ['Contact Email = jane@acme.com', 'Backup = new.person@example.org'];
  const map = [{ placeholder: '<EMAIL_1>', value: 'jane@acme.com' }];
  const out = remaskCase(c, map);
  assert.deepEqual(out.testCase.testData, ['Contact Email = <EMAIL_1>', 'Backup = <EMAIL_2>']);
  assert.deepEqual(out.maskMap.map((m) => m.placeholder), ['<EMAIL_1>', '<EMAIL_2>']);
  assert.equal(out.testCase.id, 'TC-001');
  assert.equal(out.testCase.steps[0].step, 1, 'numbers are kept');
  // A placeholder shown as is (original values off) stays the same placeholder.
  c.testData = ['Contact Email = <EMAIL_1>'];
  assert.deepEqual(remaskCase(c, map).testCase.testData, ['Contact Email = <EMAIL_1>']);
});

test('GEN-08 diffCases marks changed fields only, with readable text for steps', () => {
  const a = cases()[0];
  const b = { ...structuredClone(a), title: 'Other', steps: [{ step: 1, action: 'Click "Save"', expected: 'Saved' }] };
  const d = diffCases(a, b);
  assert.deepEqual(d.filter((x) => x.changed).map((x) => x.field), ['title', 'steps']);
  assert.match(d.find((x) => x.field === 'steps').after, /^1\. Click "Save"\n {3}=> Saved$/);
});

test('GEN-07 filter by acceptance criterion; exports follow the filter (decision 10)', () => {
  const all = cases();
  assert.deepEqual(filterCases(all, { criterion: 'AC-1' }).map((c) => c.id), ['TC-001']);
  assert.deepEqual(filterCases(all, { criterion: 'AC-2' }), []);
  assert.deepEqual(exportSelection(all, [], { criterion: 'AC-1' }), { cases: [all[0]], scope: 'filtered' });
});

// ------------------------------------------------------------------ GEN-09 review

test('GEN-09 decision 30 automatic reviewer: 120b is judged by 20b, anything else by 120b; another model may be chosen', () => {
  assert.equal(reviewModelFor('auto', 'openai/gpt-oss-120b').model, 'openai/gpt-oss-20b');
  assert.equal(reviewModelFor('auto', 'openai/gpt-oss-20b').model, 'openai/gpt-oss-120b');
  assert.equal(reviewModelFor('auto', 'qwen/qwen3.8-27b').model, 'openai/gpt-oss-120b');
  const other = reviewModelFor('qwen/qwen3.8-27b', 'openai/gpt-oss-120b');
  assert.deepEqual(other, { model: 'qwen/qwen3.8-27b', wanted: 'qwen/qwen3.8-27b', auto: false, same: false, reason: 'ok', error: '' });
});

test('GEN-09 decision 55 a model never reviews its own output, even when chosen: refused, nothing substituted', () => {
  const same = reviewModelFor('openai/gpt-oss-120b', 'openai/gpt-oss-120b');
  assert.equal(same.model, null);
  assert.equal(same.reason, 'same');
  assert.equal(same.same, true);
  assert.equal(same.wanted, 'openai/gpt-oss-120b');
  assert.match(same.error, /generated these cases, so it cannot review them: a model never reviews its own output/);
  // Local models follow the same rule, by provider-and-model identity.
  const avail = ['openai/gpt-oss-120b', 'local:llama3.2:latest', 'local:qwen3:8b'];
  const local = reviewModelFor('local:llama3.2:latest', 'local:llama3.2', avail);
  assert.equal(local.model, null);
  assert.equal(local.reason, 'same');
  assert.match(local.error, /llama3\.2:latest \(local, Ollama\) generated these cases/);
  assert.equal(reviewModelFor('local:qwen3:8b', 'local:llama3.2', avail).model, 'local:qwen3:8b');
  assert.equal(reviewModelFor('auto', 'local:llama3.2', avail).model, 'openai/gpt-oss-120b');
  // A local model with a Groq model's name is a different provider, so it is independent.
  assert.equal(reviewModelFor('openai/gpt-oss-120b', 'local:openai/gpt-oss-120b', avail).model, 'openai/gpt-oss-120b');
});

test('GEN-09 decision 55 reviewer choices leave out the generator by identity', () => {
  const avail = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'local:llama3.2:latest', 'local:qwen3:8b'];
  assert.deepEqual(reviewerChoices(avail, 'openai/gpt-oss-120b'), ['openai/gpt-oss-20b', 'local:llama3.2:latest', 'local:qwen3:8b']);
  assert.deepEqual(reviewerChoices(avail, 'local:llama3.2'), ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'local:qwen3:8b']);
  assert.deepEqual(reviewerChoices(['local:llama3.2'], 'local:llama3.2:latest'), []);
});

test('GEN-09 TOOL-03 decision 55 model identity: provider and model, not the displayed name', () => {
  assert.equal(modelIdentity('openai/gpt-oss-120b'), 'groq:openai/gpt-oss-120b');
  assert.equal(modelIdentity('local:llama3.2'), 'local:llama3.2:latest');
  assert.equal(modelIdentity('local:Llama3.2:Latest'), 'local:llama3.2:latest');
  assert.equal(modelIdentity('local:library/llama3.2'), 'local:llama3.2:latest');
  assert.equal(modelIdentity('local:registry.ollama.ai/library/llama3.2:latest'), 'local:llama3.2:latest');
  assert.equal(modelIdentity('local:hf.co/org/model'), 'local:hf.co/org/model:latest');
  assert.equal(modelIdentity('local:localhost:5000/team/model'), 'local:localhost:5000/team/model:latest');
  assert.equal(modelIdentity(''), '');
  assert.equal(sameModel('local:x', 'local:x:latest'), true);
  assert.equal(sameModel('local:x:7b', 'local:x:latest'), false);
  assert.equal(sameModel('openai/gpt-oss-120b', 'local:openai/gpt-oss-120b'), false);
  assert.equal(sameModel(' openai/gpt-oss-20b', 'OpenAI/gpt-oss-20b'), true);
  assert.equal(sameModel('', ''), false);
  assert.equal(sameModel(null, undefined), false);
});

test('GEN-09 decision 30 an unavailable reviewer stops (model null); it never falls back to the generator', () => {
  const r = reviewModelFor('auto', 'openai/gpt-oss-120b', ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b']);
  assert.equal(r.model, null);
  assert.equal(r.reason, 'unavailable');
  assert.equal(r.wanted, 'openai/gpt-oss-20b');
});

test('GEN-09 processReview: scores clamped, case mean and overall computed in code, unknown ids dropped', () => {
  const cs = cases();
  const parsed = {
    overallScore: 1.0,
    cases: [
      { id: 'TC-001', scores: { clarity: 5, atomicity: 4, executability: 4, expectedResult: 3, grounding: 5 }, issues: ['Step 3 "Click Save" names no button', ''], suggestedFix: 'Name the button.' },
      { id: 'TC-002', scores: { clarity: 9, atomicity: '2', executability: 0, expectedResult: 3.4, grounding: 1 } },
      { id: 'TC-099', scores: { clarity: 5, atomicity: 5, executability: 5, expectedResult: 5, grounding: 5 } },
    ],
    duplicates: [{ a: 'TC-001', b: 'TC-002', reason: 'same' }, { a: 'TC-001', b: 'TC-777' }],
    coverageGaps: [{ area: 'AC-2', detail: 'not covered' }, { area: '' }],
    requiredFieldsWithoutNegative: ['Close Date', 3],
  };
  const { review, warnings } = processReview(parsed, cs);
  assert.equal(review.cases['TC-001'].score, 4.2);
  assert.deepEqual(review.cases['TC-002'].scores, { clarity: 5, atomicity: 2, executability: 1, expectedResult: 3, grounding: 1 });
  assert.equal(review.cases['TC-002'].score, 2.4);
  assert.equal(review.overallScore, 3.3);
  assert.equal(review.cases['TC-099'], undefined);
  assert.deepEqual(review.cases['TC-001'].issues, ['Step 3 "Click Save" names no button']);
  assert.equal(review.duplicates.length, 1);
  assert.deepEqual(review.coverageGaps, [{ area: 'AC-2', detail: 'not covered' }]);
  assert.deepEqual(review.requiredFieldsWithoutNegative, ['Close Date']);
  assert.match(warnings.join(' '), /1 review entry was dropped/);
  assert.match(warnings.join(' '), /said 1 overall; the score shown is 3.3/);
});

test('GEN-09 a score goes stale when its case is edited; exports say "(before edit)"', () => {
  const cs = cases();
  const { review } = processReview({ cases: [{ id: 'TC-001', scores: { clarity: 4, atomicity: 4, executability: 4, expectedResult: 4, grounding: 4 } }] }, cs);
  assert.deepEqual(exportScores(review, cs), { 'TC-001': '4' });
  const edited = structuredClone(cs);
  edited[0].title = 'Changed';
  assert.equal(caseReview(review, edited[0]).stale, true);
  assert.deepEqual(exportScores(review, edited), { 'TC-001': '4 (before edit)' });
  assert.notEqual(caseHash(cs[0]), caseHash(edited[0]));
});

test('GEN-09 helpers: clampScore and scoreBand; A.3 and locator-fix schemas validate the documented shapes', () => {
  assert.equal(clampScore(4.6), 5);
  assert.equal(clampScore('x'), null);
  assert.deepEqual([scoreBand(2.9), scoreBand(3), scoreBand(4)], ['low', 'mid', 'high']);
  const a3 = { overallScore: 4.1, cases: [{ id: 'TC-001', scores: { clarity: 5, atomicity: 4, executability: 4, expectedResult: 3, grounding: 5 }, issues: ['x'], suggestedFix: 'y' }], duplicates: [{ a: 'TC-003', b: 'TC-007', reason: 'r' }], coverageGaps: [{ area: 'Negative', detail: 'd' }], requiredFieldsWithoutNegative: ['Close Date'] };
  assert.deepEqual(validate(a3, REVIEW_SCHEMA), []);
  assert.deepEqual(validate({ locator: { strategy: 'testid', value: 'save-opportunity' }, oldCode: 'a', newCode: 'b' }, LOCATOR_FIX_SCHEMA), []);
  assert.ok(validate({ locator: { strategy: 'magic', value: 'x' }, oldCode: 'a', newCode: 'b' }, LOCATOR_FIX_SCHEMA).length);
});

test('GEN-09 / B.3 review prompt: rubric, ids, quote rule, suite checks, no packs or custom prompt (snapshot)', () => {
  const s = sampleSuite();
  const p = buildReviewPrompt({
    cases: s.testCases,
    events: [{ type: 'click', target: { tag: 'button', accessibleName: 'Save', role: 'button' }, framePath: [] }],
    snapshotFields: [{ label: 'Close Date', apiName: 'CloseDate', required: true, value: '' }],
    context: { ...s.context, keyPrefix: '006' },
    criteria: [{ id: 'AC-1', text: 'Required fields are enforced' }],
    requiredFields: ['Close Date'],
  });
  assert.match(p.system, /Review every case: TC-001, TC-002/);
  assert.match(p.system, /quotes the step or field you criticize/);
  assert.match(p.system, /requiredFieldsWithoutNegative/);
  assert.doesNotMatch(p.user, /prompt packs|Additional instructions/i);
  golden('prompt-review.system.txt', p.system);
  golden('prompt-review.user.txt', p.user);
});

test('GEN-09 review request masks with the run placeholders and uses the run recording only', () => {
  const s = defaultSettings();
  const results = { id: 'run-1', recordingId: 'rec-1', model: 'openai/gpt-oss-120b', testCases: cases(), context: {}, maskMap: [], options: { language: 'US English' } };
  results.testCases[0].testData.push('Owner = ann@acme.com');
  const recording = { id: 'rec-1', events: [], snapshots: [{ context: { objectApiName: 'Opportunity' }, fields: [{ label: 'Close Date', required: true }] }] };
  const req = buildReviewRequest(s, results, recording, 'openai/gpt-oss-20b', [{ object: { name: 'Opportunity' }, fields: [{ name: 'StageName', label: 'Stage', nillable: false, createable: true, defaultedOnCreate: false }] }]);
  assert.doesNotMatch(req.user, /ann@acme\.com/);
  assert.match(req.user, /<EMAIL_1>/);
  assert.match(req.user, /- Close Date\n- Stage/);
  assert.equal(req.withRecording, true);
  assert.ok(req.estimate.outputTokens > 600);
  const other = buildReviewRequest(s, results, { ...recording, id: 'rec-2' }, 'openai/gpt-oss-20b');
  assert.equal(other.withRecording, false);
  assert.match(other.user, /Required fields\nNone known\./);
  assert.deepEqual(requiredFieldLabels(recording, []), ['Close Date']);
});

// ------------------------------------------------------------------ GEN-08 regenerate

test('GEN-08 / B.2 regenerate prompt: same id, the note, the review findings, criteria ids only (snapshot)', () => {
  const c = caseForModel({ ...cases()[0], edited: true });
  assert.equal(c.edited, undefined, 'local flags are not sent');
  const p = buildRegeneratePrompt({ testCase: c, note: 'Add a step that checks the Stage path.', context: '## Salesforce context\n- Object: Opportunity', criteria: [{ id: 'AC-1', text: 'x' }], issues: ['Step 3 is vague'] });
  assert.match(p.system, /Keep the id "TC-001"/);
  assert.match(p.system, /uses only these ids: AC-1/);
  assert.match(p.user, /## What to change\nAdd a step that checks the Stage path\./);
  assert.match(p.user, /## Review findings for this case\n- Step 3 is vague/);
  golden('prompt-regenerate.system.txt', p.system);
  golden('prompt-regenerate.user.txt', p.user);
});

test('GEN-08 regenerate request: the generation context without its final instruction, the note masked', () => {
  const s = defaultSettings();
  const recording = { id: 'rec-1', events: [{ type: 'click', target: { tag: 'button', accessibleName: 'Save', role: 'button' }, framePath: [], url: 'https://acme.lightning.force.com/lightning/o/Opportunity/new' }], snapshots: [] };
  const results = { id: 'run-1', recordingId: 'rec-1', model: 'openai/gpt-oss-20b', testCases: cases(), context: {}, maskMap: [], options: { language: 'US English', detail: 'standard' } };
  const req = buildRegenerateRequest(s, results, recording, 'TC-002', 'Use bob@acme.com as the owner');
  assert.equal(req.model, 'openai/gpt-oss-20b', 'the generator model regenerates');
  assert.match(req.user, /## Recorded steps \(1\)/);
  assert.doesNotMatch(req.user, /Generate exactly/);
  assert.doesNotMatch(req.user, /bob@acme\.com/);
  assert.equal(req.noteMasked, 'Use <EMAIL_1> as the owner');
  assert.throws(() => buildRegenerateRequest(s, results, recording, 'TC-404', 'x'), /no longer in the results/);
  const noRec = buildRegenerateRequest(s, results, null, 'TC-001', 'x');
  assert.match(noRec.user, /recording of this run is not open/);
});

// ------------------------------------------------------------------ exports with review scores

test('GEN-09 EXP-01 CSV holds the review score per case (snapshot)', () => {
  const s = sampleSuite();
  golden('testcases-reviewed.csv', testCasesToCsv(s.testCases, { scores: { 'TC-001': '4.2', 'TC-002': '2.4 (before edit)' } }));
});

test('GEN-09 EXP-04 Markdown holds the case scores and the review summary (snapshot)', () => {
  const s = sampleSuite();
  const md = testCasesToMarkdown({
    ...s,
    scores: { 'TC-001': '4.2', 'TC-002': '2.4 (before edit)' },
    review: { overallScore: 3.3, model: 'openai/gpt-oss-20b', duplicates: [{ a: 'TC-001', b: 'TC-002', reason: 'Both save an opportunity' }], coverageGaps: [{ area: 'AC-2', detail: 'No case covers it' }], requiredFieldsWithoutNegative: [] },
  });
  assert.match(md, /- \*\*Review score:\*\* 4\.2/);
  assert.match(md, /## AI review\n\n- \*\*Overall score:\*\* 3\.3 \/ 5/);
  golden('testcases-reviewed.md', md);
});

// ------------------------------------------------------------------ GEN-13 run comparison

test('GEN-13 run comparison: added, removed, changed titles, other changes, matched by case ID', () => {
  const a = cases();
  const b = structuredClone(a);
  b[0].title = 'Renamed';
  b[1].steps[0].action = 'Different';
  b.push({ ...structuredClone(a[0]), id: 'TC-003', title: 'New one' });
  const older = [...a, { ...structuredClone(a[0]), id: 'TC-004', title: 'Gone' }];
  const d = compareRuns(older, b);
  assert.deepEqual(d.added, [{ id: 'TC-003', title: 'New one' }]);
  assert.deepEqual(d.removed, [{ id: 'TC-004', title: 'Gone' }]);
  assert.deepEqual(d.changed, [{ id: 'TC-001', before: a[0].title, after: 'Renamed' }]);
  assert.deepEqual(d.contentChanged, [{ id: 'TC-002', title: a[1].title }]);
  assert.equal(d.same, 0);
  assert.equal(compareRuns(a, a).same, 2);
});
