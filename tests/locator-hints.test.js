// AUTO-06 / owner decision 7: locator hints per framework and language (shared/locator-hints.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locatorHint, xpathLiteral, cssToXPath, stringLiteral, checkStateHint } from '../shared/locator-hints.js';
import { FRAMEWORKS } from '../shared/constants.js';
import { sfConfig } from '../shared/dual.js';

const PAIRS = Object.entries(FRAMEWORKS).flatMap(([fw, f]) => f.languages.map((l) => [fw, l]));

// The "Save" click as the fixture records it: unique among visible buttons, a hidden mobile copy also matches.
const SAVE = {
  type: 'click', framePath: [],
  target: {
    tag: 'button', text: 'Save', accessibleName: 'Save', ariaLabel: '', shadowPath: [], checkState: '',
    candidates: [
      { strategy: 'role', role: 'button', name: 'Save', exact: true, matchCount: 1, totalCount: 2, score: 95 },
      { strategy: 'testid', attr: 'data-testid', value: 'save-opportunity', css: '[data-testid="save-opportunity"]', matchCount: 1, totalCount: 1, score: 90 },
      { strategy: 'name', value: 'SaveEdit', css: 'button[name="SaveEdit"]', matchCount: 1, totalCount: 2, score: 85 },
    ],
  },
};

// The related-list "New" in the Quotes card, inside the CPQ-like frame: only unique once scoped.
const NEW_IN_FRAME = {
  type: 'click', framePath: [{ selector: 'iframe[name="sb-frame"]', shadowPath: [] }],
  target: {
    tag: 'button', text: 'New', accessibleName: 'New', ariaLabel: '', shadowPath: [], checkState: '',
    candidates: [
      { strategy: 'role', role: 'button', name: 'New', exact: true, matchCount: 1, totalCount: 1, unscopedCount: 2, scope: { selector: 'article', name: 'Quotes', nameFrom: 'heading' }, score: 92 },
      { strategy: 'role', role: 'button', name: 'New', exact: true, matchCount: 2, totalCount: 2, score: 95 },
    ],
  },
};

test('AUTO-01 every framework and language pair renders a hint', () => {
  assert.equal(PAIRS.length, 9);
  for (const [fw, lang] of PAIRS) {
    const h = locatorHint(SAVE, fw, lang);
    assert.ok(h.code, `${fw} ${lang}`);
    assert.equal(h.unique, true);
    assert.deepEqual(h.gaps, []);
  }
  assert.throws(() => locatorHint(SAVE, 'selenium', 'TypeScript'), /Unsupported/);
  assert.equal(locatorHint({ type: 'navigate', target: null }, 'playwright', 'TypeScript'), null);
});

test('AUTO-06 decision 7 Playwright: role + exact name, visible-only filter when hidden copies match, never .first()', () => {
  const code = (lang) => locatorHint(SAVE, 'playwright', lang).code;
  assert.equal(code('TypeScript'), "page.getByRole('button', { name: 'Save', exact: true }).filter({ visible: true })");
  assert.equal(code('JavaScript'), "page.getByRole('button', { name: 'Save', exact: true }).filter({ visible: true })");
  assert.equal(code('Python'), 'page.get_by_role("button", name="Save", exact=True).filter(visible=True)');
  assert.equal(code('Java'), 'page.getByRole(AriaRole.BUTTON, new Page.GetByRoleOptions().setName("Save").setExact(true)).filter(new Locator.FilterOptions().setVisible(true))');
  assert.equal(code('C#'), 'Page.GetByRole(AriaRole.Button, new() { Name = "Save", Exact = true }).Filter(new() { Visible = true })');
  const h = locatorHint(SAVE, 'playwright', 'TypeScript');
  assert.equal(h.visibleOnly, true);
  assert.match(h.notes.join(' '), /1 hidden copy also match/);
});

