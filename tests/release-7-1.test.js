// Release 7.1 (SPEC section 18): UX-01 ready line, UX-02 checklist and milestones, UX-03 tab indicators and Next
// step, UX-04 key pill and "Key rejected" state, UX-05 option chips. Owner decisions 58 to 63.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  readyLine, isLocalTestPage, checklistState, showChecklist, initialMilestones, withMilestone, LOCAL_TEST_ORIGINS,
} from '../shared/onboarding.js';
import { tabIndicators, nextSteps, keyPill, optionChips, optionsOpen } from '../shared/workflow.js';
import { INITIAL_KEY_STATE, keySaved, authOutcome, afterRequest } from '../shared/key-state.js';
import { defaultSettings, mergeSettings } from '../shared/settings.js';

const sf = (orgType, host = 'acme--uat.sandbox.my.salesforce.com') => ({ isSalesforce: true, orgType, host });
const notSf = (host) => ({ isSalesforce: false, orgType: 'Not Salesforce', host });
const ok = { blocked: false, overridden: false };

// ------------------------------------------------------------------ UX-01

test('UX-01 decision 58 ready line on a Salesforce page where recording can start', () => {
  const url = 'https://acme--uat.sandbox.lightning.force.com/lightning/o/Opportunity/list';
  assert.deepEqual(readyLine({ url, org: sf('Sandbox', 'acme--uat.sandbox.lightning.force.com'), guard: ok, active: false }),
    { text: 'Ready to record · Sandbox org · acme--uat.sandbox.lightning.force.com', hint: 'Steps appear below as you work.' });
  assert.equal(readyLine({ url, org: sf('Developer', 'x.develop.my.salesforce.com'), guard: ok, active: false }).text, 'Ready to record · Developer org · x.develop.my.salesforce.com');
  // An allowlisted Production org can record (with the orange bar); a blocked one is not ready.
  assert.equal(readyLine({ url, org: sf('Production', 'acme.my.salesforce.com'), guard: { blocked: false, overridden: true }, active: false }).text, 'Ready to record · Production org · acme.my.salesforce.com');
  assert.equal(readyLine({ url, org: sf('Production', 'acme.my.salesforce.com'), guard: { blocked: true, overridden: false }, active: false }), null);
  // Not while recording, and not on a page that is not http(s).
  assert.equal(readyLine({ url, org: sf('Sandbox'), guard: ok, active: true }), null);
  assert.equal(readyLine({ url: 'chrome://extensions', org: notSf(''), guard: ok, active: false }), null);
});

test('UX-01 decision 58 local test pages are recognized explicitly; other sites are never ready', () => {
  for (const origin of LOCAL_TEST_ORIGINS) assert.equal(isLocalTestPage(`${origin}/lightning/o/Opportunity/new`), true, origin);
  assert.deepEqual(readyLine({ url: 'http://localhost:4310/lightning/o/Opportunity/new', org: notSf('localhost'), guard: ok, active: false }),
    { text: 'Ready · Local test page', hint: 'Steps appear below as you work.' });
  for (const url of ['http://localhost:3000/', 'http://localhost/', 'https://localhost:4310/', 'http://127.0.0.2:4310/', 'http://example.com/', 'http://localhost.example.com:4310/', 'not a url']) {
    assert.equal(isLocalTestPage(url), false, url);
    assert.equal(readyLine({ url, org: notSf('x'), guard: ok, active: false }), null, url);
  }
});

// ------------------------------------------------------------------ UX-02

