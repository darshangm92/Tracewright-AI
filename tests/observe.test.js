// REC-05 assert types and REC-06 observation helpers (content/observe.js, content/assert-ui.js, background/events.js),
// with a tiny element stub: an element "matches" a selector when the selector is in its `sels` list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { observe, assertUi, sfConfig } from '../shared/dual.js';
import { normalizeEvent, mergeTarget, targetKey } from '../background/events.js';
import { describeEvent } from '../shared/steps.js';

/** Minimal element: tag, selectors it matches, text, attributes, children. */
function el(sels, { text = '', attrs = {}, children = [] } = {}) {
  const node = {
    nodeType: 1,
    sels,
    attrs,
    children,
    parentElement: null,
    get innerText() { return [text, ...children.map((c) => c.innerText)].filter(Boolean).join(' '); },
    getAttribute: (n) => (n in attrs ? attrs[n] : null),
    matches: (s) => sels.includes(s),
    querySelectorAll(s) {
      const out = [];
      const walk = (n) => { for (const c of n.children) { if (c.sels.includes(s)) out.push(c); walk(c); } };
      walk(node);
      return out;
    },
    contains(other) {
      for (let n = other; n; n = n.parentElement) if (n === node) return true;
      return false;
    },
    getRootNode: () => rootOf(node),
  };
  for (const c of children) c.parentElement = node;
  return node;
}
function rootOf(n) {
  let r = n;
  while (r.parentElement) r = r.parentElement;
  return { getElementById: (id) => findById(r, id) };
}
function findById(n, id) {
  if (n.attrs && n.attrs.id === id) return n;
  for (const c of n.children || []) { const f = findById(c, id); if (f) return f; }
  return null;
}

const cfg = sfConfig;

test('REC-06 classify: every kind comes from sfConfig.observe (toast, spinner, modal, page and field errors)', () => {
  const toast = el(['.slds-notify_toast', '.slds-theme_success'], { children: [el(['.toastMessage'], { text: 'Opportunity "Acme" was created.' })] });
  const spinner = el(['lightning-spinner']);
  const modal = el(['section[role="dialog"]']);
  const summary = el(['.pageLevelErrors'], { text: 'We hit a snag.' });
  const help = el(['.slds-has-error .slds-form-element__help'], { text: 'Complete this field.' });
  const wrapper = el(['div'], { children: [toast, spinner, modal, summary, help] });
  const hits = observe.classify(wrapper, cfg);
  assert.deepEqual(hits.map((h) => [h.kind, h.selector]), [
    ['toast', '.slds-notify_toast'],
    ['spinner', 'lightning-spinner'],
    ['modal', 'section[role="dialog"]'],
    ['errorSummary', '.pageLevelErrors'],
    ['fieldError', '.slds-has-error .slds-form-element__help'],
  ]);
});

test('REC-06 nested matches collapse to the outermost element (one toast, not two)', () => {
  const inner = el(['.slds-notify_toast'], { text: 'Saved' });
  const outer = el(['.forceToastMessage'], { children: [inner] });
  assert.deepEqual(observe.findMatches(el(['div'], { children: [outer] }), cfg.observe.toast), [outer]);
  const hits = observe.classify(outer, cfg).filter((h) => h.kind === 'toast');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].el, outer);
});

test('REC-06 owner decision 15: toast variant from observe.toastSelectors, on the toast or inside it', () => {
  assert.equal(observe.toastVariant(el(['.slds-notify_toast', '.slds-theme_error']), cfg), 'error');
  assert.equal(observe.toastVariant(el(['.forceToastMessage'], { children: [el(['.slds-theme--warning'])] }), cfg), 'warning');
  assert.equal(observe.toastVariant(el(['.slds-notify_toast', '.slds-theme_info']), cfg), 'info');
  assert.equal(observe.toastVariant(el(['.slds-notify_toast']), cfg), '', 'no variant class: unknown, not guessed');
  const custom = { observe: { ...cfg.observe, toastSelectors: { success: ['.my-ok'] } } };
  assert.equal(observe.toastVariant(el(['.slds-notify_toast', '.my-ok']), custom), 'success');
});