test('AUTO-06 decision 7 Selenium: stable attribute first, through visibleUnique, By per language', () => {
  const code = (lang) => locatorHint(SAVE, 'selenium', lang).code;
  assert.equal(code('Java'), 'visibleUnique(driver, By.cssSelector("[data-testid=\\"save-opportunity\\"]"))');
  assert.equal(code('Python'), 'visible_unique(driver, (By.CSS_SELECTOR, "[data-testid=\\"save-opportunity\\"]"))');
  assert.equal(code('JavaScript'), "await visibleUnique(driver, By.css('[data-testid=\"save-opportunity\"]'))");
  assert.equal(code('C#'), 'VisibleUnique(driver, By.CssSelector("[data-testid=\\"save-opportunity\\"]"))');
  assert.equal(locatorHint(SAVE, 'selenium', 'Java').strategy, 'testid');
});

test('AUTO-06 decision 7 scope first, then match: a frame chain plus the named container', () => {
  assert.equal(locatorHint(NEW_IN_FRAME, 'playwright', 'TypeScript').code,
    "page.frameLocator('iframe[name=\"sb-frame\"]').locator('article').filter({ has: page.getByRole('heading', { name: 'Quotes', exact: true }), visible: true }).getByRole('button', { name: 'New', exact: true })");
  assert.equal(locatorHint(NEW_IN_FRAME, 'playwright', 'Java').code,
    'page.frameLocator("iframe[name=\\"sb-frame\\"]").locator("article").filter(new Locator.FilterOptions().setHas(page.getByRole(AriaRole.HEADING, new Page.GetByRoleOptions().setName("Quotes").setExact(true))).setVisible(true)).getByRole(AriaRole.BUTTON, new Locator.GetByRoleOptions().setName("New").setExact(true))');
  const sj = locatorHint(NEW_IN_FRAME, 'selenium', 'Java');
  assert.deepEqual(sj.setup, ['driver.switchTo().frame(visibleUnique(driver, By.cssSelector("iframe[name=\\"sb-frame\\"]")));']);
  assert.equal(sj.code, `visibleUnique(visibleUnique(driver, By.xpath("//article[.//*[normalize-space(.)='Quotes']]")), By.xpath(".//button[normalize-space(.)='New']"))`);
  const sjs = locatorHint(NEW_IN_FRAME, 'selenium', 'JavaScript');
  assert.deepEqual(sjs.setup, ["await driver.switchTo().frame(await visibleUnique(driver, By.css('iframe[name=\"sb-frame\"]')));"]);
  assert.equal(sjs.code, `await visibleUnique(await visibleUnique(driver, By.xpath('//article[.//*[normalize-space(.)="Quotes"]]')), By.xpath('.//button[normalize-space(.)="New"]'))`);
  assert.deepEqual(locatorHint(NEW_IN_FRAME, 'selenium', 'Python').setup, ['driver.switch_to.frame(visible_unique(driver, (By.CSS_SELECTOR, "iframe[name=\\"sb-frame\\"]")))']);
  assert.deepEqual(locatorHint(NEW_IN_FRAME, 'selenium', 'C#').setup, ['driver.SwitchTo().Frame(VisibleUnique(driver, By.CssSelector("iframe[name=\\"sb-frame\\"]")));']);
  for (const [fw, lang] of PAIRS) assert.match(locatorHint(NEW_IN_FRAME, fw, lang).notes.join(' '), /scope first, then match/);
});

test('AUTO-06 decision 7 a scope named by aria-label is part of the container selector', () => {
  const e = { type: 'click', framePath: [], target: { tag: 'button', text: 'Save', shadowPath: [], candidates: [
    { strategy: 'role', role: 'button', name: 'Save', matchCount: 1, totalCount: 1, scope: { selector: '[role="dialog"]:not(#auraError)', name: 'Edit Quote', nameFrom: 'aria-label' } },
  ] } };
  assert.equal(locatorHint(e, 'playwright', 'TypeScript').code,
    "page.locator('[role=\"dialog\"]:not(#auraError)[aria-label=\"Edit Quote\"]').filter({ visible: true }).getByRole('button', { name: 'Save', exact: true })");
  assert.equal(locatorHint(e, 'selenium', 'Java').code,
    'visibleUnique(visibleUnique(driver, By.cssSelector("[role=\\"dialog\\"]:not(#auraError)[aria-label=\\"Edit Quote\\"]")), By.xpath(".//button[normalize-space(.)=\'Save\']"))');
});

