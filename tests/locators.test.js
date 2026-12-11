import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locators, sfConfig } from '../shared/dual.js';
import { locatorText } from '../shared/steps.js';

const { compileUnstable, isUnstableValue, isIgnoredAttribute, rankCandidates, rankFor, implicitRole, cleanText, isTextBased, stripRequired, SCORES, SCOPE_PENALTY } = locators;
const compiled = compileUnstable(sfConfig.unstablePatterns);

test('REC-04 unstable values: Aura ids, numeric suffixes, window-n, 3+ digit runs, hex hashes', () => {
  for (const v of ['12:345;a', '1:0;a', 'input-123', 'combobox-button-45', 'help-message-12', 'window-3', 'row123abc', 'a1b2c3d4e5f6', 'deadbeef1']) {
    assert.equal(isUnstableValue(v, compiled), true, v);
  }
});

test('REC-04 stable values are kept', () => {
  for (const v of ['save-button', 'Opportunity Name', 'SaveEdit', 'acct-list', 'pw-field', 'lead-source', 'sb-frame', 'qty1', 'StageName']) {
    assert.equal(isUnstableValue(v, compiled), false, v);
  }
  assert.equal(isUnstableValue('', compiled), false);
  assert.equal(isUnstableValue(null, compiled), false);
});

test('REC-04 invalid user patterns are skipped, not thrown', () => {
  const c = compileUnstable(['(', '^x-\\d$']);
  assert.equal(c.length, 1);
  assert.equal(isUnstableValue('x-1', c), true);
});

test('REC-04 attributes starting with lwc-, data-aura-, data-lwc are ignored', () => {
  for (const a of ['lwc-66unc5et7fb', 'data-aura-rendered-by', 'data-lwc-host', 'LWC-x']) assert.equal(isIgnoredAttribute(a, sfConfig.ignoredAttributePrefixes), true, a);
  for (const a of ['data-testid', 'name', 'id']) assert.equal(isIgnoredAttribute(a, sfConfig.ignoredAttributePrefixes), false, a);
});

test('REC-04 ranking: unstable attribute candidates dropped, unique first, then by score', () => {
  const ranked = rankCandidates([
    { strategy: 'css', value: 'div > button', score: SCORES.cssPath, matchCount: 1, fragile: true },
    { strategy: 'id', value: 'combobox-button-45', css: '#combobox-button-45', score: SCORES.id, matchCount: 1, checkStable: true },
    { strategy: 'text', value: 'Save', score: SCORES.text, matchCount: 2 },
    { strategy: 'role', role: 'button', name: 'Save', value: 'button', score: SCORES.role, matchCount: 1 },
    { strategy: 'testid', attr: 'data-testid', value: 'save-opportunity', score: SCORES.testid, matchCount: 1, checkStable: true },
    { strategy: 'name', value: 'SaveEdit', css: 'button[name="SaveEdit"]', score: SCORES.name, matchCount: 1, checkStable: true },
  ], compiled);
  assert.deepEqual(ranked.map((c) => c.strategy), ['role', 'testid', 'name', 'css', 'text']);
  assert.ok(ranked.every((c) => !('checkStable' in c)));
  assert.ok(!ranked.some((c) => c.value === 'combobox-button-45'), 'no unstable id in candidates');
});

test('REC-04 owner decision 7: role + exact name, then stable attributes, then text, then structural CSS', () => {
  const s = SCORES;
  assert.ok(s.role > s.testid && s.testid > s.sfField && s.sfField > s.id && s.id >= s.name && s.name > s.attr);
  assert.ok(s.attr > s.label && s.label > s.placeholder && s.placeholder > s.title && s.title > s.text && s.text > s.cssPath);
  assert.ok(s.role - SCOPE_PENALTY > s.testid, 'a scoped role locator still beats a test id');
});

test('REC-04 owner decision 7: uniqueness beats kind; a non-unique role locator loses to a unique scoped one', () => {
  const ranked = rankCandidates([
    { strategy: 'role', role: 'button', name: 'New', value: 'button', score: SCORES.role, matchCount: 2, totalCount: 2 },
    { strategy: 'role', role: 'button', name: 'New', value: 'button', score: SCORES.role - SCOPE_PENALTY, matchCount: 1, totalCount: 1, scope: { selector: 'article', name: 'Quotes' } },
    { strategy: 'css', value: 'article:nth-of-type(2) > button', score: SCORES.cssPath, matchCount: 1, fragile: true },
  ], compiled);
  assert.equal(ranked[0].scope.name, 'Quotes');
  assert.equal(ranked[1].strategy, 'css');
  assert.equal(ranked[2].matchCount, 2);
});

