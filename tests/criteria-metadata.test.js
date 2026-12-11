import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStory, traceability, dropUnknownCriteria } from '../shared/criteria.js';
import { parseDescribe, isRequired, boundaries, fieldRules, selectFields, formatMetadataBlock, observedFields } from '../shared/metadata.js';

test('GEN-10 story and criteria: AC, Given and numbered lines start criteria; others continue them', () => {
  const p = parseStory([
    'As a sales rep I want to apply discounts',
    'so that I can close deals.',
    '',
    'Given a quote with one line',
    'When I set Additional Disc. to 60',
    'Then an approval is required',
    '2. The net total is recalculated',
    '- after Calculate',
    'AC 7: Discounts above 50% are flagged',
  ].join('\n'));
  assert.equal(p.story, 'As a sales rep I want to apply discounts\nso that I can close deals.');
  assert.deepEqual(p.criteria, [
    { id: 'AC-1', text: 'Given a quote with one line When I set Additional Disc. to 60 Then an approval is required' },
    { id: 'AC-2', text: 'The net total is recalculated after Calculate' },
    { id: 'AC-3', text: 'Discounts above 50% are flagged' },
  ]);
});

test('GEN-10 the user\'s own AC numbers are kept when every criterion has a unique one', () => {
  const p = parseStory('AC1: Save works\nAC-4 Cancel discards\nac 9) Errors show');
  assert.deepEqual(p.criteria.map((c) => c.id), ['AC-1', 'AC-4', 'AC-9']);
  const dup = parseStory('AC1: a\nAC1: b');
  assert.deepEqual(dup.criteria.map((c) => c.id), ['AC-1', 'AC-2']);
  assert.deepEqual(parseStory('').criteria, []);
  assert.equal(parseStory('Acceptance criteria:').criteria.length, 0);
});

test('GEN-10 EXP-06 traceability and GEN-05 unknown criterion ids', () => {
  const criteria = [{ id: 'AC-1', text: 'a' }, { id: 'AC-2', text: 'b' }];
  const cases = [{ id: 'TC-001', acceptanceCriteria: ['AC-1', 'AC-9'] }, { id: 'TC-002', acceptanceCriteria: ['AC-1'] }];
  const t = traceability(criteria, cases);
  assert.deepEqual(t.rows[0].cases, ['TC-001', 'TC-002']);
  assert.deepEqual(t.uncovered, ['AC-2']);
  const d = dropUnknownCriteria(cases, criteria);
  assert.equal(d.removed, 1);
  assert.deepEqual(d.cases[0].acceptanceCriteria, ['AC-1']);
  assert.equal(d.cases[1], cases[1]);
});

const describeJson = () => ({
  status: 0,
  result: {
    name: 'Opportunity',
    label: 'Opportunity',
    fields: [
      { name: 'Id', label: 'Opportunity ID', type: 'id', nillable: false, createable: false, updateable: false, defaultedOnCreate: true },
      { name: 'Name', label: 'Opportunity Name', type: 'string', length: 120, nillable: false, createable: true, updateable: true, defaultedOnCreate: false },
      { name: 'Amount', label: 'Amount', type: 'currency', precision: 18, scale: 2, nillable: true, createable: true, updateable: true },
      { name: 'StageName', label: 'Stage', type: 'picklist', nillable: false, createable: true, updateable: true, defaultedOnCreate: false,
        picklistValues: [{ value: 'Prospecting', label: 'Prospecting', active: true }, { value: 'Old', label: 'Old', active: false }, { value: 'Closed Won', label: 'Closed Won', active: true }] },
      { name: 'ExpectedRevenue', label: 'Expected Amount', type: 'currency', precision: 18, scale: 2, nillable: true, createable: false, updateable: false, calculated: true },
      { name: 'AccountId', label: 'Account ID', type: 'reference', referenceTo: ['Account'], nillable: true, createable: true, updateable: true },
      { name: 'Discount__c', label: 'Discount', type: 'percent', precision: 5, scale: 2, nillable: true, createable: true, updateable: true },
    ],
  },
});

