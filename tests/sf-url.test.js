import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sfUrl, sfConfig } from '../shared/dual.js';

const { detectOrg, guardFor, badgeLabel, parseSfUrl, isRecordId, mergeConfig } = sfUrl;

test('SF-01 detects org types from enhanced-domain markers', () => {
  assert.equal(detectOrg('https://acme--uat.sandbox.lightning.force.com/lightning/page/home').orgType, 'Sandbox');
  assert.equal(detectOrg('https://acme-dev-ed.develop.lightning.force.com/').orgType, 'Developer');
  assert.equal(detectOrg('https://flow-ruby-1234.scratch.lightning.force.com/').orgType, 'Scratch');
  assert.equal(detectOrg('https://playful-otter-abc.trailblaze.lightning.force.com/').orgType, 'Trailhead');
  assert.equal(detectOrg('https://cs42.salesforce.com/001').orgType, 'Sandbox');
});

test('SF-01 anything else on a Salesforce host is Production', () => {
  for (const u of [
    'https://acme.lightning.force.com/lightning/page/home',
    'https://acme.my.salesforce.com/',
    'https://acme.my.salesforce-setup.com/',
    'https://acme.my.site.com/s/',
    'https://na1.salesforce.com/',
  ]) {
    const o = detectOrg(u);
    assert.equal(o.isSalesforce, true, u);
    assert.equal(o.orgType, 'Production', u);
  }
});

test('SF-01 non-Salesforce hosts and bad URLs', () => {
  assert.equal(detectOrg('http://localhost:4310/lightning/o/Opportunity/list').orgType, 'Not Salesforce');
  assert.equal(detectOrg('https://example.com/force.com').orgType, 'Not Salesforce');
  assert.equal(detectOrg('chrome://extensions').orgType, 'Not Salesforce');
  assert.equal(detectOrg('not a url').orgType, 'Not Salesforce');
});

test('SF-01 only the top frame host is evaluated: a production VF host with "--" stays Production', () => {
  // The caller passes the top frame URL. A --sbqq Visualforce host is production when it has no org-type marker.
  assert.equal(detectOrg('https://acme--sbqq.vf.force.com/apex/sbqq__sb').orgType, 'Production');
});

test('SF-02 production is blocked unless the exact host is allowlisted', () => {
  const org = detectOrg('https://acme.my.salesforce.com/');
  assert.deepEqual(guardFor(org, []), { blocked: true, overridden: false });
  assert.deepEqual(guardFor(org, ['ACME.my.salesforce.com ']), { blocked: false, overridden: true });
  assert.deepEqual(guardFor(org, ['other.my.salesforce.com']), { blocked: true, overridden: false });
  assert.equal(badgeLabel(org, guardFor(org, [])), 'Production (blocked)');
  const sb = detectOrg('https://acme--uat.sandbox.my.salesforce.com/');
  assert.deepEqual(guardFor(sb, []), { blocked: false, overridden: false });
});

test('SF-03 parses record, edit, related list, list, new, home, tab, setup and Visualforce URLs', () => {
  const base = 'https://acme--uat.sandbox.lightning.force.com';
  let c = parseSfUrl(`${base}/lightning/r/Opportunity/006Hn00000AbCdEIAV/view`);
  assert.equal(c.pageType, 'record-view');
  assert.equal(c.objectApiName, 'Opportunity');
  assert.equal(c.recordId, '006Hn00000AbCdEIAV');
  assert.equal(c.keyPrefix, '006');

  c = parseSfUrl(`${base}/lightning/r/SBQQ__Quote__c/a0x5g000000AbCd/edit`);
  assert.equal(c.pageType, 'record-edit');
  assert.equal(c.objectApiName, 'SBQQ__Quote__c');
  assert.equal(c.keyPrefix, 'a0x');

  c = parseSfUrl(`${base}/lightning/r/Account/001Hn00000AbCdEIAV/related/Contacts/view`);
  assert.equal(c.pageType, 'related-list');
  assert.equal(c.relatedList, 'Contacts');

  c = parseSfUrl(`${base}/lightning/o/Opportunity/list?filterName=Recent`);
  assert.equal(c.pageType, 'list-view');
  assert.equal(c.listFilter, 'Recent');

  assert.equal(parseSfUrl(`${base}/lightning/o/Lead/new`).pageType, 'new-record');
  assert.equal(parseSfUrl(`${base}/lightning/o/Case/home`).pageType, 'object-home');
  assert.equal(parseSfUrl(`${base}/lightning/n/My_Tab`).tab, 'My_Tab');
  assert.equal(parseSfUrl(`${base}/lightning/page/home`).pageType, 'home');
  assert.equal(parseSfUrl(`${base}/lightning/setup/ObjectManager/home`).setupNode, 'ObjectManager');
  c = parseSfUrl(`${base}/apex/MyPage`);
  assert.equal(c.pageType, 'visualforce');
  assert.equal(c.vfPage, 'MyPage');
});

test('SF-03 / SF-06 the CPQ line editor is detected by page name (any case) or --sbqq host', () => {
  assert.equal(parseSfUrl('https://acme--sbqq.sandbox.vf.force.com/apex/SBQQ__sb?id=a0x').pageType, 'cpq-line-editor');
  assert.equal(parseSfUrl('https://x.force.com/apex/sbqq__sb').isCpqLineEditor, true);
  assert.equal(parseSfUrl('https://acme--sbqq.vf.force.com/apex/sbqq__other').isCpqLineEditor, true);
  assert.equal(parseSfUrl('https://acme.vf.force.com/apex/other').isCpqLineEditor, false);
});

test('SF-03 record ids must be 15 or 18 characters', () => {
  assert.equal(isRecordId('006Hn00000AbCdE'), true);
  assert.equal(isRecordId('006Hn00000AbCdEIAV'), true);
  assert.equal(isRecordId('006Hn00000AbCdEI'), false);
  assert.equal(parseSfUrl('https://x.force.com/lightning/r/Account/notanid/view').recordId, '');
});

test('rule 0.1 #4 selector config overrides merge objects and replace arrays', () => {
  const merged = mergeConfig(sfConfig, { observe: { toast: ['.custom-toast'], toastSelectors: { error: ['.my-error'] } }, hostSuffixes: ['.example.com'] });
  // Owner decision 15: overriding one toast variant keeps the others.
  assert.deepEqual(merged.observe.toastSelectors.error, ['.my-error']);
  assert.deepEqual(merged.observe.toastSelectors.success, sfConfig.observe.toastSelectors.success);
  assert.deepEqual(merged.observe.errorSummarySelectors, sfConfig.observe.errorSummarySelectors);
  assert.deepEqual(merged.observe.toast, ['.custom-toast']);
  assert.deepEqual(merged.observe.spinner, sfConfig.observe.spinner);
  assert.deepEqual(merged.hostSuffixes, ['.example.com']);
  assert.equal(detectOrg('https://a.example.com/', merged).isSalesforce, true);
});

test('REC-06 owner decision 15: toast variants and error summaries are first-class config', () => {
  const o = sfConfig.observe;
  assert.deepEqual(Object.keys(o.toastSelectors).sort(), ['error', 'info', 'success', 'warning']);
  for (const [variant, sels] of Object.entries(o.toastSelectors)) {
    assert.ok(Array.isArray(sels) && sels.length, variant);
    for (const s of sels) assert.match(s, new RegExp(variant), `${variant}: ${s}`);
  }
  assert.ok(Array.isArray(o.errorSummarySelectors) && o.errorSummarySelectors.length);
  for (const k of ['toast', 'spinner', 'modal', 'fieldError']) assert.ok(o[k].length, k);
});
