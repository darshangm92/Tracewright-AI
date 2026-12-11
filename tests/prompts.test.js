import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDistribution, apportion } from '../shared/distribution.js';
import { buildTestCasePrompt, formatSteps } from '../background/prompts/testcases.js';
import { buildGenerationRequest } from '../background/generate-input.js';
import {
  DEFAULT_PACKS, effectivePacks, PACK_EVIDENCE_CLAUSE, PACK_EXPECTED_BASE, PACK_BODY_MAX, packProblem, packsToMarkdown, packsFromMarkdown,
  customPackId, stripClause,
} from '../background/prompts/packs/index.js';
import { defaultSettings } from '../shared/settings.js';
import { PROMPT_PACK_MAX, ADVANCED_PROMPT_MAX } from '../shared/constants.js';
import { golden } from './helpers.js';

function sampleRecording() {
  const cand = (o) => ({ score: 90, matchCount: 1, ...o });
  return {
    id: 'rec-1',
    org: { host: 'acme--uat.sandbox.lightning.force.com', orgType: 'Sandbox' },
    lang: 'en-US',
    contextOverride: null,
    events: [
      { type: 'navigate', url: 'https://acme--uat.sandbox.lightning.force.com/lightning/o/Opportunity/new', target: null, framePath: [] },
      { type: 'change', value: 'Acme - 200 Widgets', target: { tag: 'input', role: 'textbox', label: 'Opportunity Name', candidates: [cand({ strategy: 'label', value: 'Opportunity Name' })], shadowPath: [] }, framePath: [] },
      { type: 'change', value: 'jane@acme.com', target: { tag: 'input', role: 'textbox', label: 'Contact Email', candidates: [cand({ strategy: 'label', value: 'Contact Email' })], shadowPath: [] }, framePath: [] },
      { type: 'change', value: '<MASKED>', masked: true, target: { tag: 'input', label: 'Partner Portal Password', candidates: [cand({ strategy: 'label', value: 'Partner Portal Password' })], shadowPath: [] }, framePath: [] },
      { type: 'click', target: { tag: 'button', role: 'combobox', accessibleName: 'Stage', candidates: [cand({ strategy: 'role', role: 'combobox', name: 'Stage', value: 'combobox' })], shadowPath: [] }, framePath: [] },
      { type: 'click', target: { tag: 'div', role: 'option', accessibleName: 'Qualification', candidates: [cand({ strategy: 'role', role: 'option', name: 'Qualification', value: 'option' })], shadowPath: [] }, framePath: [] },
      { type: 'change', value: '12', target: { tag: 'input', role: 'spinbutton', label: 'Quantity', candidates: [cand({ strategy: 'label', value: 'Quantity', matchCount: 2 })], shadowPath: [] }, framePath: [{ selector: 'iframe[title="Quote Line Editor"]' }] },
      { type: 'change', value: 'note', target: { tag: 'textarea', label: 'Private Note', candidates: [cand({ strategy: 'label', value: 'Private Note' })], shadowPath: [{ host: 'c-secret-note', closed: true }] }, framePath: [] },
      { type: 'click', target: { tag: 'button', role: 'button', accessibleName: 'Save', candidates: [cand({ strategy: 'testid', attr: 'data-testid', value: 'save-opportunity', score: 95 })], shadowPath: [] }, framePath: [] },
      { type: 'click', ignored: true, target: { tag: 'button', accessibleName: 'Ignored' }, framePath: [] },
    ],
    snapshots: [{
      url: 'https://acme--uat.sandbox.lightning.force.com/lightning/r/Opportunity/006Hn00000AbCdEIAV/view',
      context: { pageType: 'record-view', objectApiName: 'Opportunity', recordId: '006Hn00000AbCdEIAV', keyPrefix: '006', recordName: 'Acme - 200 Widgets', appName: 'Sales', pathCurrent: 'Qualification', pathStages: ['Prospecting', 'Qualification', 'Proposal'], lang: 'en-US', quickActions: ['Edit', 'Clone'], relatedLists: ['Quotes'] },
      fields: [
        { label: 'Opportunity Name', apiName: 'Name', required: true, readOnly: false, value: 'Acme - 200 Widgets' },
        { label: 'Probability (%)', apiName: 'Probability', required: false, readOnly: true, value: '20' },
      ],
      buttons: ['Edit', 'Clone', 'Delete'],
      links: [{ text: 'Acme Corp', href: '/lightning/r/Account/001Hn00000AbCdEIAV/view' }],
    }],
  };
}

