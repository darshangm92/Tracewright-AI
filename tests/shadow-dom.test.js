// SF-06 / REC-14 open shadow roots (content/interactions.js) and the real-org selector values of 2026-12-12
// (shared/sf-config.js). The CPQ Quote Line Editor uses native shadow DOM: toolbar actions, the table, its header,
// every row and every line-actions menu sit in their own open shadow root. Lightning pages use LWC synthetic shadow,
// which an isolated-world content script sees as plain DOM; the light-DOM tests below pin that behavior.
//
// A small fake DOM with real shadow boundaries: `matches` and `querySelectorAll` stay inside one tree (like the
// browser), `getRootNode()` stops at a shadow root, and a shadow root's `host` leads out of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interactions as I, sfConfig } from '../shared/dual.js';

// ------------------------------------------------------------------ fake DOM

/** Compound selectors only (tag, #id, .class, [attr], [attr="v"]); descendant combinators within one tree. */
function matchCompound(n, comp) {
  const m = /^([a-z][\w-]*|\*)?((?:#[\w-]+|\.[\w-]+|\[[^\]]+\])*)$/i.exec(comp);
  if (!m) return false;
  if (m[1] && m[1] !== '*' && n.tagName.toLowerCase() !== m[1].toLowerCase()) return false;
  for (const part of m[2].match(/#[\w-]+|\.[\w-]+|\[[^\]]+\]/g) || []) {
    if (part[0] === '#' && n.getAttribute('id') !== part.slice(1)) return false;
    if (part[0] === '.' && !(n.getAttribute('class') || '').split(/\s+/).includes(part.slice(1))) return false;
    if (part[0] === '[') {
      const a = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
      if (!a) return false;
      const v = n.getAttribute(a[1]);
      if (v == null || (a[2] != null && v !== a[2])) return false;
    }
  }
  return true;
}
function matchSel(n, sel) {
  return sel.split(',').some((alt) => {
    const comps = alt.trim().match(/(?:[^\s[]+|\[[^\]]*\])+/g) || [];
    if (!comps.length || !matchCompound(n, comps[comps.length - 1])) return false;
    let node = n;
    for (let i = comps.length - 2; i >= 0; i--) {
      node = node.parentElement;
      while (node && !matchCompound(node, comps[i])) node = node.parentElement;
      if (!node) return false;
    }
    return true;
  });
}

class Node0 {
  constructor() { this.children = []; this.parentNode = null; }
  append(...kids) { for (const k of kids) { k.parentNode = this; this.children.push(k); } return this; }
  querySelectorAll(sel) {
    const out = [];
    const walk = (p) => { for (const c of p.children) { if (matchSel(c, sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  get textContent() { return this.children.map((c) => c.textContent).join(' '); }
  getRootNode() { let r = this; while (r.parentNode) r = r.parentNode; return r; }
  compareDocumentPosition(other) {
    const root = this.getRootNode();
    if (root !== other.getRootNode()) return 1; // disconnected
    const order = [];
    const walk = (p) => { for (const c of p.children) { order.push(c); walk(c); } };
    walk(root);
    return order.indexOf(other) > order.indexOf(this) ? 4 : 2;
  }
}
class FakeRoot extends Node0 {
  constructor(host) { super(); this.nodeType = host ? 11 : 9; this.host = host || undefined; }
}
class FakeEl extends Node0 {
  constructor(tag, attrs = {}, text = '') { super(); this.nodeType = 1; this.tagName = tag.toUpperCase(); this.attrs = attrs; this.text = text; this.shadowRoot = null; }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get textContent() { return [this.text, super.textContent].filter(Boolean).join(' '); }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
  hasAttribute(n) { return n in this.attrs; }
  matches(sel) { return matchSel(this, sel); }
  attachShadow(...kids) { this.shadowRoot = new FakeRoot(this); this.shadowRoot.append(...kids); return this; }
}
const h = (tag, attrs, ...kids) => {
  const text = kids.filter((k) => typeof k === 'string').join(' ');
  return new FakeEl(tag, attrs || {}, text).append(...kids.filter((k) => typeof k !== 'string'));
};
const input = (value, attrs = {}) => Object.assign(h('input', { type: 'number', ...attrs }), { type: 'number', value: String(value) });

/** The real line editor's shape (2026-12-12): every part in its own open shadow root. */
function cpqEditor() {
  const action = (name) => h('sb-custom-action', { name }).attachShadow(name === 'Separator' ? h('span') : h('paper-button', { id: 'mainButton', role: 'button' }, name));
  const lineActions = (...names) => h('sf-line-actions').attachShadow(...names.map((n, i) => h('button', { id: `actionButton${i}`, name: n }, '⋮')));
  const header = h('sf-le-table-header').attachShadow(
    h('div', { class: 'th', field: 'SBQQ__ProductCode__c' }, 'Product Code'),
    h('div', { class: 'th', field: 'SBQQ__ProductName__c' }, 'Product Name'),
    h('div', { class: 'th', field: 'SBQQ__Quantity__c' }, 'Quantity'),
    h('div', { class: 'th', field: 'SBQQ__NetTotal__c' }, 'Net Total'),
  );
  const row = (i, code, name, qty, total, actions) => h('sf-le-table-row', { 'data-index': String(i) }).attachShadow(
    h('div', { class: 'td', field: 'SBQQ__ProductCode__c' }, code),
    h('div', { class: 'td', field: 'SBQQ__ProductName__c' }, name),
    h('div', { class: 'td', field: 'SBQQ__Quantity__c' }, input(qty, { 'aria-label': 'Quantity' })),
    h('div', { class: 'td', field: 'SBQQ__NetTotal__c' }, total),
    h('div', { class: 'td' }, actions),
  );
  const rows = [
    row(0, 'WID-100', 'Widget Standard', 10, '1000.00', lineActions('Add To Favorites', 'Clone Line', 'Delete Line', 'View Rate Card')),
    row(1, 'WID-200', 'Widget Premium', 5, '1250.00', lineActions('Add To Favorites', 'Clone Line', 'Delete Line', 'View Rate Card')),
    row(2, 'HUB-500', 'Controller Hub', 1, '500.00', lineActions('Reconfigure Line', 'Clone Line', 'Delete Line')),
  ];
  const table = h('sf-standard-table').attachShadow(header, ...rows);
  const toolbar = ['Add Group', 'Ungroup', 'Separator', 'Delete Lines', 'Quick Save', 'Calculate', 'Cancel', 'Save'].map(action);
  const hiddenSearch = h('input', { type: 'search', placeholder: 'Search Products' });
  const app = h('sb-app').attachShadow(h('div', { class: 'toolbar' }, ...toolbar), hiddenSearch, table);
  const doc = new FakeRoot(null).append(h('html', {}, h('body', {}, app)));
  const btn = (r, name) => r.shadowRoot.querySelector('sf-line-actions').shadowRoot.querySelector(`button[name="${name}"]`);
  return { doc, app, table, header, rows, toolbar, hiddenSearch, btn };
}

// ------------------------------------------------------------------ selector splitting and matching

test('SF-06 selectorParts: top-level commas and descendant combinators; quotes, brackets and child combinators stay whole', () => {
  assert.deepEqual(I.selectorParts('sf-line-actions button[name="Clone Line"]'), [['sf-line-actions', 'button[name="Clone Line"]']]);
  assert.deepEqual(I.selectorParts('sb-custom-actions > paper-button#firstItem'), [['sb-custom-actions > paper-button#firstItem']]);
  assert.deepEqual(I.selectorParts('a >b  c, d[x="1, 2"]'), [['a >b', 'c'], ['d[x="1, 2"]']]);
  assert.deepEqual(I.selectorParts('[role="dialog"]:not(#auraError .x)'), [['[role="dialog"]:not(#auraError .x)']]);
  assert.deepEqual(I.selectorParts(''), []);
});

test('SF-06 a plain query finds nothing in the line editor; deepAll walks open shadow roots in tree order', () => {
  const { doc, rows } = cpqEditor();
  assert.equal(doc.querySelectorAll('paper-button').length, 0, 'the real-org symptom: 0 paper-button elements');
  assert.equal(I.deepAll(doc, ['paper-button']).length, 7, 'every toolbar button except the separator');
  assert.deepEqual(I.deepAll(doc, ['sf-le-table-header [field]']).map((n) => n.getAttribute('field')),
    ['SBQQ__ProductCode__c', 'SBQQ__ProductName__c', 'SBQQ__Quantity__c', 'SBQQ__NetTotal__c']);
  // Shadow-including tree order across trees: the header's fields, then row 0's cells, then row 1's.
  const fields = I.deepAll(doc, ['[field]']);
  assert.equal(fields.length, 4 + 3 * 4);
  assert.equal(fields[4].textContent, 'WID-100');
  assert.equal(fields[8].textContent, 'WID-200');
  assert.equal(I.deepAll(rows[1], ['input,select,textarea'])[0].value, '5');
});

test('SF-06 composedContains and matchesComposed cross shadow boundaries; plain matches does not', () => {
  const { table, rows, btn } = cpqEditor();
  const clone = btn(rows[0], 'Clone Line');
  assert.equal(clone.matches('sf-line-actions button[name="Clone Line"]'), false);
  assert.equal(I.matchesComposed(clone, 'sf-line-actions button[name="Clone Line"]'), true);
  assert.equal(I.matchesComposed(clone, 'sf-line-actions button[name="Delete Line"]'), false);
  assert.equal(I.matchesComposed(clone, 'sf-standard-table sf-le-table-row button'), true);
  assert.equal(I.matchesComposed(clone, 'sb-product-config button'), false);
  assert.equal(I.composedContains(table, clone), true);
  assert.equal(I.composedContains(rows[1], clone), false);
  assert.equal(I.composedParent(rows[0].shadowRoot.children[0]), rows[0]);
});

// ------------------------------------------------------------------ CPQ actions (real-org values)

test('SF-06 CPQ actions on real markup: toolbar sb-custom-action and line actions match through shadow roots', () => {
  const { toolbar, rows, btn } = cpqEditor();
  const cpq = sfConfig.cpq;
  const inner = (name) => toolbar.find((a) => a.getAttribute('name') === name).shadowRoot.querySelector('paper-button');
  // Matched by selector alone (no name): the control's own host is sb-custom-action[name=...].
  for (const name of ['Add Group', 'Ungroup', 'Delete Lines', 'Quick Save', 'Calculate', 'Cancel', 'Save']) {
    assert.equal(I.matchCpqAction('', (s) => I.insideMatch(inner(name), s), '', cpq), name, name);
  }
  // Text-less line actions: only the cross-shadow selector names them.
  assert.equal(I.matchCpqAction('⋮', (s) => I.insideMatch(btn(rows[0], 'Clone Line'), s), '', cpq), 'Clone Lines');
  assert.equal(I.matchCpqAction('⋮', (s) => I.insideMatch(btn(rows[0], 'Delete Line'), s), '', cpq), 'Delete Lines');
  assert.equal(I.matchCpqAction('⋮', (s) => I.insideMatch(btn(rows[2], 'Reconfigure Line'), s), '', cpq), 'Reconfigure Line');
  assert.equal(I.matchCpqAction('⋮', (s) => I.insideMatch(btn(rows[0], 'View Rate Card'), s), '', cpq), '', 'not a configured action');
  // Before this change the content script tested el.matches: none of these matched.
  assert.equal(I.matchCpqAction('⋮', (s) => btn(rows[0], 'Clone Line').matches(s), '', cpq), '');
  // Singular labels from the line-actions menu.
  assert.equal(I.matchCpqAction('Clone Line', () => false, '', cpq), 'Clone Lines');
  assert.equal(I.matchCpqAction('Delete Line', () => false, '', cpq), 'Delete Lines');
});

test('SF-06 Product Selection and Configure Products buttons (real-org ids), screen-limited where configured', () => {
  const cpq = sfConfig.cpq;
  const pbtn = (id, label, host) => { const b = h('paper-button', { id, role: 'button' }, label); h(host).attachShadow(b); return b; };
  const plSelect = pbtn('plSelect', 'Select', 'sb-product-lookup');
  assert.equal(I.matchCpqAction('', (s) => I.insideMatch(plSelect, s), 'productSelection', cpq), 'Select');
  assert.equal(I.matchCpqAction('Select & Add More', () => false, 'productSelection', cpq), 'Select');
  assert.equal(I.matchCpqAction('Select & Add More', () => false, '', cpq), '', 'Select is a Product Selection action only');
  const pcSave = pbtn('pcSave', 'Save', 'sb-product-config');
  assert.equal(I.matchCpqAction('', (s) => I.insideMatch(pcSave, s), 'configureProducts', cpq), 'Save');
  const pcCancel = pbtn('pcCancel', 'Cancel', 'sb-product-config');
  assert.equal(I.matchCpqAction('', (s) => I.insideMatch(pcCancel, s), 'configureProducts', cpq), 'Cancel');
  const apply = pbtn('firstItem', 'Apply Rules', 'sb-custom-actions');
  assert.equal(I.matchCpqAction('', (s) => I.insideMatch(apply, s), 'configureProducts', cpq), 'Apply Rules');
  assert.equal(I.matchCpqAction('', (s) => I.insideMatch(apply, s), '', cpq), '', 'Apply Rules only on Configure Products');
});

// ------------------------------------------------------------------ REC-14 grid on real markup, and Lightning unchanged

test('REC-14 gridCellInfo on the real line editor: row key from SBQQ__ProductCode__c through nested shadow roots', () => {
  const { table, rows, btn } = cpqEditor();
  const qty = rows[1].shadowRoot.querySelector('input');
  const gi = I.gridCellInfo(qty, sfConfig);
  assert.equal(gi.grid, table);
  assert.equal(gi.row, rows[1]);
  assert.deepEqual(
    { rowKey: gi.rowKey, rowKeyFrom: gi.rowKeyFrom, rowKeyColumn: gi.rowKeyColumn, rowLabel: gi.rowLabel, column: gi.column, columnField: gi.columnField, isHeaderRow: gi.isHeaderRow },
    { rowKey: 'WID-200', rowKeyFrom: 'column', rowKeyColumn: 'Product Code', rowLabel: 'Widget Premium', column: 'Quantity', columnField: 'SBQQ__Quantity__c', isHeaderRow: false },
  );
  // A line action keeps its row; it is in no [field] cell.
  const act = I.gridCellInfo(btn(rows[2], 'Reconfigure Line'), sfConfig);
  assert.equal(act.rowKey, 'HUB-500');
  assert.equal(act.cell, null);
});

test('SF-06 lineEditorGrid and lineSnapshot on the real line editor', () => {
  const { doc, app, table, rows } = cpqEditor();
  const roots = [doc, app.shadowRoot];
  const visible = () => true;
  assert.equal(I.lineEditorGrid(roots, sfConfig, visible), table);
  const s = I.lineSnapshot(table, sfConfig, visible);
  assert.deepEqual(s.columns.map((c) => [c.field, c.quantity, c.price]), [
    ['SBQQ__ProductCode__c', false, false], ['SBQQ__ProductName__c', false, false], ['SBQQ__Quantity__c', true, false], ['SBQQ__NetTotal__c', false, true],
  ]);
  assert.deepEqual(s.lines, [
    { rowKey: 'WID-100', rowLabel: 'Widget Standard', quantity: '10', prices: { 'Net Total': '1000.00' } },
    { rowKey: 'WID-200', rowLabel: 'Widget Premium', quantity: '5', prices: { 'Net Total': '1250.00' } },
    { rowKey: 'HUB-500', rowLabel: 'Controller Hub', quantity: '1', prices: { 'Net Total': '500.00' } },
  ]);
  assert.equal(rows.length, 3);
});

test('REC-14 light-DOM grids (Lightning, synthetic shadow) read as before', () => {
  const cell = (role, attrs, text) => h('span', { role, ...attrs }, text);
  const qty = input(3, { 'aria-label': 'Quantity' });
  const grid = h('div', { role: 'grid', 'aria-label': 'Lines' },
    h('div', { role: 'row' }, cell('columnheader', {}, 'Product Code'), cell('columnheader', {}, 'Product Name'), cell('columnheader', {}, 'Quantity')),
    h('div', { role: 'row', 'aria-rowindex': '2' }, cell('gridcell', {}, 'P-1'), cell('gridcell', {}, 'Phone'), h('span', { role: 'gridcell' }, qty)),
  );
  new FakeRoot(null).append(h('body', {}, grid));
  const gi = I.gridCellInfo(qty, sfConfig);
  assert.equal(gi.gridName, 'Lines');
  assert.deepEqual([gi.rowKey, gi.rowLabel, gi.column, gi.isHeaderRow], ['P-1', 'Phone', 'Quantity', false]);
  const s = I.lineSnapshot(grid, sfConfig, () => true);
  assert.deepEqual(s.lines, [{ rowKey: 'P-1', rowLabel: 'Phone', quantity: '3', prices: {} }]);
});

test('REC-14 a row\'s cells are its own: a nested child row\'s cells are not read as the parent\'s', () => {
  // Deep queries reach further than before, so cells are kept only when their nearest row is this row.
  const child = h('div', { role: 'row' }, h('span', { role: 'gridcell', field: 'SBQQ__ProductCode__c' }, 'OPT-1'));
  const parent = h('div', { role: 'row' }, h('span', { role: 'gridcell', field: 'SBQQ__ProductName__c' }, 'Hub'), child);
  const grid = h('div', { role: 'grid' }, parent);
  new FakeRoot(null).append(grid);
  assert.equal(I.gridCellInfo(parent.children[0], sfConfig).rowKey, 'Hub', 'not the child row\'s product code');
  assert.equal(I.gridCellInfo(child.children[0], sfConfig).rowKey, 'OPT-1');
});

// ------------------------------------------------------------------ frame and screen detection

test('SF-03 SF-06 the redirected line editor page /apex/sb is a CPQ frame; screens count visible markers only', () => {
  assert.equal(I.isCpqFrame({ pathname: '/apex/sb', host: 'acme.vf.force.com' }, sfConfig), true);
  assert.equal(I.isCpqFrame({ pathname: '/apex/sbx', host: 'acme.vf.force.com' }, sfConfig), false);
  assert.equal(I.isCpqFrame({ pathname: '/apex/sb', host: 'acme--sbqq.develop.vf.force.com' }, sfConfig), true);
  const { doc, app, hiddenSearch } = cpqEditor();
  const roots = [doc, app.shadowRoot];
  // The line editor keeps a hidden "Search Products" input: it must not make the screen Product Selection.
  assert.equal(I.cpqScreen(roots, sfConfig, (n) => n !== hiddenSearch), '');
  assert.equal(I.cpqScreen(roots, sfConfig, () => true), 'productSelection');
  const feature = h('sb-product-feature', { name: 'Panels' });
  const config = h('sb-product-config').attachShadow(feature);
  const croots = [new FakeRoot(null).append(config), config.shadowRoot];
  assert.equal(I.cpqScreen(croots, sfConfig, () => true), 'configureProducts');
});

// ------------------------------------------------------------------ sf-config values confirmed on 2026-12-12

test('SF-06 REC-06 sf-config real-org values: confirmed selectors first, old ones kept as fallbacks', () => {
  const c = sfConfig;
  assert.deepEqual(c.cpqLineEditorPages, ['sbqq__sb', 'sb']);
  const action = (n) => c.cpq.actions.find((a) => a.name === n);
  for (const n of ['Save', 'Cancel', 'Quick Save', 'Calculate', 'Add Group', 'Delete Lines', 'Add Products', 'Ungroup']) {
    assert.ok(action(n).selectors.includes(`sb-custom-action[name="${n}"]`), n);
  }
  assert.ok(action('Save').selectors.includes('paper-button#pcSave'));
  assert.ok(action('Cancel').selectors.includes('paper-button#pcCancel'));
  assert.ok(!c.cpq.actions.some((a) => a.selectors.some((s) => s.includes('Separator'))));
  assert.ok(action('Select').selectors.includes('paper-button#plSelect'));
  assert.ok(action('Select').labels.includes('Select & Add More'));
  assert.deepEqual(action('Reconfigure Line').selectors, ['sf-line-actions button[name="Reconfigure Line"]']);
  assert.deepEqual(c.cpq.screens.configureProducts.slice(0, 2), ['sb-attribute-item', 'sb-product-feature']);
  assert.ok(c.cpq.screens.configureProducts.includes('sb-feature'), 'fixture marker kept');
  assert.ok(c.grid.roots.includes('sf-standard-table') && c.grid.rows.includes('sf-le-table-row'));
  assert.ok(c.grid.cells.includes('div.td[field]') && c.grid.headers.includes('sf-le-table-header [field]'));
  assert.equal(c.grid.columnFieldAttr, 'field');
  assert.deepEqual(c.observe.toast, ['.forceToastMessage', '.slds-notify_toast']);
  assert.equal(c.observe.toastSelectors.success[0], '.slds-theme--success');
  assert.deepEqual(c.observe.modal, ['[role="dialog"]:not(#auraError)', '.slds-modal', 'section[role="dialog"]']);
  assert.deepEqual(c.observe.errorSummarySelectors, ['records-record-edit-error', '.pageLevelErrors']);
  assert.equal(c.field.required[0], 'abbr.slds-required');
  assert.equal(c.context.pathCurrent[0], '.slds-path__item.slds-is-current .slds-path__title');
});
