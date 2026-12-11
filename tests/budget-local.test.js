// Decision 56 (decision 53 conformance): only a conclusively local run with a known $0 cost skips the spending caps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toLocalModelId } from '../shared/local-model.js';
import { createRun } from '../background/llm/run.js';
import { budgetCheck, estimateRun, addUsage, monthKey } from '../background/llm/usage.js';
import { buildCompareRequest } from '../background/compare-input.js';
import { defaultSettings } from '../shared/settings.js';

const LOCAL = toLocalModelId('llama3.2:3b');
const GROQ = 'openai/gpt-oss-20b';
const CAPS = { perRunUsd: 0.05, monthlyUsd: 1, action: 'block' };
const zeroGroq = [{ model: GROQ, input: 0, output: 0, verified: true }]; // a user-edited $0 price row
const est = (model, pricing) => estimateRun({ system: 's'.repeat(400), user: 'u'.repeat(400), cases: 5, model, pricing });
const check = (e, monthSpentUsd) => budgetCheck({ estimateUsd: e.priceKnown ? e.costUsd : null, local: e.local, monthSpentUsd, budget: CAPS });

test('GEN-11 decision 56 case 1: a local run at $0 under the cap is ok and marked as the local exemption', () => {
  const e = est(LOCAL, []);
  assert.equal(e.local, true);
  assert.equal(e.costUsd, 0);
  const c = check(e, 0.2);
  assert.equal(c.status, 'ok');
  assert.equal(c.exempt, 'local');
});

test('GEN-11 decision 56 case 2: a local run at $0 after the monthly cap is reached is not blocked and asks nothing', () => {
  const e = est(LOCAL, []);
  for (const spent of [1, 5]) {
    const c = check(e, spent);
    assert.equal(c.status, 'ok');
    assert.equal(c.exempt, 'local');
  }
});

test('GEN-11 decision 56 case 3: a Groq run with an edited $0 price under the cap is ok on the caps, not as an exemption', () => {
  const e = est(GROQ, zeroGroq);
  assert.equal(e.costUsd, 0);
  assert.equal(e.local, false);
  const c = check(e, 0.2);
  assert.equal(c.status, 'ok');
  assert.equal(c.exempt, undefined);
});

test('GEN-11 decision 56 case 4: a Groq run with an edited $0 price after the monthly cap is reached is over the cap', () => {
  const e = est(GROQ, zeroGroq);
  const reached = check(e, 1.5);
  assert.equal(reached.status, 'over');
  assert.equal(reached.action, 'block');
  assert.deepEqual(reached.over.map((o) => o.cap), ['month']);
  // A price row cannot make a Groq model local, even if it claims to be.
  const claims = est(GROQ, [{ ...zeroGroq[0], local: true }]);
  assert.equal(claims.local, false);
  assert.equal(check(claims, 1.5).status, 'over');
});

test('GEN-11 decision 56 case 5: an unknown or indeterminate provider after the cap is reached gets no exemption', () => {
  // No locality stated at all, though the amount is $0.
  assert.equal(budgetCheck({ estimateUsd: 0, monthSpentUsd: 2, budget: CAPS }).status, 'over');
  // Locality not conclusively true (truthy but not true).
  assert.equal(budgetCheck({ estimateUsd: 0, local: 'yes', monthSpentUsd: 2, budget: CAPS }).status, 'over');
  // A model id that is neither local nor priced: the cap cannot be verified, so the user is asked.
  const e = est('someprovider/unknown-model', []);
  assert.equal(e.local, false);
  assert.equal(check(e, 2).status, 'unpriced');
  // An unknown provider with an edited $0 price row is over the cap like Groq.
  const z = est('someprovider/unknown-model', [{ model: 'someprovider/unknown-model', input: 0, output: 0 }]);
  assert.equal(check(z, 2).status, 'over');
});

test('GEN-11 decision 56 a comparison is local only when every compared model and the judge are local', () => {
  const settings = { ...defaultSettings(), local: { enabled: true, url: 'http://localhost:11434/v1' }, pricing: zeroGroq };
  const rec = { events: [{ id: 'e1', type: 'click', ts: 1, page: { url: 'https://x.sandbox.lightning.force.com/' }, target: { label: 'Save', role: 'button' } }] };
  const allLocal = buildCompareRequest(settings, rec, [], [LOCAL, toLocalModelId('qwen3:8b')], toLocalModelId('mistral:7b')).estimate;
  assert.equal(allLocal.local, true);
  const groqJudge = buildCompareRequest(settings, rec, [], [LOCAL, toLocalModelId('qwen3:8b')], GROQ).estimate;
  assert.equal(groqJudge.costUsd, 0);
  assert.equal(groqJudge.local, false);
  assert.equal(budgetCheck({ estimateUsd: groqJudge.costUsd, local: groqJudge.local, monthSpentUsd: 2, budget: CAPS }).status, 'over');
});

const fakeCall = async () => ({ text: '{}', truncated: false, durationMs: 1, usage: { inputTokens: 1, outputTokens: 1, reasoningTokens: 0, estimated: false } });

test('GEN-11 decision 56 the run wrapper: a $0 run not marked local is blocked after the cap; a local-exempt run refuses a non-local call', async () => {
  const settings = { ...defaultSettings(), pricing: zeroGroq, budget: { perRunUsd: null, monthlyUsd: 1, action: 'block' } };
  assert.throws(() => createRun({
    settings, apiKey: 'k', monthSpentUsd: 5, estimate: { inputTokens: 1, outputTokens: 1, costUsd: 0, priceKnown: true, local: false },
    callModel: fakeCall, recordUsage: async () => {}, throttleMs: 0,
  }), { code: 'budget', message: /above the monthly cap/ });

  const made = [];
  const run = createRun({
    settings, apiKey: 'k', monthSpentUsd: 5, estimate: { inputTokens: 1, outputTokens: 1, costUsd: 0, priceKnown: true, local: true },
    callModel: async (r) => { made.push(r.model); return fakeCall(); }, recordUsage: async () => {}, throttleMs: 0,
  });
  await run.call({ task: 'testcases', model: LOCAL, system: 's', user: 'u' });
  await assert.rejects(run.call({ task: 'review', model: GROQ, system: 's', user: 'u' }), { code: 'budget', message: /is not a local model, so the call was not made/ });
  assert.deepEqual(made, [LOCAL]);
});

test('LLM-09 decision 56 usage keeps provider, locality and cost apart', () => {
  const at = new Date(2026, 11, 5);
  let t = addUsage(undefined, { model: GROQ, inputTokens: 10, outputTokens: 5, reasoningTokens: 0, durationMs: 1, costUsd: 0, at });
  t = addUsage(t, { model: LOCAL, inputTokens: 20, outputTokens: 5, reasoningTokens: 0, durationMs: 1, costUsd: 0, local: true, at });
  const m = t.months[monthKey(at)];
  assert.equal(m.calls, 1); // the Groq call at an edited $0 is still a Groq call
  assert.equal(m.local.calls, 1);
  assert.equal(m.costUsd, 0);
});