test('GEN-04 distribution: even by type (Functional first), 40/40/20 by priority', () => {
  assert.deepEqual(computeDistribution(15, ['Boundary', 'Functional', 'Negative'], ['High', 'Medium', 'Low']), {
    byType: { Functional: 5, Negative: 5, Boundary: 5 },
    byPriority: { High: 6, Medium: 6, Low: 3 },
  });
  assert.deepEqual(computeDistribution(10, ['Functional', 'Negative', 'Boundary'], ['High', 'Low']), {
    byType: { Functional: 4, Negative: 3, Boundary: 3 },
    byPriority: { High: 7, Low: 3 },
  });
  assert.deepEqual(computeDistribution(5, [], []), { byType: { Functional: 5 }, byPriority: { High: 5 } });
});

test('GEN-04 apportion always sums to the total', () => {
  for (const total of [5, 7, 13, 50]) {
    for (const w of [[1], [1, 1, 1], [0.4, 0.4, 0.2], [3, 1]]) {
      assert.equal(apportion(total, w).reduce((a, b) => a + b, 0), total);
    }
  }
});

test('GEN-04 prompt states exact count, consecutive ids, distribution and enums (snapshot)', () => {
  const rec = sampleRecording();
  const p = buildTestCasePrompt({
    events: rec.events,
    context: { orgType: 'Sandbox', ...rec.snapshots[0].context },
    snapshots: rec.snapshots,
    packs: effectivePacks().filter((x) => x.id === 'core-lightning'),
    promptMode: 'custom',
    customPrompt: 'Use the team naming convention "TC - <object> - <action>".',
    options: { language: 'US English', maxCases: 12, coverage: ['Functional', 'Negative', 'Boundary'], priorities: ['High', 'Medium', 'Low'], detail: 'standard' },
  });
  assert.match(p.system, /Return exactly 12 test cases/);
  assert.match(p.system, /TC-001 to TC-012/);
  assert.match(p.system, /Functional: 4/);
  assert.match(p.system, /High: 5/);
  assert.doesNotMatch(p.user, /Ignored/, 'ignored steps are not sent');
  golden('prompt-testcases.system.txt', p.system);
  golden('prompt-testcases.user.txt', p.user);
});

test('GEN-04 / REC-11 at most 300 steps are sent', () => {
  const events = Array.from({ length: 320 }, (_, i) => ({ type: 'click', target: { tag: 'button', accessibleName: `B${i}` }, framePath: [] }));
  const p = buildTestCasePrompt({ events, context: null, options: { language: 'US English', maxCases: 5, coverage: ['Functional'], priorities: ['High'], detail: 'concise' } });
  assert.equal(p.excludedEvents, 20);
  assert.match(p.user, /300, 20 later steps excluded/);
  assert.match(p.user, /^300\. Click button "B299"$/m);
  assert.doesNotMatch(p.user, /B300/);
});

test('GEN-04 steps list frames, shadow hosts, masking and locators', () => {
  const text = formatSteps(sampleRecording().events.slice(6, 8));
  assert.match(text, /frame iframe\[title="Quote Line Editor"\]/);
  assert.match(text, /shadow c-secret-note \(closed\)/);
});