test('REC-06 toast text prefers observe.toastText and skips the close button text', () => {
  const t = el(['.slds-notify_toast'], { children: [el(['.toastMessage'], { text: '  Record   saved. ' }), el(['button'], { text: 'Close' })] });
  assert.equal(observe.toastText(t, cfg), 'Record saved.');
  assert.equal(observe.toastText(el(['.slds-notify_toast'], { text: 'Plain toast' }), cfg), 'Plain toast');
  const pending = el(['.slds-notify_toast'], { children: [el(['.toastMessage']), el(['button'], { text: 'x' })] });
  assert.equal(observe.toastText(pending, cfg), '', 'an empty message element means "not rendered yet"');
});

test('REC-06 dialog title from aria-labelledby, aria-label or the first heading', () => {
  const h = el(['h2'], { text: 'New Opportunity', attrs: { id: 'modal-heading-01' } });
  const byRef = el(['section[role="dialog"]'], { attrs: { 'aria-labelledby': 'modal-heading-01' }, children: [h] });
  assert.equal(observe.modalTitle(byRef), 'New Opportunity');
  assert.equal(observe.modalTitle(el(['.slds-modal'], { attrs: { 'aria-label': 'Edit Quote' } })), 'Edit Quote');
  assert.equal(observe.modalTitle(el(['.slds-modal'], { children: [el(['h1,h2,h3,[role="heading"]'], { text: 'Clone' })] })), 'Clone');
});

test('REC-06 field error is tied to its field label (the record snapshot label selectors)', () => {
  const help = el(['.slds-has-error .slds-form-element__help'], { text: 'Complete this field.' });
  const label = el(['.slds-form-element__label'], { text: '*Opportunity Name' });
  el(['.slds-form-element'], { children: [label, el(['input']), help] });
  assert.equal(observe.fieldLabelFor(help, cfg), 'Opportunity Name');
  assert.deepEqual(observe.readObservation('fieldError', help, cfg), { kind: 'fieldError', text: 'Complete this field.', field: 'Opportunity Name' });
});

test('REC-06 readObservation waits for rendered text (returns null until then)', () => {
  assert.equal(observe.readObservation('toast', el(['.slds-notify_toast']), cfg), null);
  assert.equal(observe.readObservation('modal', el(['.slds-modal']), cfg), null);
  assert.deepEqual(observe.readObservation('errorSummary', el(['.pageLevelErrors'], { text: 'We hit a snag.' }), cfg), { kind: 'errorSummary', text: 'We hit a snag.' });
});

test('REC-06 the worker keeps only valid observations, marked auto, with no target', () => {
  assert.equal(normalizeEvent({ type: 'observe', kind: 'popup' }), null);
  const o = normalizeEvent({ type: 'observe', kind: 'toast', text: 'x'.repeat(400), variant: 'purple', target: { tag: 'div' } });
  assert.equal(o.auto, true);
  assert.equal(o.target, null);
  assert.equal(o.variant, '');
  assert.equal(o.text.length, observe.OBS_TEXT_MAX);
  assert.equal(normalizeEvent({ type: 'observe', kind: 'spinner', durationMs: '820.4' }).durationMs, 820);
  assert.deepEqual(normalizeEvent({ type: 'click', x: 1 }), { type: 'click', x: 1 }, 'other events pass unchanged');
});

test('REC-01 REC-06 observations never count as the last change for merging', () => {
  const change = { type: 'change', value: 'a', frame: { frameId: 0 }, framePath: [], target: { tag: 'input', shadowPath: [], candidates: [{ strategy: 'label', value: 'Name' }] } };
  const toast = { type: 'observe', kind: 'toast', text: 'Saved', target: null };
  assert.equal(mergeTarget([change, toast, { type: 'observe', kind: 'spinner' }]), change);
  assert.equal(mergeTarget([toast]), null);
  assert.equal(targetKey(change), targetKey({ ...change, value: 'b' }));
  const click = { type: 'click', target: { tag: 'button' } };
  assert.equal(mergeTarget([change, click, toast]), click, 'a user event in between still ends the merge');
});

test('REC-06 step text for each observation kind', () => {
  assert.equal(describeEvent({ type: 'observe', kind: 'toast', variant: 'success', text: 'Opportunity "Acme" was created.' }), 'Toast (success) "Opportunity \\"Acme\\" was created."');
  assert.equal(describeEvent({ type: 'observe', kind: 'spinner', durationMs: 820 }), 'Spinner shown for 820 ms');
  assert.equal(describeEvent({ type: 'observe', kind: 'modal', title: 'New Opportunity' }), 'Dialog opened "New Opportunity"');
  assert.equal(describeEvent({ type: 'observe', kind: 'errorSummary', text: 'We hit a snag.' }), 'Page error "We hit a snag."');
  assert.equal(describeEvent({ type: 'observe', kind: 'fieldError', field: 'Opportunity Name', text: 'Complete this field.' }), 'Field error on "Opportunity Name" "Complete this field."');
});