test('AUTO-06 closed shadow roots are gaps in every framework; open ones are pierced (Playwright) or crossed (Selenium)', () => {
  const closed = { type: 'change', framePath: [], target: { tag: 'textarea', shadowPath: [{ host: 'c-secret-note', tag: 'c-secret-note', closed: true }], candidates: [{ strategy: 'label', value: 'Private Note', matchCount: 1, totalCount: 1 }] } };
  for (const [fw, lang] of PAIRS) {
    const h = locatorHint(closed, fw, lang);
    assert.equal(h.code, '');
    assert.equal(h.unique, false);
    assert.match(h.gaps[0], /closed shadow root \(c-secret-note\)/);
  }
  const open = { type: 'change', framePath: [], target: { tag: 'input', text: '', shadowPath: [{ host: 'c-amount-input', tag: 'c-amount-input', closed: false }], candidates: [
    { strategy: 'label', value: 'Amount', exact: true, matchCount: 1, totalCount: 1, score: 75 },
    { strategy: 'css', value: 'div > input', css: 'div > input', fragile: true, matchCount: 1, totalCount: 1, score: 20 },
  ] } };
  const pw = locatorHint(open, 'playwright', 'TypeScript');
  assert.equal(pw.code, "page.getByLabel('Amount', { exact: true })");
  assert.match(pw.notes.join(' '), /pierce open shadow roots/);
  const se = locatorHint(open, 'selenium', 'Java');
  assert.equal(se.code, 'visibleUnique(shadowPath(driver, "c-amount-input"), By.cssSelector("div > input"))');
  assert.match(se.notes.join(' '), /Structural CSS: last resort/);
  assert.match(se.notes.join(' '), /one host at a time: c-amount-input/);
  assert.equal(locatorHint(open, 'selenium', 'Python').code, 'visible_unique(shadow_path(driver, "c-amount-input"), (By.CSS_SELECTOR, "div > input"))');
  assert.equal(locatorHint(open, 'selenium', 'C#').code, 'VisibleUnique(ShadowPath(driver, "c-amount-input"), By.CssSelector("div > input"))');
  assert.equal(locatorHint(open, 'selenium', 'JavaScript').code, "await visibleUnique(await shadowPath(driver, 'c-amount-input'), By.css('div > input'))");
});

test('AUTO-06 Selenium never uses XPath text inside a shadow root, and reports a gap when nothing fits', () => {
  const e = { type: 'click', framePath: [], target: { tag: 'button', text: 'Calculate', ariaLabel: '', shadowPath: [{ host: 'sb-toolbar', tag: 'sb-toolbar', closed: false }], candidates: [
    { strategy: 'role', role: 'button', name: 'Calculate', matchCount: 1, totalCount: 1, score: 95 },
    { strategy: 'text', value: 'Calculate', tag: 'button', matchCount: 1, totalCount: 1, score: 60 },
  ] } };
  const h = locatorHint(e, 'selenium', 'Java');
  assert.equal(h.code, '');
  assert.match(h.gaps[0], /None of the recorded locators can be expressed in Selenium/);
  assert.equal(locatorHint(e, 'playwright', 'Python').code, 'page.get_by_role("button", name="Calculate", exact=True)');
});

test('AUTO-06 Salesforce field containers and stable ancestor attributes', () => {
  const field = { type: 'change', framePath: [], target: { tag: 'input', shadowPath: [], candidates: [
    { strategy: 'sfField', value: 'sfdc:RecordField.Opportunity.Amount', inner: 'textbox', innerTag: 'input', css: '[data-target-selection-name="sfdc:RecordField.Opportunity.Amount"]', matchCount: 1, totalCount: 1 },
  ] } };
  assert.equal(locatorHint(field, 'playwright', 'TypeScript').code, "page.locator('[data-target-selection-name=\"sfdc:RecordField.Opportunity.Amount\"]').getByRole('textbox')");
  assert.equal(locatorHint(field, 'selenium', 'Java').code, 'visibleUnique(driver, By.cssSelector("[data-target-selection-name=\\"sfdc:RecordField.Opportunity.Amount\\"] input"))');
  const cell = { type: 'change', framePath: [], target: { tag: 'input', shadowPath: [], candidates: [
    { strategy: 'attr', attr: 'field', value: 'SBQQ__Quantity__c', css: '[field="SBQQ__Quantity__c"]', ancestor: true, inner: 'input', matchCount: 1, totalCount: 1 },
  ] } };
  assert.equal(locatorHint(cell, 'playwright', 'C#').code, 'Page.Locator("[field=\\"SBQQ__Quantity__c\\"]").Locator("input")');
  assert.equal(locatorHint(cell, 'selenium', 'C#').code, 'VisibleUnique(driver, By.CssSelector("[field=\\"SBQQ__Quantity__c\\"] input"))');
  const other = { type: 'click', framePath: [], target: { tag: 'button', shadowPath: [], candidates: [
    { strategy: 'testid', attr: 'data-test', value: 'go', css: '[data-test="go"]', matchCount: 1, totalCount: 1 },
  ] } };
  assert.equal(locatorHint(other, 'playwright', 'TypeScript').code, "page.locator('[data-test=\"go\"]')", 'getByTestId only for data-testid');
});

