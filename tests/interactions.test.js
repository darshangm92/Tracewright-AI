// REC-13 / REC-14 / SF-06 pure decisions (content/interactions.js) and the worker fold rules (background/events.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interactions as I, sfConfig } from '../shared/dual.js';
import { foldEvent, normalizeEvent } from '../background/events.js';
import { describeEvent } from '../shared/steps.js';

test('REC-14 row key: Product Code first, then the label column, else aria-rowindex', () => {
  const g = sfConfig.grid;
  const cells = [{ header: '', field: '', text: '' }, { header: 'Product Name', field: 'SBQQ__ProductName__c', text: 'Widget Premium' }, { header: 'Product Code', field: 'SBQQ__ProductCode__c', text: 'WID-200' }];
  assert.deepEqual(I.chooseRowKey(cells, '3', g), { rowKey: 'WID-200', rowKeyFrom: 'column', rowKeyColumn: 'Product Code', rowLabel: 'Widget Premium' });
  // Header missing, matched by the CPQ field.
  assert.equal(I.chooseRowKey([{ header: '', field: 'SBQQ__ProductCode__c', text: 'X-1' }], null, g).rowKey, 'X-1');
  assert.deepEqual(I.chooseRowKey([{ header: 'Product Name', field: '', text: 'Lite' }], '2', g), { rowKey: 'Lite', rowKeyFrom: 'column', rowKeyColumn: 'Product Name', rowLabel: '' });
  assert.deepEqual(I.chooseRowKey([{ header: 'Quantity', field: '', text: '4' }], '7', g), { rowKey: 'row 7', rowKeyFrom: 'aria-rowindex', rowKeyColumn: '', rowLabel: '' });
  assert.equal(I.chooseRowKey([], null, g).rowKey, '');
});

test('SF-06 CPQ actions: exact label (any case) or configured selector; screen-limited actions', () => {
  const cpq = sfConfig.cpq;
  const none = () => false;
  assert.equal(I.matchCpqAction('Calculate', none, '', cpq), 'Calculate');
  assert.equal(I.matchCpqAction('quick save', none, '', cpq), 'Quick Save');
  assert.equal(I.matchCpqAction('Save', none, '', cpq), 'Save');
  assert.equal(I.matchCpqAction('Save & New', none, '', cpq), '', 'exact names only, never substrings');
  assert.equal(I.matchCpqAction('', (s) => s === 'paper-button#pcCancel', '', cpq), 'Cancel');
  assert.equal(I.matchCpqAction('⚙', (s) => s === 'sf-line-actions button[name="Reconfigure Line"]', '', cpq), 'Reconfigure Line');
  assert.equal(I.matchCpqAction('Select', none, '', cpq), '', '"Select" is only an action on Product Selection');
  assert.equal(I.matchCpqAction('Select', none, 'productSelection', cpq), 'Select');
});

test('SF-06 line editor columns: quantity and price by header or SBQQ field', () => {
  const cols = I.classifyColumns([
    { header: 'Quantity', field: '' }, { header: 'Net Total', field: 'SBQQ__NetTotal__c' }, { header: 'Custom', field: 'SBQQ__ListPrice__c' }, { header: 'Notes', field: '' },
  ], sfConfig.cpq);
  assert.deepEqual(cols.map((c) => [c.quantity, c.price]), [[true, false], [false, true], [false, true], [false, false]]);
});

test('SF-06 the line editor frame is found by Visualforce page or host marker; REC-13 popup roles and distance', () => {
  assert.equal(I.isCpqFrame({ pathname: '/apex/SBQQ__sb', host: 'x.vf.force.com' }, sfConfig), true);
  assert.equal(I.isCpqFrame({ pathname: '/apex/other', host: 'acme--sbqq.vf.force.com' }, sfConfig), true);
  assert.equal(I.isCpqFrame({ pathname: '/lightning/r/Quote/x/view', host: 'acme.lightning.force.com' }, sfConfig), false);
  assert.equal(I.isPopupRole('Menu'), true);
  assert.equal(I.isPopupRole('listbox'), false);
  assert.equal(I.distance({ x: 0, y: 0 }, { x: 30, y: 40 }), 50);
});

test('REC-14 control values: checkboxes as checked / unchecked, inputs as text', () => {
  const attrs = (a) => (n) => (n in a ? a[n] : null);
  assert.equal(I.controlValue({ tagName: 'INPUT', type: 'checkbox', checked: true, getAttribute: attrs({}) }), 'checked');
  assert.equal(I.controlValue({ tagName: 'DIV', getAttribute: attrs({ 'aria-checked': 'false' }), textContent: '' }), 'unchecked');
  assert.equal(I.controlValue({ tagName: 'INPUT', type: 'number', value: '12', getAttribute: attrs({}) }), '12');
});

const ev = (o) => ({ frame: { frameId: 0 }, framePath: [], target: { tag: 'button', candidates: [{ strategy: 'role', value: 'button', name: o.name || 'X' }] }, ...o });

