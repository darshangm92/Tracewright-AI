// TEST-04 The mock Groq server's error modes, driven through the real Groq client (LLM-05, LLM-07) over HTTP.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startMockGroq } from '../e2e/mock-groq.mjs';
import { callModel } from '../background/llm/groq.js';
import { suiteFromText } from '../background/parse-suite.js';
import { defaultSettings } from '../shared/settings.js';

let mock;
let base;
before(async () => {
  mock = await startMockGroq(0);
  base = `http://localhost:${mock.port}`;
});
after(async () => { await mock.close(); });
beforeEach(async () => { await fetch(`${base}/__mock/reset`, { method: 'POST' }); });

async function queue(modes, retryAfter) {
  const res = await fetch(`${base}/__mock/next`, { method: 'POST', body: JSON.stringify({ modes, retryAfter }) });
  assert.equal(res.status, 200);
}

function settings() {
  const s = defaultSettings();
  s.dev = { enabled: true, baseUrl: `${base}/openai/v1` };
  return s;
}

const REQ = { task: 'testcases', model: 'openai/gpt-oss-120b', system: 'Return exactly 6 test cases.', user: 'steps', json: true };

function call(extra = {}) {
  const statuses = [];
  const slept = [];
  const p = callModel({ ...REQ, ...extra }, {
    apiKey: 'gsk_mock_key_for_tests_0001',
    settings: settings(),
    sleep: async (ms) => { slept.push(ms); },
    onStatus: (s) => statuses.push(s),
  });
  return { p, statuses, slept };
}

test('TEST-04 ok: the happy path returns 6 valid cases and usage', async () => {
  const { p } = call();
  const res = await p;
  assert.equal(res.truncated, false);
  assert.deepEqual(res.usage, { inputTokens: 1200, outputTokens: 2400, reasoningTokens: 100, estimated: false });
  assert.equal(suiteFromText(res.text, { requested: 6, truncated: false }).testCases.length, 6);
});

test('TEST-04 LLM-05 unauthorized: 401 gives the key message', async () => {
  await queue(['unauthorized']);
  await assert.rejects(call().p, { code: 'auth', message: 'Groq rejected the API key. Check it in Settings.' });
});

test('TEST-04 LLM-05 tooLarge: 413 gives the size message', async () => {
  await queue(['tooLarge']);
  await assert.rejects(call().p, { code: 'too_large', message: /Request too large for this model or plan/ });
});

test('TEST-04 LLM-05 rateLimit: 429 with retry-after <= 20 s waits with a countdown and retries', async () => {
  await queue(['rateLimit', 'rateLimit', 'ok'], 2);
  const { p, statuses, slept } = call();
  const res = await p;
  assert.equal(suiteFromText(res.text, { requested: 6, truncated: false }).testCases.length, 6);
  assert.deepEqual(statuses, [
    'Groq rate limit reached. Retrying in 2 s (attempt 1 of 2)...',
    'Groq rate limit reached. Retrying in 1 s (attempt 1 of 2)...',
    'Groq rate limit reached. Retrying in 2 s (attempt 2 of 2)...',
    'Groq rate limit reached. Retrying in 1 s (attempt 2 of 2)...',
  ]);
  assert.deepEqual(slept, [1000, 1000, 1000, 1000]);
  assert.equal(mock.requests.length, 3);
});

test('TEST-04 LLM-05 rateLimit: a third 429, or a wait above 20 s, shows the wait time', async () => {
  await queue(['rateLimit', 'rateLimit', 'rateLimit'], 1);
  await assert.rejects(call().p, { code: 'rate_limited', message: 'Groq rate limit reached. Try again in 1 s.' });
  await queue(['rateLimit'], 45);
  await assert.rejects(call().p, { code: 'rate_limited', message: 'Groq rate limit reached. Try again in 45 s.' });
});

test('TEST-04 LLM-05 serverError: 5xx retries once after 2 s', async () => {
  await queue(['serverError', 'ok']);
  const { p, slept } = call();
  await p;
  assert.deepEqual(slept, [2000]);
  await queue(['serverError', 'serverError']);
  await assert.rejects(call().p, { code: 'server', message: /HTTP 500/ });
});

test('TEST-04 LLM-07 truncated: finish_reason length, 3 complete cases salvaged, nothing invented', async () => {
  await queue(['truncated']);
  const res = await call().p;
  assert.equal(res.truncated, true);
  const suite = suiteFromText(res.text, { requested: 6, truncated: res.truncated });
  assert.deepEqual(suite.testCases.map((c) => c.id), ['TC-001', 'TC-002', 'TC-003']);
  assert.ok(suite.warnings.some((w) => /incomplete JSON/.test(w)), suite.warnings.join(' | '));
});

test('TEST-04 LLM-07 invalidJson: fenced JSON with trailing commas is repaired', async () => {
  await queue(['invalidJson']);
  const res = await call().p;
  assert.throws(() => JSON.parse(res.text));
  const suite = suiteFromText(res.text, { requested: 6, truncated: false });
  assert.equal(suite.testCases.length, 6);
  assert.ok(suite.warnings.some((w) => /JSON repair/.test(w)), suite.warnings.join(' | '));
});

test('TEST-04 LLM-07 garbage: prose only is reported, not invented', async () => {
  await queue(['garbage']);
  const res = await call().p;
  assert.throws(() => suiteFromText(res.text, { requested: 6, truncated: false }), { code: 'bad_json' });
});

test('TEST-04 stream: server-sent events with content deltas and x_groq.usage in the last chunk', async () => {
  const res = await fetch(`${base}/openai/v1/chat/completions`, {
    method: 'POST',
    headers: { Authorization: 'Bearer gsk_mock', 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'openai/gpt-oss-120b', stream: true, messages: [{ role: 'system', content: 'Return exactly 6 test cases.' }, { role: 'user', content: 'x' }] }),
  });
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const events = (await res.text()).split('\n\n').filter(Boolean).map((e) => e.replace(/^data: /, ''));
  assert.equal(events.at(-1), '[DONE]');
  const chunks = events.slice(0, -1).map((e) => JSON.parse(e));
  const text = chunks.map((c) => c.choices[0].delta.content || '').join('');
  assert.equal(JSON.parse(text).testCases.length, 6);
  assert.ok(chunks.length > 3, 'content arrives in several chunks');
  assert.equal(chunks.at(-1).choices[0].finish_reason, 'stop');
  assert.equal(chunks.at(-1).x_groq.usage.prompt_tokens, 1200);
});

test('TEST-04 control endpoint rejects unknown modes and reset clears the queue', async () => {
  const bad = await fetch(`${base}/__mock/next`, { method: 'POST', body: JSON.stringify({ modes: ['nope'] }) });
  assert.equal(bad.status, 400);
  await queue(['tooLarge']);
  await fetch(`${base}/__mock/reset`, { method: 'POST' });
  assert.equal((await call().p).truncated, false);
});