test('SF-08 A8 parse describe output: CLI and REST shapes, active picklist values only', () => {
  const p = parseDescribe(JSON.stringify(describeJson()));
  assert.equal(p.ok, true);
  assert.equal(p.object.name, 'Opportunity');
  assert.equal(p.fields.length, 7);
  assert.deepEqual(p.fields[3].picklistValues.map((v) => v.value), ['Prospecting', 'Closed Won']);
  assert.equal(parseDescribe(describeJson().result).ok, true);
  assert.equal(parseDescribe('not json').ok, false);
  assert.equal(parseDescribe({ status: 1, result: { name: 'X', fields: [] } }).ok, false);
  assert.match(parseDescribe({ foo: 1 }).error, /fields/);
});

test('SF-08 derived rules: required, boundaries, picklists, calculated read-only', () => {
  const f = parseDescribe(describeJson()).fields;
  assert.equal(isRequired(f[1]), true);
  assert.equal(isRequired(f[0]), false);
  assert.deepEqual(boundaries(f[1]), ['120 characters (maximum)', '121 characters (one over the maximum)']);
  assert.deepEqual(boundaries(f[6]), ['999.99 (largest value)', '1000 (one integer digit too many)', '1.111 (3 decimals, one more than allowed)']);
  assert.match(fieldRules(f[3]).join('; '), /required on create; values: Prospecting, Closed Won/);
  assert.match(fieldRules(f[4])[0], /calculated .*read-only/);
  assert.equal(fieldRules(f[5]).at(-1), 'lookup to Account');
});

test('SF-08 decision 23: observed, then required, then selected; cap per object', () => {
  const f = parseDescribe(describeJson()).fields;
  const s = selectFields(f, { observedLabels: ['amount'], selected: ['Discount__c'] });
  assert.deepEqual(s.fields.map((x) => [x.field.name, x.reason]), [['Amount', 'observed'], ['Name', 'required'], ['StageName', 'required'], ['Discount__c', 'selected']]);
  const capped = selectFields(f, { observedLabels: ['amount'], selected: ['Discount__c'], cap: 2 });
  assert.deepEqual(capped.fields.map((x) => x.field.name), ['Amount', 'Name']);
  assert.deepEqual(capped.dropped, ['StageName', 'Discount__c']);
  const block = formatMetadataBlock({ ...parseDescribe(describeJson()), validationRules: 'Discount must be <= 50%' }, { observedNames: ['Amount'] });
  assert.equal(block.sent, 3);
  assert.match(block.text, /^### Opportunity \(Opportunity\): 3 of 7 fields/);
  assert.match(block.text, /- Opportunity Name \(Name, string 120\): required on create; boundaries: 120 characters/);
  assert.match(block.text, /Validation rules \(pasted by the tester\):\nDiscount must be <= 50%/);
});

test('SF-08 decision 27: only fields the tester interacted with are observed, not fields that were merely shown', () => {
  const rec = {
    snapshots: [{ fields: [{ apiName: 'Amount', object: 'Opportunity', label: 'Amount' }] }],
    events: [
      { type: 'change', target: { label: 'Close Date', selectionName: 'sfdc:RecordField.Opportunity.CloseDate' } },
      { type: 'change', target: { label: 'Account Name', selectionName: 'sfdc:RecordField.Account.Name' } },
      { type: 'click', target: { role: 'combobox', accessibleName: 'Stage' } },
      { type: 'click', target: { role: 'button', accessibleName: 'Save' } },
      { type: 'assert', assertType: 'textEquals', target: { label: 'Probability (%)' } },
      { type: 'observe', kind: 'fieldError', field: 'Opportunity Name', text: 'Complete this field.' },
      { type: 'gridEdit', column: 'Quantity', columnField: 'SBQQ__Quantity__c', target: { accessibleName: 'Quantity' } },
    ],
  };
  const o = observedFields(rec, 'Opportunity');
  assert.deepEqual([...o.names].sort(), ['CloseDate', 'SBQQ__Quantity__c'], 'snapshot-only Amount and the Account field are not observed');
  for (const l of ['Close Date', 'Stage', 'Probability (%)', 'Opportunity Name', 'Quantity']) assert.ok(o.labels.has(l), l);
  assert.ok(!o.labels.has('Amount') && !o.labels.has('Save'));
});
