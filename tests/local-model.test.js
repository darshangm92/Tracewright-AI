// LLM-10 optional local provider (Phase 6), owner decisions 49 (every operation, masked, known $0, apart from cloud
// usage) and 50 (loopback only, fail closed, the narrowest Ollama origin setting).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkLocalUrl, isLocalModel, localModelName, toLocalModelId, modelLabel, availableModels, needsGroqKey, localModelNames,
  ollamaOriginsSetting, localEnabled, DEFAULT_LOCAL_URL, LOCAL_PRICE,
} from '../shared/local-model.js';
import { callModel, listLocalModels } from '../background/llm/groq.js';
import { createRun } from '../background/llm/run.js';
import { priceFor, estimateRun, estimateCostText, addUsage, budgetCheck, monthKey } from '../background/llm/usage.js';
import { defaultSettings, mergeSettings } from '../shared/settings.js';
import { DEFAULT_MODELS, DEFAULT_OUTPUT_CAPS } from '../shared/constants.js';

const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const LOCAL = toLocalModelId('llama3.2:3b');
const base = { temperature: 0.2, reasoningEffort: 'medium', outputCaps: DEFAULT_OUTPUT_CAPS, timeoutSec: 30 };
const on = (url = DEFAULT_LOCAL_URL) => ({ ...base, local: { enabled: true, url } });

function fakeFetch(responses) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return {
      ok: r.status >= 200 && r.status < 300, status: r.status, headers: new Headers(r.headers || {}),
      text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)), json: async () => r.body,
    };
  };
  fn.calls = calls;
  return fn;
}
const ok = (content) => ({ status: 200, body: { choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 7 } } });

test('LLM-10 decision 50 the local URL must be this computer: localhost, 127.0.0.1 or [::1], plain http', () => {
  const good = [
    ['http://localhost:11434/v1', 'http://localhost:11434/v1', null],
    ['http://localhost:11434/v1/', 'http://localhost:11434/v1', null],
    [' http://127.0.0.1:11434/v1 ', 'http://127.0.0.1:11434/v1', null],
    ['http://127.1:11434/v1', 'http://127.0.0.1:11434/v1', null], // the URL parser normalizes the short form
    ['http://[::1]:11434/v1', 'http://[::1]:11434/v1', 'http://[::1]/*'],
    ['http://[0:0:0:0:0:0:0:1]:11434/v1', 'http://[::1]:11434/v1', 'http://[::1]/*'],
    ['http://LOCALHOST:8080', 'http://localhost:8080', null],
  ];
  for (const [input, url, permission] of good) {
    const r = checkLocalUrl(input);
    assert.equal(r.ok, true, input);
    assert.equal(r.url, url, input);
    assert.equal(r.permission, permission, input);
  }
  const bad = [
    'https://localhost:11434/v1', 'http://192.168.1.20:11434/v1', 'http://10.0.0.5:11434/v1', 'http://0.0.0.0:11434/v1',
    'http://127.0.0.2:11434/v1', 'http://ollama.example.com/v1', 'http://localhost.example.com:11434/v1', 'http://localhost.:11434/v1',
    'http://user:pw@localhost:11434/v1', 'http://localhost:11434/v1?x=1', 'http://localhost:11434/v1#a', 'ftp://localhost/v1',
    'localhost:11434', '', null,
  ];
  for (const input of bad) assert.equal(checkLocalUrl(input).ok, false, String(input));
  assert.match(checkLocalUrl('http://192.168.1.20:11434/v1').error, /192\.168\.1\.20 is not this computer/);
});

test('LLM-10 local model ids carry the provider; labels, key needs and the Ollama origin setting', () => {
  assert.equal(LOCAL, 'local:llama3.2:3b');
  assert.equal(isLocalModel(LOCAL), true);
  assert.equal(isLocalModel('local:'), false);
  assert.equal(isLocalModel('openai/gpt-oss-120b'), false);
  assert.equal(localModelName(LOCAL), 'llama3.2:3b');
  assert.equal(modelLabel(LOCAL), 'llama3.2:3b (local, Ollama)');
  assert.equal(modelLabel('openai/gpt-oss-20b'), 'openai/gpt-oss-20b');
  assert.equal(needsGroqKey([LOCAL]), false);
  assert.equal(needsGroqKey([LOCAL, 'openai/gpt-oss-20b']), true);
  // Decision 50: the exact origin, never a wildcard.
  assert.equal(ollamaOriginsSetting(ORIGIN), `OLLAMA_ORIGINS=${ORIGIN}`);
  assert.deepEqual(localModelNames({ data: [{ id: 'qwen3:8b' }, { id: 'nomic-embed-text:latest' }, { id: 'llama3.2:3b' }, { id: 'qwen3:8b' }, {}] }), ['llama3.2:3b', 'qwen3:8b']);
});