test('SEC-02 / GEN-01 generation request masks emails before sending, keeps record ids', () => {
  const settings = defaultSettings();
  const req = buildGenerationRequest(settings, sampleRecording());
  assert.doesNotMatch(req.user, /jane@acme\.com/);
  assert.match(req.user, /<EMAIL_1>/);
  assert.match(req.user, /006Hn00000AbCdEIAV/);
  assert.equal(req.maskedValues, 1);
  assert.equal(req.options.maxCases, 15);
  assert.ok(req.estimate.inputTokens > 0);
});

test('SF-04 user corrections override detected context', () => {
  const rec = sampleRecording();
  rec.contextOverride = { objectApiName: 'SBQQ__Quote__c', recordName: 'Q-00042' };
  const req = buildGenerationRequest(defaultSettings(), rec);
  assert.equal(req.context.objectApiName, 'SBQQ__Quote__c');
  assert.match(req.user, /Object: SBQQ__Quote__c/);
  assert.match(req.user, /Record name: Q-00042/);
});

test('SF-09 every prompt pack is at most 1,500 characters and covers section 7.1', () => {
  assert.equal(DEFAULT_PACKS.length, 10);
  const packs = effectivePacks();
  for (const p of packs) assert.ok(p.text.length <= PROMPT_PACK_MAX, `${p.name} is ${p.text.length} characters`);
  const byId = Object.fromEntries(packs.map((p) => [p.id, p.text]));
  // Section 7.1 areas (one or more terms per area), plus the owner's per-pack changes (decision 12).
  const areas = {
    'core-lightning': [/clone and delete/, /required fields/, /validation rules/, /record types and page layouts/, /inline edit/, /list views and filters/, /related lists/, /\bPath\b/, /field-level security and sharing/, /duplicate rules/, /the toast message/, /field values after save/, /validation or error text shown/],
    'sales-cloud': [/lead conversion/, /stages and probability/, /price books/, /forecasting fields/, /Use the exact stage names, field labels, picklist values, and statuses shown in the recording\./],
    'service-cloud': [/case creation and assignment/, /escalation/, /entitlements and milestones/, /case comments and emails/, /case feed activity/, /omni-channel routing/, /case closure/],
    'cpq-quote-lifecycle': [/quote creation from an opportunity/, /primary quote/, /synchronization/, /quote status/, /ordering/, /contracting/],
    'cpq-products-bundles': [/Product Selection/, /bundle features and options/, /option min and max/, /dependencies/, /configuration attributes/, /^ {2}- Validation:/m, /^ {2}- Selection:/m, /^ {2}- Alert:/m, /^ {2}- Filter:/m],
    'cpq-pricing': [/List Price, Special Price, Prorated List Price, Regular Price, Customer Price, Partner Price, Net Price/, /SBQQ__ListPrice__c through SBQQ__NetPrice__c/, /price rules/, /range vs slab, volume vs term/, /block pric/, /contracted prices/, /percent vs amount/, /partner and distributor discounts/, /markup/, /rounding/, /Compute expected values only when sufficient inputs are visible in the recording\./],
    'cpq-subscriptions': [/subscription term/, /start and end dates/, /proration/, /MDQ \(segmented\)/, /Only calculate proration when the required term or date inputs are visible\./],
    'cpq-amend-renew': [/co-termination to the contract end date/, /delta lines/, /renewal quote and opportunity/, /renewal uplift/, /renewal pricing method/, /resulting quantities, dates, pricing, and subscription impacts/],
    'cpq-approvals-docs': [/Advanced Approvals/, /quote templates and document generation/, /e-signature/, /rejection and resubmission/],
    'revenue-cloud': [/^- Product configuration:/m, /^- Pricing procedures:/m, /^- Transaction Line Editor:/m, /^- Ramp deals:/m, /^- Asset lifecycle changes:/m, /^- Orders:/m, /^- Billing:/m, /amend, renew and cancel/],
  };
  assert.deepEqual(Object.keys(areas).sort(), Object.keys(byId).sort());
  for (const [id, res] of Object.entries(areas)) for (const re of res) assert.match(byId[id], re, `${id} misses ${re}`);
  // CPQ: Quote lifecycle follows the user flow.
  const order = ['quote creation', 'primary quote', 'synchronization', 'quote status', 'ordering', 'contracting'].map((t) => byId['cpq-quote-lifecycle'].indexOf(t));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  const edited = effectivePacks({ 'sales-cloud': { text: 'X' } }).find((p) => p.id === 'sales-cloud');
  assert.equal(edited.body, 'X');
  assert.equal(edited.text, `X\n${PACK_EVIDENCE_CLAUSE}`, 'decision 26: the clause is added to an edited pack too');
});