test('REC-05 the 10 assert types, in menu order', () => {
  assert.deepEqual(assertUi.ASSERT_TYPES, ['visible', 'hidden', 'textEquals', 'textContains', 'valueEquals', 'enabled', 'disabled', 'checked', 'count', 'urlContains']);
  for (const t of assertUi.ASSERT_TYPES) assert.ok(assertUi.ASSERT_LABELS[t], t);
});

test('REC-05 the menu opens on the type that fits the element, prefilled with its current value', () => {
  assert.equal(assertUi.defaultAssertType({ checkState: 'checked', hasValue: false, text: 'Private' }), 'checked');
  assert.equal(assertUi.defaultAssertType({ checkState: '', hasValue: true, text: '' }), 'valueEquals');
  assert.equal(assertUi.defaultAssertType({ checkState: '', hasValue: false, text: 'Save' }), 'textEquals');
  assert.equal(assertUi.defaultAssertType({ checkState: '', hasValue: false, text: '' }), 'visible');
  const info = { text: 'Qualification', value: 'Acme', checked: false, count: 2, url: '/lightning/o/Opportunity/new' };
  assert.equal(assertUi.prefillFor('textEquals', info), 'Qualification');
  assert.equal(assertUi.prefillFor('textContains', info), 'Qualification');
  assert.equal(assertUi.prefillFor('valueEquals', info), 'Acme');
  assert.equal(assertUi.prefillFor('checked', info), 'false');
  assert.equal(assertUi.prefillFor('count', info), '2');
  assert.equal(assertUi.prefillFor('urlContains', info), '/lightning/o/Opportunity/new');
  assert.equal(assertUi.prefillFor('visible', info), '');
});

test('REC-05 the worker validates assert events', () => {
  const t = { tag: 'button' };
  assert.equal(normalizeEvent({ type: 'assert', assertType: 'isPretty', target: t }), null);
  assert.equal(normalizeEvent({ type: 'assert', assertType: 'count', expected: 'two', target: t }), null);
  assert.equal(normalizeEvent({ type: 'assert', assertType: 'count', expected: ' 3 ', target: t }).expected, '3');
  assert.equal(normalizeEvent({ type: 'assert', assertType: 'checked', expected: 'yes', target: t }).expected, 'true');
  assert.equal(normalizeEvent({ type: 'assert', assertType: 'checked', expected: 'false', target: t }).expected, 'false');
  assert.equal(normalizeEvent({ type: 'assert', assertType: 'visible', expected: 'ignored', target: t }).expected, '');
  assert.equal(normalizeEvent({ type: 'assert', assertType: 'textEquals', expected: 'y'.repeat(500), target: t }).expected.length, 300);
  const url = normalizeEvent({ type: 'assert', assertType: 'urlContains', expected: '/view', target: t });
  assert.equal(url.target, null, 'urlContains is about the page, not an element');
  assert.equal(url.auto, false);
});

test('REC-05 step text for each assert type', () => {
  const target = { role: 'combobox', label: 'Stage' };
  const d = (assertType, expected) => describeEvent({ type: 'assert', assertType, expected, target });
  assert.equal(d('visible'), 'Check combobox "Stage" is visible');
  assert.equal(d('hidden'), 'Check combobox "Stage" is hidden');
  assert.equal(d('textEquals', 'Qualification'), 'Check text of combobox "Stage" equals "Qualification"');
  assert.equal(d('textContains', 'Qual'), 'Check text of combobox "Stage" contains "Qual"');
  assert.equal(d('valueEquals', 'Qualification'), 'Check value of combobox "Stage" equals "Qualification"');
  assert.equal(d('enabled'), 'Check combobox "Stage" is enabled');
  assert.equal(d('disabled'), 'Check combobox "Stage" is disabled');
  assert.equal(d('checked', 'true'), 'Check combobox "Stage" is checked');
  assert.equal(d('checked', 'false'), 'Check combobox "Stage" is not checked');
  assert.equal(d('count', '1'), 'Check combobox "Stage" matches 1 element');
  assert.equal(d('count', '3'), 'Check combobox "Stage" matches 3 elements');
  assert.equal(describeEvent({ type: 'assert', assertType: 'urlContains', expected: '/view', target: null }), 'Check the URL contains "/view"');
});