test('UX-02 decision 60 each tick follows real state; steps 2 and 4 come only from durable milestones', () => {
  const none = checklistState({ orgType: 'Not Salesforce', milestones: initialMilestones({ recordingSteps: 0, resultCases: 0, libraryCount: 0, historyCount: 0, usageCalls: 0 }), keySaved: false, localReady: false });
  assert.deepEqual(none.steps.map((s) => [s.id, s.done]), [['org', false], ['recorded', false], ['provider', false], ['generated', false]]);
  assert.equal(none.doneCount, 0);
  assert.deepEqual(none.toStore, []);
  for (const t of ['Sandbox', 'Developer', 'Scratch', 'Trailhead']) {
    assert.equal(checklistState({ orgType: t, milestones: null, keySaved: false, localReady: false }).steps[0].done, true, t);
  }
  assert.equal(checklistState({ orgType: 'Production', milestones: null, keySaved: false, localReady: false }).steps[0].done, false);
  // Step 3: a saved key, or a ready local model; the live state asks the worker to store the milestone.
  const key = checklistState({ orgType: 'Sandbox', milestones: { done: {} }, keySaved: true, localReady: false });
  assert.equal(key.steps[2].done, true);
  assert.deepEqual(key.toStore, ['org', 'provider']);
  assert.equal(checklistState({ orgType: '', milestones: { done: {} }, keySaved: false, localReady: true }).steps[2].done, true);
  // Durable: stored milestones stay ticked when the live state is gone (recording cleared, results removed, key removed).
  const all = checklistState({ orgType: 'Not Salesforce', milestones: { done: { org: 1, recorded: 2, provider: 3, generated: 4 } }, keySaved: false, localReady: false });
  assert.equal(all.allDone, true);
  assert.deepEqual(all.toStore, []);
});

test('UX-02 decision 60 the card: first run only, until all done or dismissed; Help shows it again', () => {
  const fresh = initialMilestones({ recordingSteps: 0, resultCases: 0, libraryCount: 0, historyCount: 0, usageCalls: 0 });
  assert.equal(showChecklist({ onboarding: { dismissed: false, reopened: false }, milestones: fresh, allDone: false }), true);
  assert.equal(showChecklist({ onboarding: { dismissed: false, reopened: false }, milestones: fresh, allDone: true }), false);
  assert.equal(showChecklist({ onboarding: { dismissed: true, reopened: false }, milestones: fresh, allDone: false }), false);
  // Not loaded yet: nothing (no flash for an existing user).
  assert.equal(showChecklist({ onboarding: {}, milestones: null, allDone: false }), false);
  const existing = initialMilestones({ recordingSteps: 4, resultCases: 0, libraryCount: 0, historyCount: 0, usageCalls: 0 });
  assert.equal(showChecklist({ onboarding: {}, milestones: existing, allDone: false }), false);
  // Settings > Help > Show getting started: shown again, even for an existing user or with every step done.
  assert.equal(showChecklist({ onboarding: { dismissed: false, reopened: true }, milestones: existing, allDone: true }), true);
  assert.deepEqual(defaultSettings().onboarding, { dismissed: false, reopened: false });
  assert.deepEqual(mergeSettings({ onboarding: { dismissed: true } }).onboarding, { dismissed: true, reopened: false });
});

test('UX-02 decision 60 existing users are recognized from evidence; no milestone is fabricated', () => {
  const ev = { recordingSteps: 0, resultCases: 0, libraryCount: 0, historyCount: 0, usageCalls: 0 };
  assert.deepEqual(initialMilestones(ev, 5), { v: 1, createdAt: 5, existingUser: false, activity: 'none', done: {} });
  for (const k of Object.keys(ev)) {
    const m = initialMilestones({ ...ev, [k]: 2 }, 5);
    assert.equal(m.existingUser, true, k);
    assert.equal(m.activity, 'found');
    assert.deepEqual(m.done, {}, `${k}: evidence never ticks a step`);
  }
  // A store that could not be read: unknown, treated as no evidence for the card, still nothing ticked.
  const unknown = initialMilestones({ ...ev, libraryCount: null }, 5);
  assert.equal(unknown.existingUser, false);
  assert.equal(unknown.activity, 'unknown');
  assert.equal(initialMilestones({ ...ev, historyCount: null, resultCases: 1 }, 5).activity, 'found');
});

test('UX-02 decision 60 milestones: first time wins, unknown ids ignored, nothing else changes', () => {
  const m0 = initialMilestones({ recordingSteps: 0, resultCases: 0, libraryCount: 0, historyCount: 0, usageCalls: 0 }, 1);
  const m1 = withMilestone(m0, 'recorded', 10);
  assert.deepEqual(m1.done, { recorded: 10 });
  assert.equal(m1.existingUser, false);
  assert.equal(withMilestone(m1, 'recorded', 20), m1);
  assert.equal(withMilestone(m1, 'nope', 20), m1);
  assert.deepEqual(withMilestone(m1, 'generated', 30).done, { recorded: 10, generated: 30 });
});