test('SF-09 every prompt pack follows the decision 12 structure and ends with the evidence clause (decision 26)', () => {
  for (const p of effectivePacks()) {
    const t = p.text;
    const at = ['\nFocus on:\n- ', '\nVerify:\n- ', '\nExpected results must include:\n'].map((h) => t.indexOf(h));
    assert.ok(at.every((i) => i > 0), `${p.name} misses a section`);
    assert.deepEqual(at, [...at].sort((a, b) => a - b), `${p.name} sections out of order`);
    assert.match(t, /Expected results must include/);
    assert.ok(t.endsWith(`\n${PACK_EVIDENCE_CLAUSE}`), `${p.name} does not end with the evidence clause`);
    const expected = t.slice(at[2]).split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
    for (const item of PACK_EXPECTED_BASE) assert.ok(expected.includes(item), `${p.name} misses "${item}"`);
    assert.doesNotMatch(t, /\([^)]*,[^)]*,[^)]*,[^)]*\)/, `${p.name} has a long parenthetical list; use bullets`);
  }
  // Owner decision 26: exact wording, read-only.
  assert.equal(PACK_EVIDENCE_CLAUSE, 'Only generate tests for functionality that is visible, executed, or clearly evidenced in the recording. Do not infer configuration, metadata, permissions, workflows, package customizations, or business rules that are not shown.');
  for (const p of DEFAULT_PACKS) assert.ok(!p.body.includes(PACK_EVIDENCE_CLAUSE), `${p.name}: the clause is not part of the editable body`);
});

test('TOOL-04 decision 26: custom packs get the clause; the limit counts it; a pasted clause is not doubled', () => {
  const packs = effectivePacks({}, [{ id: 'custom-billing', name: 'Billing', body: `Focus on invoices.\n${PACK_EVIDENCE_CLAUSE}` }]);
  const c = packs.at(-1);
  assert.deepEqual([c.id, c.builtIn, c.body], ['custom-billing', false, 'Focus on invoices.']);
  assert.equal(c.text.split(PACK_EVIDENCE_CLAUSE).length, 2, 'clause appears once');
  assert.equal(PACK_BODY_MAX, PROMPT_PACK_MAX - PACK_EVIDENCE_CLAUSE.length - 1);
  assert.equal(packProblem('X', 'a'.repeat(PACK_BODY_MAX)), '');
  assert.match(packProblem('X', 'a'.repeat(PACK_BODY_MAX + 1)), /at most \d+ fit with the evidence clause/);
  assert.match(packProblem('', 'body'), /name/);
  assert.match(packProblem('X', `  \n${PACK_EVIDENCE_CLAUSE}`), /Write the focus areas/);
  assert.equal(customPackId('Billing & Invoices!', new Set(['custom-billing-invoices'])), 'custom-billing-invoices-2');
});

