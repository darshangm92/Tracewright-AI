import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testCasesToGherkin, gherkinToText, outlineExamples, tag, tableCell } from '../shared/exporters/gherkin.js';
import { rtmToCsv, rtmToMarkdown } from '../shared/exporters/rtm.js';
import { recordingToJson, recordingToMarkdown, recordingFromJson, combineRecordings, libraryEntry } from '../shared/recording-io.js';
import { masking } from '../shared/dual.js';
import { golden, sampleSuite } from './helpers.js';

function suiteWithOutline() {
  const s = sampleSuite();
  s.testCases.push({
    ...s.testCases[0],
    id: 'TC-003',
    title: 'Discount above the approval threshold',
    module: 'Quote Line Editor',
    sfObject: 'SBQQ__Quote__c',
    type: 'Pricing & Calculation',
    acceptanceCriteria: ['AC-1', 'AC-2'],
    testData: ['Additional Disc. (%) = 10', 'Additional Disc. (%) = 60', 'Product Code = WID-100'],
    steps: [
      { step: 1, action: 'Enter "10" in "Additional Disc. (%)" for line "WID-100"', expected: 'The value is shown' },
      { step: 2, action: 'Click "Calculate"', expected: 'Net Total is recalculated' },
    ],
    expectedResult: 'The quote shows the discounted Net Total',
  });
  return s;
}

test('EXP-05 decision 25: a repeated test data field makes an Outline; tags and cells are escaped', () => {
  assert.equal(outlineExamples(['A = 1', 'B = 2']), null);
  assert.deepEqual(outlineExamples(['A = 1', 'A = 2', 'B = x', 'B = y', 'B = z']), { columns: ['A', 'B'], rows: [['1', 'x'], ['2', 'y'], ['', 'z']] });
  assert.equal(tag('Permissions & Sharing'), '@Permissions-Sharing');
  assert.equal(tag('Edge Case'), '@Edge-Case');
  assert.equal(tableCell('a|b\\c'), 'a\\|b\\\\c');
});

test('EXP-05 decision 24: one feature file per module (golden)', () => {
  const files = testCasesToGherkin(suiteWithOutline().testCases);
  assert.deepEqual(files.map((f) => f.filename), ['opportunities.feature', 'quote-line-editor.feature']);
  assert.match(files[0].text, /^Feature: Opportunities\n/);
  assert.match(files[1].text, /Scenario Outline: Discount above/);
  assert.match(files[1].text, /When Enter "<Additional Disc\. \(%\)>" in/);
  golden('testcases.feature.txt', gherkinToText(files));
});

test('EXP-06 RTM as CSV matrix and Markdown list (golden)', () => {
  const criteria = [{ id: 'AC-1', text: 'Required fields are enforced' }, { id: 'AC-2', text: 'Discounts above 50% need approval' }, { id: 'AC-3', text: '=Formula-like criterion' }];
  const cases = suiteWithOutline().testCases;
  const csv = rtmToCsv(criteria, cases);
  assert.ok(csv.includes('"\'=Formula-like criterion"'), 'SEC-06 guard applies');
  golden('rtm.csv', csv);
  const md = rtmToMarkdown(criteria, cases);
  assert.match(md, /2 of 3 criteria covered/);
  assert.match(md, /\*\*Not covered\*\*/);
  golden('rtm.md', md);
});

function sampleRecording() {
  return {
    id: 'rec-1', name: 'Opportunity edit', tags: ['smoke'], active: false, tabId: 7,
    org: { host: 'acme--uat.sandbox.lightning.force.com', orgType: 'Sandbox' }, lang: 'en-US',
    startedAt: Date.UTC(2026, 11, 4, 9, 30), stoppedAt: Date.UTC(2026, 11, 4, 9, 35),
    events: [
      { id: 'e1', type: 'navigate', url: 'https://acme--uat.sandbox.lightning.force.com/lightning/r/Opportunity/006Hn00000AbCdEIAV/view', ts: 1, framePath: [], target: null },
      { id: 'e2', type: 'change', value: 'jane.doe@example.com', target: { tag: 'input', label: 'Email', candidates: [] }, ts: 2, comment: 'use a new contact' },
      { id: 'e3', type: 'change', value: '<MASKED>', masked: true, target: { tag: 'input', label: 'Password' }, ts: 3 },
      { id: 'e4', type: 'note', text: 'Ask the approver by phone 555-201-3344', ts: 4 },
      { id: 'e5', type: 'click', target: { role: 'button', accessibleName: 'Save' }, ts: 5, ignored: true },
    ],
    snapshots: [{ url: 'https://x/a', takenAt: 10, context: { objectApiName: 'Opportunity' }, fields: [] }],
    warnings: [],
    story: { text: 'As a rep I update contacts.\nAC1: Email is saved' },
    runningUser: { profile: 'Sales User', permissionSets: 'CPQ User', role: '' },
  };
}