test('REC-13 dblclick folds the two clicks on the same target just before it', () => {
  const list = [ev({ type: 'click', ts: 1000, name: 'Other' }), ev({ type: 'click', ts: 2000 }), { type: 'observe', kind: 'toast', ts: 2050 }, ev({ type: 'click', ts: 2100 })];
  foldEvent(list, ev({ type: 'dblclick', ts: 2150 }));
  assert.deepEqual(list.map((e) => e.type), ['click', 'observe', 'dblclick']);
  const late = [ev({ type: 'click', ts: 1000 })];
  foldEvent(late, ev({ type: 'dblclick', ts: 2000 }));
  assert.deepEqual(late.map((e) => e.type), ['click', 'dblclick'], 'clicks more than 600 ms earlier are kept');
});

test('REC-13 pickDate folds the picker clicks of the same frame; other clicks stay', () => {
  const list = [ev({ type: 'click', name: 'Open calendar' }), ev({ type: 'click', inDatePicker: true }), ev({ type: 'click', inDatePicker: true }), ev({ type: 'click', inDatePicker: true, frame: { frameId: 5 } })];
  foldEvent(list, ev({ type: 'pickDate', value: '12/15/2026', pickerClicks: 3 }));
  // The frame-5 click is not this picker's: folding stops there.
  assert.deepEqual(list.map((e) => e.type + (e.inDatePicker ? '*' : '')), ['click', 'click*', 'click*', 'click*', 'pickDate']);
  const same = [ev({ type: 'click', name: 'Open calendar' }), ev({ type: 'click', inDatePicker: true }), ev({ type: 'click', inDatePicker: true })];
  foldEvent(same, ev({ type: 'pickDate', value: '12/15/2026', pickerClicks: 2 }));
  assert.deepEqual(same.map((e) => e.type), ['click', 'pickDate']);
});

test('REC-13 REC-14 validation: unknown types and page-sent notes are refused, uploads keep names and sizes only', () => {
  assert.equal(normalizeEvent({ type: 'teleport' }), null);
  assert.equal(normalizeEvent({ type: 'note', text: 'from a page' }), null);
  const up = normalizeEvent({ type: 'upload', files: [{ name: 'a.pdf', size: 10, content: 'secret' }] });
  assert.deepEqual(up.files, [{ name: 'a.pdf', size: 10 }]);
  assert.equal(normalizeEvent({ type: 'drag' }), null, 'a drag needs a drop target');
  assert.equal(normalizeEvent({ type: 'hover', popup: 'banner' }).popup, '');
  assert.equal(normalizeEvent({ type: 'gridEdit', newValue: 'x'.repeat(900) }).newValue.length, 500);
});

test('REC-13 REC-14 SF-06 step text for the new types', () => {
  const t = { role: 'button', accessibleName: 'Save' };
  assert.equal(describeEvent({ type: 'click', cpqAction: 'Calculate', target: { role: 'button', accessibleName: 'Calculate' } }), 'CPQ: Calculate (button "Calculate")');
  assert.equal(describeEvent({ type: 'dblclick', target: t }), 'Double-click button "Save"');
  assert.equal(describeEvent({ type: 'upload', target: { tag: 'input', label: 'Files' }, files: [{ name: 'a.pdf', size: 1536 }, { name: 'b.png', size: 3 * 1024 * 1024 }] }), 'Upload 2 files (a.pdf 2 KB, b.png 3.0 MB) in input "Files"');
  assert.equal(describeEvent({ type: 'gridEdit', rowKey: 'row 3', column: 'Quantity', oldValue: '1', newValue: '2' }), 'Edit "Quantity" of line "row 3" from "1" to "2"');
  assert.equal(describeEvent({ type: 'check', checked: true, rowKey: 'WID-1', rowLabel: 'Widget', target: { role: 'checkbox', accessibleName: 'Select' } }), 'Check checkbox "Select" in row "Widget"');
});

test('REC-13 decision 28: pickDate with foldOpener also folds the click that opened the picker', () => {
  const list = [ev({ type: 'click', name: 'Earlier' }), ev({ type: 'click', name: 'Open calendar' }), { type: 'observe', kind: 'modal', ts: 1 }, ev({ type: 'click', inDatePicker: true }), ev({ type: 'click', inDatePicker: true })];
  foldEvent(list, ev({ type: 'pickDate', value: '12/31/2027', pickerClicks: 2, foldOpener: true }));
  assert.deepEqual(list.map((e) => e.type + (e.target ? `:${e.target.candidates[0].name}` : '')), ['click:Earlier', 'observe', 'pickDate:X']);
  // An opener in another frame is not folded.
  const other = [ev({ type: 'click', name: 'Open calendar', frame: { frameId: 3 } }), ev({ type: 'click', inDatePicker: true })];
  foldEvent(other, ev({ type: 'pickDate', value: '1', pickerClicks: 1, foldOpener: true }));
  assert.deepEqual(other.map((e) => e.type), ['click', 'pickDate']);
});