test('REC-04 owner decision 7: Selenium order puts CSS attributes first, exact text second (light DOM only)', () => {
  const cands = [
    { strategy: 'role', role: 'button', name: 'Save', score: SCORES.role, matchCount: 1 },
    { strategy: 'id', value: 'pcSave', css: '#pcSave', score: SCORES.id, matchCount: 1 },
    { strategy: 'title', value: 'Save', score: SCORES.title, matchCount: 1 },
    { strategy: 'css', value: 'div > button', score: SCORES.cssPath, matchCount: 1 },
    { strategy: 'attr', attr: 'field', value: 'SBQQ__Quantity__c', score: SCORES.attr, matchCount: 3 },
  ];
  assert.deepEqual(rankFor(cands, 'playwright').map((c) => c.strategy), ['role', 'id', 'title', 'css', 'attr']);
  assert.deepEqual(rankFor(cands, 'selenium').map((c) => c.strategy), ['id', 'role', 'title', 'css', 'attr']);
  // Inside a shadow root, exact text by XPath is not available, so text drops to the attribute group (by score).
  const textCands = [
    { strategy: 'text', value: 'Save', score: SCORES.text, matchCount: 1 },
    { strategy: 'placeholder', value: 'Search', score: SCORES.placeholder, matchCount: 1 },
    { strategy: 'id', value: 'pcSave', score: SCORES.id, matchCount: 1 },
  ];
  assert.deepEqual(rankFor(textCands, 'selenium').map((c) => c.strategy), ['id', 'text', 'placeholder']);
  assert.deepEqual(rankFor(textCands, 'selenium', { inShadow: true }).map((c) => c.strategy), ['id', 'placeholder', 'text']);
});

test('REC-04 text-based strategies (for the non-English warning)', () => {
  assert.equal(isTextBased({ strategy: 'role' }), true);
  assert.equal(isTextBased({ strategy: 'label' }), true);
  assert.equal(isTextBased({ strategy: 'testid' }), false);
  assert.equal(isTextBased(undefined), false);
});

test('REC-03 implicit roles', () => {
  assert.equal(implicitRole('BUTTON', {}), 'button');
  assert.equal(implicitRole('a', { href: '/x' }), 'link');
  assert.equal(implicitRole('a', {}), '');
  assert.equal(implicitRole('input', { type: 'checkbox' }), 'checkbox');
  assert.equal(implicitRole('input', {}), 'textbox');
  assert.equal(implicitRole('input', { type: 'submit' }), 'button');
  assert.equal(implicitRole('input', { type: 'number' }), 'spinbutton');
  assert.equal(implicitRole('select', {}), 'combobox');
  assert.equal(implicitRole('select', { multiple: '' }), 'listbox');
  assert.equal(implicitRole('textarea', {}), 'textbox');
  assert.equal(implicitRole('h2', {}), 'heading');
});

test('REC-03 text is collapsed and cut to 80 characters', () => {
  assert.equal(cleanText('  a \n  b  '), 'a b');
  assert.equal(cleanText('x'.repeat(100)).length, 80);
});

test('REC-03 the required-field "*" marker is not part of a label', () => {
  assert.equal(stripRequired('*Opportunity Name'), 'Opportunity Name');
  assert.equal(stripRequired('* Stage'), 'Stage');
  assert.equal(stripRequired('Discount *'), 'Discount *');
});

test('REC-04 locator notation shows scope, exact names and the visible-only filter', () => {
  assert.equal(locatorText({ strategy: 'role', role: 'button', name: 'Save', exact: true, matchCount: 1, totalCount: 2 }), 'role=button[name="Save", exact] (visible only)');
  assert.equal(locatorText({ strategy: 'role', role: 'button', name: 'New', exact: true, matchCount: 1, totalCount: 1, scope: { selector: 'article', name: 'Quotes' } }), 'scope=article[name="Quotes"] >> role=button[name="New", exact]');
  assert.equal(locatorText({ strategy: 'attr', attr: 'field', css: '[field="SBQQ__Quantity__c"]', ancestor: true, inner: 'spinbutton', matchCount: 1 }), 'css=[field="SBQQ__Quantity__c"] >> spinbutton');
});