test('EXP-10 decision 22: recording .json and .md follow "Keep masked in exports" and say so (golden)', () => {
  const masker = masking.createMasker({});
  const json = recordingToJson(sampleRecording(), { masker, exportedAt: '2026-12-04T10:00:00.000Z' });
  const parsed = JSON.parse(json);
  assert.equal(parsed.valuesMasked, true);
  assert.equal(parsed.recording.events[1].value, '<EMAIL_1>');
  assert.equal(parsed.recording.events[1].id, 'e2');
  assert.equal(parsed.recording.startedAt, Date.UTC(2026, 11, 4, 9, 30));
  assert.equal('tabId' in parsed.recording, false);
  golden('recording.json', json);
  const md = recordingToMarkdown(sampleRecording(), { masker: masking.createMasker({}) });
  assert.match(md, /Values: masked/);
  assert.ok(!md.includes('jane.doe@example.com'));
  golden('recording.md', md);
  const plain = recordingToJson(sampleRecording(), { exportedAt: 'x' });
  assert.equal(JSON.parse(plain).valuesMasked, false);
  assert.ok(plain.includes('jane.doe@example.com'));
  assert.match(recordingToMarkdown(sampleRecording()), /Values: original/);
});

test('REC-08 import validates the file and drops unknown step types', () => {
  const ok = recordingFromJson(recordingToJson(sampleRecording(), { exportedAt: 'x' }));
  assert.equal(ok.ok, true);
  assert.equal(ok.recording.events.length, 5);
  assert.equal(ok.recording.runningUser.profile, 'Sales User');
  const bad = JSON.parse(recordingToJson(sampleRecording(), { exportedAt: 'x' }));
  bad.recording.events.push({ id: 'z', type: 'teleport' });
  const r = recordingFromJson(JSON.stringify(bad));
  assert.equal(r.recording.events.length, 5);
  assert.match(r.warnings[0], /1 step\(s\) of an unknown type/);
  assert.equal(recordingFromJson('{}').ok, false);
  assert.equal(recordingFromJson('nope').ok, false);
  assert.match(recordingFromJson(JSON.stringify({ format: 'tracewright-recording', version: 2 })).error, /version 2/);
});

test('REC-08 combine appends B with new ids, merges snapshots and warns on different orgs', () => {
  const a = sampleRecording();
  const b = { ...sampleRecording(), name: 'Quote', org: { host: 'other.sandbox.lightning.force.com', orgType: 'Sandbox' }, story: { text: '' },
    snapshots: [{ url: 'https://x/a', takenAt: 20, context: { objectApiName: 'Quote' } }, { url: 'https://x/b', takenAt: 15, context: {} }] };
  let n = 0;
  const c = combineRecordings(a, b, () => `new-${++n}`);
  assert.equal(c.events.length, 10);
  assert.equal(c.events[5].id, 'new-1');
  assert.equal(c.id, 'new-6');
  assert.equal(c.name, 'Opportunity edit + Quote');
  assert.deepEqual(c.snapshots.map((s) => [s.url, s.takenAt]), [['https://x/b', 15], ['https://x/a', 20]]);
  assert.match(c.warnings[0], /different orgs/);
  assert.equal(c.story.text, a.story.text);
  const e = libraryEntry(c, 123);
  assert.equal(e.object, 'Quote');
  assert.equal(e.steps, 10);
});