// ------------------------------------------------------------------ UX-03

test('UX-03 decision 61 tab indicators and their accessible names', () => {
  const empty = tabIndicators({ recording: null, results: null, automation: null, metadataCount: 0 });
  assert.deepEqual(empty.record, { text: '', label: 'Record, no steps yet' });
  assert.deepEqual(empty.context, { text: '•', label: 'Context, no user story or field metadata yet' });
  assert.deepEqual(empty.results, { text: '', label: 'Results, no cases yet' });
  assert.deepEqual(empty.automation, { text: '•', label: 'Automation, no scripts yet' });
  for (const t of ['generate', 'tools', 'settings']) assert.equal(empty[t].text, '', t);
  const rec = { events: new Array(12).fill({}), story: { text: '  ' } };
  const full = tabIndicators({ recording: rec, results: { testCases: new Array(25).fill({}) }, automation: { files: [{}, {}, {}] }, metadataCount: 0 });
  assert.deepEqual(full.record, { text: '12', label: 'Record, 12 steps' });
  assert.deepEqual(full.results, { text: '25', label: 'Results, 25 cases' });
  assert.deepEqual(full.automation, { text: '3', label: 'Automation, 3 script files' });
  // The default pack alone (and a blank story) never marks Context complete; a story or imported metadata does.
  assert.equal(full.context.text, '•');
  assert.deepEqual(tabIndicators({ recording: { events: [{}], story: { text: 'As a rep...' } }, metadataCount: 0 }).context, { text: '✓', label: 'Context, user story added' });
  assert.deepEqual(tabIndicators({ recording: null, metadataCount: 2 }).context, { text: '✓', label: 'Context, field metadata added' });
  assert.equal(tabIndicators({ recording: { events: [{}], story: { text: 'x' } }, metadataCount: 1 }).context.label, 'Context, user story and field metadata added');
  assert.deepEqual(tabIndicators({ recording: { events: [{}] }, results: { testCases: [{}] }, automation: { files: [{}] }, metadataCount: 0 }).results, { text: '1', label: 'Results, 1 case' });
});

test('UX-03 Next step: Record after stopping, Context, Results with cases', () => {
  assert.deepEqual(nextSteps('record', { recording: null }), []);
  assert.deepEqual(nextSteps('record', { recording: { active: true, events: [{}] } }), []);
  assert.deepEqual(nextSteps('record', { recording: { active: false, events: [] } }), []);
  assert.deepEqual(nextSteps('record', { recording: { active: false, events: [{}] } }),
    [{ label: 'Check context', target: 'context', primary: true }, { label: 'Generate now', target: 'generate', primary: false }]);
  assert.deepEqual(nextSteps('context', {}), [{ label: 'Go to Generate', target: 'generate', primary: true }]);
  assert.deepEqual(nextSteps('results', { results: null }), []);
  assert.deepEqual(nextSteps('results', { results: { testCases: [{}] } }), [{ label: 'Generate scripts', target: 'automation', primary: true }]);
  for (const t of ['generate', 'automation', 'tools', 'settings']) assert.deepEqual(nextSteps(t, { recording: { events: [{}] }, results: { testCases: [{}] } }), [], t);
});

// ------------------------------------------------------------------ UX-04

test('UX-04 key pill: none, saved, locked, rejected, local only, both', () => {
  // Decision 65: with several providers, no key reads "Add API key".
  assert.deepEqual(keyPill({ saved: false, local: false }), { text: 'Add API key', tone: 'neutral', target: 'settings', label: 'No API key. Open Settings to add one.' });
  assert.deepEqual(keyPill({ saved: true, local: false }), { text: 'Groq key: saved', tone: 'ok', target: 'settings', label: 'Groq key saved. Open Settings.' });
  assert.deepEqual(keyPill({ saved: true, locked: true, local: false }), { text: 'Groq key: locked', tone: 'error', target: 'settings', label: 'Groq key locked. Open Settings to unlock it.' });
  assert.deepEqual(keyPill({ saved: true, rejected: true, local: false }), { text: 'Key rejected', tone: 'error', target: 'settings', label: 'Groq rejected the saved key. Open Settings to check it.' });
  assert.deepEqual(keyPill({ saved: false, local: true }), { text: 'Local model', tone: 'neutral', target: 'settings-local', label: 'Local model ready, no API key. Open Settings, Local model.' });
  assert.deepEqual(keyPill({ saved: true, local: true }), { text: 'Groq key: saved · Local model', tone: 'ok', target: 'settings', label: 'Groq key saved and a local model is ready. Open Settings.' });
  // Red only for rejected and locked, also when a local model is ready; locked wins over rejected.
  assert.equal(keyPill({ saved: true, rejected: true, local: true }).text, 'Key rejected');
  assert.equal(keyPill({ saved: true, locked: true, rejected: true, local: true }).text, 'Groq key: locked');
  // "rejected" without a saved key is meaningless: the pill asks for a key.
  assert.equal(keyPill({ saved: false, rejected: true, local: false }).text, 'Add API key');
});