test('LLM-10 decision 2 off by default; local models are offered only when on and listed from the URL set now', () => {
  const d = defaultSettings();
  assert.deepEqual(d.local, { enabled: false, url: 'http://localhost:11434/v1' });
  assert.deepEqual(mergeSettings({ local: { enabled: true } }).local, { enabled: true, url: 'http://localhost:11434/v1' });
  assert.equal(localEnabled(d), false);
  const groq = DEFAULT_MODELS.map((m) => m.id);
  const cache = { url: 'http://localhost:11434/v1', models: ['llama3.2:3b'] };
  assert.deepEqual(availableModels(null, cache, d, DEFAULT_MODELS), groq);
  assert.deepEqual(availableModels(null, cache, mergeSettings({ local: { enabled: true } }), DEFAULT_MODELS), [...groq, LOCAL]);
  assert.deepEqual(availableModels(null, cache, mergeSettings({ local: { enabled: true, url: 'http://127.0.0.1:11434/v1' } }), DEFAULT_MODELS), groq);
  assert.deepEqual(availableModels(null, cache, mergeSettings({ local: { enabled: true, url: 'http://192.168.1.2:11434/v1' } }), DEFAULT_MODELS), groq);
});

test('LLM-10 decisions 49 50 a local call goes to the loopback URL with the same masked messages, no key, no redirects', async () => {
  const req = { task: 'testcases', model: LOCAL, system: 'SYSTEM <EMAIL_1>', user: 'USER <EMAIL_1>', json: true };
  const f = fakeFetch([ok('{"a":1}')]);
  const r = await callModel(req, { apiKey: '', settings: on(), fetchImpl: f, extensionOrigin: ORIGIN });
  const c = f.calls[0];
  assert.equal(c.url, 'http://localhost:11434/v1/chat/completions');
  assert.deepEqual(c.init.headers, { 'Content-Type': 'application/json' }); // the Groq key is never sent to Ollama
  assert.equal(c.init.redirect, 'error');
  assert.equal(c.body.model, 'llama3.2:3b');
  assert.deepEqual(c.body.messages, [{ role: 'system', content: 'SYSTEM <EMAIL_1>' }, { role: 'user', content: 'USER <EMAIL_1>' }]);
  assert.deepEqual(c.body.response_format, { type: 'json_object' });
  assert.equal(c.body.max_completion_tokens, undefined);
  assert.equal(c.body.max_tokens, 8192);
  assert.equal(c.body.reasoning_effort, undefined);
  assert.equal(r.text, '{"a":1}');
  assert.equal(r.local, true);
  assert.deepEqual(r.usage, { inputTokens: 12, outputTokens: 7, reasoningTokens: 0, estimated: false });

  // A Groq call in the same settings still needs and sends the key, without the redirect option.
  const g = fakeFetch([ok('{}')]);
  await callModel({ ...req, model: 'openai/gpt-oss-20b' }, { apiKey: 'gsk_x', settings: on(), fetchImpl: g });
  assert.equal(g.calls[0].init.headers.Authorization, 'Bearer gsk_x');
  assert.equal(g.calls[0].init.redirect, undefined);
  await assert.rejects(callModel({ ...req, model: 'openai/gpt-oss-20b' }, { apiKey: '', settings: on(), fetchImpl: g }), { code: 'no_key' });
});

test('LLM-10 decision 50 fail closed: local off, or a URL that is not this computer, sends nothing', async () => {
  const req = { task: 'review', model: LOCAL, system: 's', user: 'u', json: true };
  const f = fakeFetch([]);
  await assert.rejects(callModel(req, { apiKey: '', settings: base, fetchImpl: f }), { code: 'local_off' });
  await assert.rejects(callModel(req, { apiKey: '', settings: on('http://192.168.1.20:11434/v1'), fetchImpl: f }), { code: 'local_url', message: /not this computer.*Nothing was sent/ });
  await assert.rejects(callModel(req, { apiKey: '', settings: on('https://localhost:11434/v1'), fetchImpl: f }), { code: 'local_url' });
  assert.equal(f.calls.length, 0);
  await assert.rejects(listLocalModels({ settings: on('http://example.com/v1'), fetchImpl: f }), { code: 'local_url' });
  assert.equal(f.calls.length, 0);
});