test('AUTO-06 a candidate that is not unique is reported as a gap, never narrowed with .first()', () => {
  const e = { type: 'change', framePath: [], target: { tag: 'input', shadowPath: [], candidates: [
    { strategy: 'role', role: 'spinbutton', name: 'Quantity', matchCount: 2, totalCount: 2 },
  ] } };
  for (const lang of FRAMEWORKS.playwright.languages) {
    const h = locatorHint(e, 'playwright', lang);
    assert.equal(h.unique, false);
    assert.match(h.gaps[0], /matches 2 elements/);
    assert.doesNotMatch(h.code, /first|First|nth\(/);
  }
});

test('AUTO-06 never contains() for text; quotes in text survive in every language', () => {
  const e = { type: 'click', framePath: [], target: { tag: 'a', text: `Bob's "best" deal`, ariaLabel: '', shadowPath: [], candidates: [
    { strategy: 'text', value: `Bob's "best" deal`, tag: 'a', matchCount: 1, totalCount: 1 },
  ] } };
  assert.equal(locatorHint(e, 'selenium', 'Java').code, `visibleUnique(driver, By.xpath("//a[normalize-space(.)=concat('Bob', \\"'\\", 's \\"best\\" deal')]"))`);
  assert.equal(locatorHint(e, 'playwright', 'TypeScript').code, `page.getByText('Bob\\'s "best" deal', { exact: true })`);
  assert.equal(locatorHint(e, 'playwright', 'Python').code, `page.get_by_text("Bob's \\"best\\" deal", exact=True)`);
  for (const [fw, lang] of PAIRS) {
    for (const ev of [SAVE, NEW_IN_FRAME, e]) assert.doesNotMatch(locatorHint(ev, fw, lang).code, /contains\((\.|text\(\))/);
  }
});

test('AUTO-06 literals and XPath helpers', () => {
  assert.equal(stringLiteral("a'b\\c", 'TypeScript'), "'a\\'b\\\\c'");
  assert.equal(stringLiteral('a"b', 'C#'), '"a\\"b"');
  assert.equal(xpathLiteral('Save'), "'Save'");
  assert.equal(xpathLiteral('Save', true), '"Save"');
  assert.equal(xpathLiteral("Bob's"), '"Bob\'s"');
  assert.equal(cssToXPath('[role="dialog"]:not(#auraError)'), "*[@role='dialog'][not(@id='auraError')]");
  assert.equal(cssToXPath('.slds-card'), "*[contains(concat(' ', normalize-space(@class), ' '), ' slds-card ')]");
  assert.equal(cssToXPath('div > span'), null);
  for (const sel of sfConfig.scopeContainers) assert.ok(cssToXPath(sel), `scope container ${sel} converts to XPath`);
});

test('AUTO-06 decision 7 check 5: how a checkbox state is read', () => {
  assert.equal(checkStateHint('checked', 'playwright', 'TypeScript'), 'isChecked()');
  assert.equal(checkStateHint('checked', 'selenium', 'Python'), 'is_selected()');
  assert.equal(checkStateHint('aria-checked', 'selenium', 'Java'), 'getDomAttribute("aria-checked")');
  assert.match(checkStateHint('aria-checked', 'playwright', 'TypeScript'), /aria-checked attribute/);
  assert.match(checkStateHint('unknown', 'selenium', 'Java'), /TODO/);
  assert.equal(checkStateHint('', 'selenium', 'Java'), '');
});