test('UX-04 decision 62 key rejected: set on 401 or 403 for the stored key, cleared on save or a later success', () => {
  const saved = keySaved(INITIAL_KEY_STATE);
  assert.deepEqual(saved, { version: 1, rejected: false });
  const rejected = afterRequest(saved, 1, authOutcome({ ok: false, error: { code: 'auth', status: 401 }, usedStoredKey: true }));
  assert.deepEqual(rejected, { version: 1, rejected: true });
  assert.deepEqual(afterRequest(saved, 1, authOutcome({ ok: false, error: { code: 'auth', status: 403 }, usedStoredKey: true })), { version: 1, rejected: true });
  // A later authenticated success with the current key clears it; saving a new or changed key clears it.
  assert.deepEqual(afterRequest(rejected, 1, authOutcome({ ok: true, usedStoredKey: true })), { version: 1, rejected: false });
  assert.deepEqual(keySaved(rejected), { version: 2, rejected: false });
  // An answer about an older key (a new key was saved meanwhile) changes nothing.
  const newer = keySaved(rejected);
  assert.equal(afterRequest(newer, 1, 'rejected'), newer);
  assert.equal(afterRequest(rejected, 0, 'accepted'), rejected);
  assert.deepEqual(afterRequest(null, 0, 'rejected'), { version: 0, rejected: true });
});

test('UX-04 decision 62 key rejected is never set for other failures, local models or another key', () => {
  const other = [
    { code: 'rate_limit', status: 429 }, { code: 'network' }, { code: 'timeout' }, { code: 'server', status: 500 },
    { code: 'bad_json' }, { code: 'too_large', status: 413 }, { code: 'model_not_found', status: 404 }, { code: 'api', status: 400 },
    { code: 'local_origin', status: 403 }, { code: 'auth', status: 500 }, null,
  ];
  for (const error of other) assert.equal(authOutcome({ ok: false, error, usedStoredKey: true }), null, JSON.stringify(error));
  assert.equal(authOutcome({ ok: false, error: { code: 'auth', status: 401 }, usedStoredKey: false }), null);
  assert.equal(authOutcome({ ok: false, error: { code: 'auth', status: 401 }, local: true, usedStoredKey: true }), null);
  assert.equal(authOutcome({ ok: true, local: true, usedStoredKey: true }), null);
  assert.equal(authOutcome({ ok: true, usedStoredKey: false }), null);
  // The listing call carries its status too; a bare auth code (no status) counts.
  assert.equal(authOutcome({ ok: false, error: { code: 'auth' }, usedStoredKey: true }), 'rejected');
  // The state holds no key material: only a counter and a flag.
  assert.deepEqual(Object.keys(keySaved(null)).sort(), ['rejected', 'version']);
});

// ------------------------------------------------------------------ UX-05

test('UX-05 decision 63 option chips and the remembered open state', () => {
  const s = defaultSettings();
  assert.deepEqual(optionChips(s), ['Mask: sensitive fields', 'Screenshots off', 'Errors off']);
  assert.deepEqual(optionChips({ masking: { maskAllTyped: true }, capture: { screenshots: true, errors: true } }), ['Mask: all typed', 'Screenshots on', 'Errors on']);
  assert.equal(optionsOpen(undefined, false), true);
  assert.equal(optionsOpen(undefined, true), false);
  assert.equal(optionsOpen(true, true), true);
  assert.equal(optionsOpen(false, false), false);
});