test('LLM-10 decision 50 Ollama answers: 403 names the exact OLLAMA_ORIGINS value; 404 says pull; unreachable says start', async () => {
  const req = { task: 'testcases', model: LOCAL, system: 's', user: 'u', json: true };
  const f403 = fakeFetch([{ status: 403, body: '' }]);
  await assert.rejects(callModel(req, { apiKey: '', settings: on(), fetchImpl: f403, extensionOrigin: ORIGIN }), (e) => {
    assert.equal(e.code, 'local_origin');
    assert.ok(e.message.includes(`set OLLAMA_ORIGINS=${ORIGIN} for Ollama, restart Ollama`), e.message);
    assert.doesNotMatch(e.message, /Groq/);
    return true;
  });
  await assert.rejects(callModel(req, { apiKey: '', settings: on(), fetchImpl: fakeFetch([{ status: 404, body: { error: { message: 'model "llama3.2:3b" not found' } } }]) }),
    { code: 'model_not_found', message: 'Ollama does not have the model "llama3.2:3b". Run "ollama pull llama3.2:3b" on this computer, then refresh the local model list in Settings.' });
  await assert.rejects(callModel(req, { apiKey: '', settings: on(), fetchImpl: fakeFetch([new TypeError('Failed to fetch')]) }),
    { code: 'network', message: 'Could not reach Ollama at http://localhost:11434/v1. Start Ollama on this computer, check the URL in Settings > Local model, and try again.' });
  await assert.rejects(callModel(req, { apiKey: '', settings: on(), fetchImpl: fakeFetch([{ status: 500, body: {} }, { status: 500, body: {} }]), sleep: async () => {} }),
    { code: 'server', message: /^Ollama is having problems \(HTTP 500\)/ });
});

test('LLM-06 LLM-10 a streamed local answer asks for usage and reads it from the final chunk', async () => {
  const enc = new TextEncoder();
  const pieces = [
    'data: {"choices":[{"index":0,"delta":{"content":"{\\"a\\":"}}]}\n\n',
    'data: {"choices":[{"index":0,"delta":{"content":"1}"},"finish_reason":"stop"}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":30,"completion_tokens":4}}\n\n',
    'data: [DONE]\n\n',
  ];
  const calls = [];
  const f = async (url, init) => {
    calls.push(JSON.parse(init.body));
    const body = new ReadableStream({ start(c) { for (const p of pieces) c.enqueue(enc.encode(p)); c.close(); } });
    return { ok: true, status: 200, headers: new Headers({ 'content-type': 'text/event-stream' }), body };
  };
  const r = await callModel({ task: 'testcases', model: LOCAL, system: 's', user: 'u', json: true, stream: true }, { apiKey: '', settings: on(), fetchImpl: f });
  assert.equal(calls[0].stream, true);
  assert.deepEqual(calls[0].stream_options, { include_usage: true });
  assert.equal(r.text, '{"a":1}');
  assert.deepEqual(r.usage, { inputTokens: 30, outputTokens: 4, reasoningTokens: 0, estimated: false });
});

test('LLM-10 listing local models: GET <url>/models, no key, no redirects; 403 names the origin setting', async () => {
  const f = fakeFetch([{ status: 200, body: { object: 'list', data: [{ id: 'llama3.2:3b', object: 'model', owned_by: 'library' }] } }]);
  const r = await listLocalModels({ settings: on('http://127.0.0.1:11434/v1/'), fetchImpl: f });
  assert.deepEqual(r, { url: 'http://127.0.0.1:11434/v1', models: ['llama3.2:3b'] });
  assert.equal(f.calls[0].url, 'http://127.0.0.1:11434/v1/models');
  assert.equal(f.calls[0].init.redirect, 'error');
  assert.equal(f.calls[0].init.headers, undefined);
  await assert.rejects(listLocalModels({ settings: on(), fetchImpl: fakeFetch([{ status: 403, body: '' }]), extensionOrigin: ORIGIN }), { code: 'local_origin', message: new RegExp(`OLLAMA_ORIGINS=${ORIGIN}`) });
  await assert.rejects(listLocalModels({ settings: on(), fetchImpl: fakeFetch([new TypeError('Failed to fetch')]) }), { code: 'network', message: /^Could not reach Ollama at http:\/\/localhost:11434\/v1/ });
});