test('TOOL-04 packs round-trip through Markdown without the clause; bad packs are reported', () => {
  const packs = effectivePacks({}, [{ id: 'custom-a', name: 'Team A', body: 'Focus on:\n- approvals\n## not a heading inside? no' }]);
  const md = packsToMarkdown(packs.slice(-2));
  assert.ok(!md.includes(PACK_EVIDENCE_CLAUSE));
  assert.match(md, /^## Revenue Cloud Advanced$/m);
  const back = packsFromMarkdown(md);
  assert.deepEqual(back.packs.map((p) => p.name), ['Revenue Cloud Advanced', 'Team A', 'not a heading inside? no'].slice(0, back.packs.length));
  assert.equal(back.packs[0].body, stripClause(packs.at(-2).body));
  const bad = packsFromMarkdown(`## Huge\n${'x'.repeat(PACK_BODY_MAX + 5)}\n## Empty\n\n## Fine\nFocus on: x\n${PACK_EVIDENCE_CLAUSE}`);
  assert.deepEqual(bad.packs, [{ name: 'Fine', body: 'Focus on: x' }]);
  assert.equal(bad.problems.length, 2);
  assert.match(packsFromMarkdown('no headings').problems[0], /No packs found/);
});

const OPTS = { language: 'US English', maxCases: 6, coverage: ['Functional', 'Negative'], priorities: ['High', 'Low'], detail: 'standard' };

test('GEN-02 GEN-04 advanced mode (decision 9) replaces the system prompt and keeps the user message', () => {
  const rec = sampleRecording();
  const base = buildTestCasePrompt({ events: rec.events, context: null, promptMode: 'default', options: OPTS });
  const adv = buildTestCasePrompt({ events: rec.events, context: null, promptMode: 'advanced', systemOverride: '  You are a terse tester. Output JSON.  ', options: OPTS });
  assert.equal(adv.system, 'You are a terse tester. Output JSON.');
  assert.equal(adv.systemReplaced, true);
  assert.equal(adv.builtInSystem, base.system, 'the built-in prompt is still returned for the Reset button');
  assert.equal(adv.user, base.user, 'the user message is unchanged');
  assert.match(adv.user, /Generate exactly 6 test cases \(TC-001 to TC-006\)/);
  assert.doesNotMatch(adv.system, /Hard requirements/);
  assert.equal(base.systemReplaced, false);
});

test('GEN-02 advanced mode (decision 9) is capped at 12,000 characters', () => {
  const adv = buildTestCasePrompt({ events: [], context: null, promptMode: 'advanced', systemOverride: 'x'.repeat(ADVANCED_PROMPT_MAX + 500), options: OPTS });
  assert.equal(adv.system.length, ADVANCED_PROMPT_MAX);
});

test('GEN-02 advanced mode (decision 9) with an empty override falls back to the built-in prompt', () => {
  const adv = buildTestCasePrompt({ events: [], context: null, promptMode: 'advanced', systemOverride: '   ', options: OPTS });
  assert.equal(adv.systemReplaced, false);
  assert.equal(adv.system, adv.builtInSystem);
  assert.match(adv.system, /Return exactly 6 test cases/);
});

test('GEN-02 the override is ignored outside advanced mode, and team instructions only apply in custom mode (decision 9)', () => {
  for (const promptMode of ['default', 'custom']) {
    const p = buildTestCasePrompt({ events: [], context: null, promptMode, systemOverride: 'IGNORED', customPrompt: 'TEAM RULE', options: OPTS });
    assert.equal(p.systemReplaced, false);
    assert.doesNotMatch(p.system, /IGNORED/);
    if (promptMode === 'custom') assert.match(p.user, /TEAM RULE/); else assert.doesNotMatch(p.user, /TEAM RULE/);
  }
  const adv = buildTestCasePrompt({ events: [], context: null, promptMode: 'advanced', systemOverride: 'S', customPrompt: 'TEAM RULE', options: OPTS });
  assert.doesNotMatch(adv.user, /TEAM RULE/);
});

test('GEN-01 LLM-08 generation request sends the advanced override and estimates with it (decision 9)', () => {
  const settings = defaultSettings();
  const normal = buildGenerationRequest(settings, sampleRecording());
  settings.generation.promptMode = 'advanced';
  settings.generation.systemPromptOverride = 'Short system prompt.';
  const req = buildGenerationRequest(settings, sampleRecording());
  assert.equal(req.system, 'Short system prompt.');
  assert.equal(req.systemReplaced, true);
  assert.equal(req.builtInSystem, normal.builtInSystem);
  // GEN-06: with 15 cases in batches of 10 the prefill is the whole run's prompt, not batch 1's.
  assert.match(req.builtInSystem, /Return exactly 15 test cases/);
  assert.ok(req.estimate.inputTokens < normal.estimate.inputTokens);
});

test('SEC-02 an Advanced system prompt is masked before sending, with the same placeholders (decisions 9 and 11)', () => {
  const settings = defaultSettings();
  settings.generation.promptMode = 'advanced';
  settings.generation.systemPromptOverride = 'Escalate to ops@acme.com. The tester is jane@acme.com.';
  const req = buildGenerationRequest(settings, sampleRecording());
  assert.match(req.user, /<EMAIL_1>/, 'the recording email keeps placeholder 1');
  assert.equal(req.system, 'Escalate to <EMAIL_2>. The tester is <EMAIL_1>.');
  assert.deepEqual(req.maskMap.map((m) => m.value).sort(), ['jane@acme.com', 'ops@acme.com']);
});

test('GEN-02 the built-in prompt can be built without a recording, for the Advanced prefill (decision 9)', () => {
  const req = buildGenerationRequest(defaultSettings(), null);
  assert.match(req.builtInSystem, /^# Persona/);
  assert.match(req.builtInSystem, /Return exactly 15 test cases/);
});

function depthRecording() {
  const r = sampleRecording();
  r.events.splice(2, 0, { type: 'note', text: 'Discount above 50% needs approval', framePath: [] });
  r.story = { text: 'As a sales rep I want to create opportunities.\nAC1: Required fields are enforced\nAC2: Stage is saved' };
  r.runningUser = { profile: 'Sales User', permissionSets: 'CPQ User', role: '' };
  return r;
}

const METADATA = [{
  key: 'acme--uat.sandbox.lightning.force.com|Opportunity',
  object: { name: 'Opportunity', label: 'Opportunity' },
  fields: [
    { name: 'Name', label: 'Opportunity Name', type: 'string', length: 120, nillable: false, createable: true, updateable: true, defaultedOnCreate: false, calculated: false, picklistValues: [], precision: null, scale: null, referenceTo: [] },
    { name: 'StageName', label: 'Stage', type: 'picklist', length: 255, nillable: false, createable: true, updateable: true, defaultedOnCreate: false, calculated: false, picklistValues: [{ value: 'Prospecting', label: 'Prospecting' }, { value: 'Qualification', label: 'Qualification' }], precision: null, scale: null, referenceTo: [] },
    { name: 'Discount__c', label: 'Discount', type: 'percent', length: null, nillable: true, createable: true, updateable: true, defaultedOnCreate: false, calculated: false, picklistValues: [], precision: 5, scale: 2, referenceTo: [] },
    { name: 'Other__c', label: 'Other', type: 'string', length: 10, nillable: true, createable: true, updateable: true, defaultedOnCreate: false, calculated: false, picklistValues: [], precision: null, scale: null, referenceTo: [] },
  ],
  validationRules: 'Discount__c must not exceed 50 without approval.',
  priceRules: '',
  selected: ['Discount__c'],
}, {
  key: 'acme--uat.sandbox.lightning.force.com|Account', object: { name: 'Account', label: 'Account' }, fields: [], validationRules: '', priceRules: '', selected: [],
}];

test('GEN-10 SF-08 SF-10 REC-07 prompt with story, criteria, running user, metadata rules and notes (snapshot)', () => {
  const s = defaultSettings();
  s.generation.maxCases = 5;
  const req = buildGenerationRequest(s, depthRecording(), { metadata: METADATA });
  assert.deepEqual(req.criteria.map((c) => c.id), ['AC-1', 'AC-2']);
  assert.deepEqual(req.metadata, [{ object: 'Opportunity', sent: 3, total: 4, dropped: [] }]);
  assert.match(req.system, /"acceptanceCriteria" lists the ids/);
  assert.match(req.user, /## Running user\n- Profile: Sales User\n- Permission sets: CPQ User/);
  assert.match(req.user, /3\. Tester note: Discount above 50% needs approval/);
  assert.match(req.user, /- Opportunity Name \(Name, string 120\): required on create; boundaries: 120 characters/);
  assert.ok(!req.user.includes('Other__c'), 'unobserved, optional, unselected fields are not sent (decision 23)');
  assert.ok(!req.user.includes('### Account'), 'objects outside the recording are not sent');
  golden('prompt-testcases-depth.system.txt', req.system);
  golden('prompt-testcases-depth.user.txt', req.user);
});

test('GEN-10 uncovered-criteria run: one case per criterion, IDs continue, existing titles listed', () => {
  const s = defaultSettings();
  const req = buildGenerationRequest(s, depthRecording(), { focus: { criteria: ['AC-2'], avoidTitles: ['Create an opportunity'], startId: 16 } });
  assert.equal(req.options.maxCases, 1);
  assert.equal(req.startId, 16);
  assert.match(req.system, /IDs are consecutive: TC-016 to TC-016/);
  assert.match(req.system, /which no case covers yet: AC-2/);
  assert.match(req.user, /## Cases that already exist \(do not repeat these\)\n- Create an opportunity/);
});

test('GEN-04 without a story the system prompt has no criteria rule (goldens unchanged)', () => {
  const req = buildGenerationRequest(defaultSettings(), sampleRecording());
  assert.ok(!req.system.includes('acceptanceCriteria" lists'));
  assert.deepEqual(req.criteria, []);
});

test('GEN-06 batch 2 of 2: own ID range and distribution slice, earlier titles listed (snapshot)', () => {
  const s = defaultSettings();
  s.generation.maxCases = 12;
  s.generation.batchSize = 6;
  const all = buildGenerationRequest(s, sampleRecording());
  assert.equal(all.batches.length, 2);
  assert.equal(all.estimate.calls, 2);
  assert.equal(all.estimate.inputTokens, all.batches[0].estimate.inputTokens + all.batches[1].estimate.inputTokens);
  const req = buildGenerationRequest(s, sampleRecording(), { batchIndex: 1, avoidTitles: ['Create an opportunity with all required fields'] });
  assert.match(req.system, /This is batch 2 of 2 of one suite/);
  assert.match(req.system, /Return exactly 6 test cases/);
  assert.match(req.system, /IDs are consecutive: TC-007 to TC-012/);
  assert.match(req.user, /## Cases that already exist \(do not repeat these\)\n- Create an opportunity with all required fields/);
  assert.match(req.user, /Generate exactly 6 test cases \(TC-007 to TC-012\)/);
  golden('prompt-testcases-batch2.system.txt', req.system);
  golden('prompt-testcases-batch2.user.txt', req.user);
});

test('GEN-03 section toggles remove the snapshot, metadata and prompt pack sections', () => {
  const s = defaultSettings();
  s.generation.maxCases = 5;
  const on = buildGenerationRequest(s, sampleRecording());
  assert.match(on.user, /## Page snapshot 1 of 1/);
  assert.match(on.user, /## Focus areas \(prompt packs\)/);
  s.generation.sections = { snapshot: false, metadata: false, packs: false };
  const off = buildGenerationRequest(s, sampleRecording());
  assert.doesNotMatch(off.user, /## Page snapshot/);
  assert.doesNotMatch(off.user, /## Focus areas/);
  assert.deepEqual(off.sections, { snapshot: false, metadata: false, packs: false, errors: true });
  assert.ok(off.estimate.inputTokens < on.estimate.inputTokens);
});
