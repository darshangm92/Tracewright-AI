import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyStepEdit, canEditValue, stepValue } from '../shared/step-edit.js';

const steps = () => [
  { id: 'a', type: 'navigate', url: 'https://x/1', ts: 1 },
  { id: 'b', type: 'change', value: 'Acme', target: { label: 'Name' }, url: 'https://x/1', ts: 2 },
  { id: 'c', type: 'change', value: '<MASKED>', masked: true, target: { label: 'Password' }, url: 'https://x/1', ts: 3 },
  { id: 'd', type: 'click', target: { role: 'button', accessibleName: 'Save' }, url: 'https://x/1', ts: 4 },
];

test('REC-07 delete and move never mutate the input', () => {
  const input = steps();
  const del = applyStepEdit(input, { kind: 'delete', id: 'b' });
  assert.equal(del.ok, true);
  assert.deepEqual(del.events.map((e) => e.id), ['a', 'c', 'd']);
  assert.equal(input.length, 4);
  const mv = applyStepEdit(input, { kind: 'move', id: 'd', to: 0 });
  assert.deepEqual(mv.events.map((e) => e.id), ['d', 'a', 'b', 'c']);
  const clamp = applyStepEdit(input, { kind: 'move', id: 'a', to: 99 });
  assert.deepEqual(clamp.events.map((e) => e.id), ['b', 'c', 'd', 'a']);
  assert.equal(applyStepEdit(input, { kind: 'move', id: 'a', to: 0 }).ok, false);
  assert.equal(applyStepEdit(input, { kind: 'delete', id: 'zz' }).ok, false);
});

test('REC-07 edit value marks the step edited; masked values cannot be edited (plan assumption 2)', () => {
  const r = applyStepEdit(steps(), { kind: 'value', id: 'b', value: 'Globex' });
  assert.equal(r.ok, true);
  assert.equal(r.events[1].value, 'Globex');
  assert.equal(r.events[1].edited, true);
  const m = applyStepEdit(steps(), { kind: 'value', id: 'c', value: 'hunter2' });
  assert.equal(m.ok, false);
  assert.match(m.error, /masked/);
  assert.equal(applyStepEdit(steps(), { kind: 'value', id: 'd', value: 'x' }).ok, false);
  assert.equal(canEditValue(steps()[2]), false);
  assert.equal(stepValue(steps()[1]), 'Acme');
  assert.equal(stepValue(steps()[3]), null);
  const sel = applyStepEdit([{ id: 's', type: 'select', value: 'q', label: 'Qualification' }], { kind: 'value', id: 's', value: 'Proposal' });
  assert.equal(sel.events[0].label, 'Proposal');
  assert.equal(sel.events[0].value, 'Proposal');
});

test('REC-07 comments, ignore and note steps', () => {
  let r = applyStepEdit(steps(), { kind: 'comment', id: 'd', text: '  this should fail when discount > 50%  ' });
  assert.equal(r.events[3].comment, 'this should fail when discount > 50%');
  r = applyStepEdit(r.events, { kind: 'comment', id: 'd', text: '' });
  assert.equal('comment' in r.events[3], false);
  r = applyStepEdit(r.events, { kind: 'ignore', id: 'a', ignored: true });
  assert.equal(r.events[0].ignored, true);
  r = applyStepEdit(r.events, { kind: 'ignore', id: 'a', ignored: false });
  assert.equal('ignored' in r.events[0], false);
  r = applyStepEdit(r.events, { kind: 'note', afterId: 'b', text: 'Check the discount approval', id: 'n1' });
  assert.deepEqual(r.events.map((e) => e.id), ['a', 'b', 'n1', 'c', 'd']);
  assert.equal(r.events[2].type, 'note');
  assert.equal(r.events[2].url, 'https://x/1');
  r = applyStepEdit(r.events, { kind: 'note', afterId: '', text: 'Start', id: 'n0' });
  assert.equal(r.events[0].id, 'n0');
  assert.equal(applyStepEdit(r.events, { kind: 'note', text: '   ', id: 'n2' }).ok, false);
  const edited = applyStepEdit(r.events, { kind: 'value', id: 'n1', value: 'Changed note' });
  assert.equal(edited.events[3].text, 'Changed note');
});