test('LLM-09 GEN-11 decision 49 a local call has a known price of $0, never unknown, and caps never ask about it', () => {
  assert.equal(priceFor(LOCAL, []), LOCAL_PRICE);
  assert.equal(priceFor('some/unpriced', []), null);
  const est = estimateRun({ system: 'x'.repeat(4000), user: 'y'.repeat(4000), cases: 5, model: LOCAL, pricing: [] });
  assert.equal(est.priceKnown, true);
  assert.equal(est.costUsd, 0);
  assert.equal(est.local, true);
  assert.equal(estimateCostText(est), '$0.00 (local model)');
  // Never "unpriced" (no confirmation is asked), and a $0 run adds no spend, so even a month already over its cap
  // does not stop it.
  for (const monthSpentUsd of [0, 3]) {
    assert.equal(budgetCheck({ estimateUsd: est.costUsd, local: est.local, monthSpentUsd, budget: { perRunUsd: 0.01, monthlyUsd: 1, action: 'block' } }).status, 'ok');
  }
  assert.equal(budgetCheck({ estimateUsd: 0.5, monthSpentUsd: 3, budget: { monthlyUsd: 1 } }).status, 'over'); // Groq runs unchanged
});

test('LLM-09 decision 49 local usage is counted apart from Groq usage', () => {
  const at = new Date(2026, 11, 5);
  let t = addUsage(undefined, { model: 'openai/gpt-oss-20b', inputTokens: 100, outputTokens: 50, reasoningTokens: 0, durationMs: 1, costUsd: 0.002, at });
  t = addUsage(t, { model: LOCAL, inputTokens: 300, outputTokens: 70, reasoningTokens: 0, durationMs: 1, costUsd: 0, local: true, at });
  t = addUsage(t, { model: LOCAL, inputTokens: 10, outputTokens: 5, reasoningTokens: 0, durationMs: 1, costUsd: 0, local: true, at });
  const m = t.months[monthKey(at)];
  assert.deepEqual({ calls: m.calls, inputTokens: m.inputTokens, outputTokens: m.outputTokens, costUsd: m.costUsd, unpricedCalls: m.unpricedCalls }, { calls: 1, inputTokens: 100, outputTokens: 50, costUsd: 0.002, unpricedCalls: 0 });
  assert.deepEqual(m.local, { calls: 2, inputTokens: 310, outputTokens: 75, reasoningTokens: 0 });
});

test('LLM-10 decision 34 decision 49 the shared wrapper: local calls need no key, are recorded as local at $0; Groq calls still need the key', async () => {
  const recorded = [];
  const seen = [];
  const run = createRun({
    settings: { ...defaultSettings(), local: { enabled: true, url: DEFAULT_LOCAL_URL }, budget: { perRunUsd: 0.01, monthlyUsd: null, action: 'block' } },
    apiKey: '',
    keyMessage: 'Your Groq key is locked. Unlock it in Settings.',
    extensionOrigin: ORIGIN,
    monthSpentUsd: 0,
    estimate: { inputTokens: 100, outputTokens: 100, costUsd: 0, priceKnown: true },
    callModel: async (r, d) => { seen.push(d.extensionOrigin); return { text: '{}', truncated: false, durationMs: 3, usage: { inputTokens: 40, outputTokens: 9, reasoningTokens: 0, estimated: false }, local: true }; },
    recordUsage: async (rec) => { recorded.push(rec); },
    throttleMs: 0,
  });
  const res = await run.call({ task: 'testcases', model: LOCAL, system: 's', user: 'u' });
  assert.equal(res.costUsd, 0);
  assert.equal(res.record.local, true);
  assert.equal(res.record.priceVerified, true);
  assert.deepEqual(seen, [ORIGIN]);
  assert.equal(recorded[0].local, true);
  assert.equal(recorded[0].costUsd, 0);
  assert.equal(run.summary().costUsd, 0);
  await assert.rejects(run.call({ task: 'review', model: 'openai/gpt-oss-120b', system: 's', user: 'u' }), { code: 'no_key', message: 'Your Groq key is locked. Unlock it in Settings.' });
});

test('GEN-11 decision 34 decision 49 local calls go on when the month is already over its cap', async () => {
  const run = createRun({
    settings: { ...defaultSettings(), budget: { perRunUsd: null, monthlyUsd: 1, action: 'block' } },
    apiKey: '', monthSpentUsd: 5, estimate: { inputTokens: 1, outputTokens: 1, costUsd: 0, priceKnown: true, local: true },
    callModel: async () => ({ text: '{}', truncated: false, durationMs: 1, usage: { inputTokens: 1, outputTokens: 1, reasoningTokens: 0, estimated: false } }),
    recordUsage: async () => {}, throttleMs: 0,
  });
  for (let i = 0; i < 3; i++) await run.call({ task: 'testcases', model: LOCAL, system: 's', user: 'u', label: `Batch ${i + 1}` });
  assert.equal(run.summary().calls.length, 3);
});
