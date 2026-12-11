// LLM-13 / owner decision 65: more cloud model providers (Anthropic, OpenAI, Google Gemini, OpenRouter) beside Groq.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PROVIDERS, CLOUD_PROVIDERS, providerOf, providerModelName, toModelId, providerBaseUrl, hostPermissionFor, keyStorageNames,
  isKeyStorageName, missingKeys, keyBlockText, providerChatModels, providerModels, optionalProviderPermissions,
} from '../shared/providers.js';
import { buildAnthropicBody, parseAnthropicMessage, createAnthropicSseParser, anthropicHeaders, ANTHROPIC_VERSION } from '../background/llm/anthropic.js';
import { callModel, listModels } from '../background/llm/groq.js';
import { createRun } from '../background/llm/run.js';
import { modelIdentity, sameModel, modelLabel, availableModels } from '../shared/local-model.js';
import { reviewModelFor } from '../shared/review.js';
import { authOutcome } from '../shared/key-state.js';
import { keyPill } from '../shared/workflow.js';
import { DEFAULT_OUTPUT_CAPS, DEFAULT_MODELS } from '../shared/constants.js';
import { mergeSettings } from '../shared/settings.js';
import { readFileSync } from 'node:fs';

const settings = { temperature: 0.2, reasoningEffort: 'medium', outputCaps: DEFAULT_OUTPUT_CAPS, timeoutSec: 30 };
const noSleep = async () => {};

function fakeFetch(responses) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    const headers = new Headers(r.headers || {});
    const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      headers,
      text: async () => text,
      json: async () => JSON.parse(text),
    };
  };
  fn.calls = calls;
  return fn;
}

const chatOk = (content, finish = 'stop') => ({ choices: [{ message: { content }, finish_reason: finish }], usage: { prompt_tokens: 7, completion_tokens: 9 } });

// ------------------------------------------------------------ registry and ids

test('LLM-13 decision 65 model ids carry the provider; Groq ids stay bare', () => {
  assert.deepEqual(CLOUD_PROVIDERS, ['groq', 'anthropic', 'openai', 'google', 'openrouter']);
  assert.equal(providerOf('openai/gpt-oss-120b'), 'groq');
  assert.equal(providerOf('anthropic:claude-sonnet-5-5'), 'anthropic');
  assert.equal(providerOf('openai:gpt-5'), 'openai');
  assert.equal(providerOf('google:gemini-flash-latest'), 'google');
  assert.equal(providerOf('openrouter:openai/gpt-oss-120b'), 'openrouter');
  assert.equal(providerOf('local:llama3.2:3b'), 'local');
  assert.equal(providerOf(''), '');
  assert.equal(providerModelName('openrouter:openai/gpt-oss-120b'), 'openai/gpt-oss-120b');
  assert.equal(providerModelName('anthropic:claude-haiku-5-5'), 'claude-haiku-5-5');
  assert.equal(providerModelName('qwen/qwen3.8-27b'), 'qwen/qwen3.8-27b');
  assert.equal(toModelId('google', 'models/gemini-pro-latest'), 'google:gemini-pro-latest');
  assert.equal(toModelId('groq', 'openai/gpt-oss-20b'), 'openai/gpt-oss-20b');
});

test('LLM-12 LLM-13 base URLs; the dev override (localhost only) applies to every cloud provider', () => {
  assert.equal(providerBaseUrl('anthropic', {}), 'https://api.anthropic.com/v1');
  assert.equal(providerBaseUrl('google', {}), 'https://generativelanguage.googleapis.com/v1beta/openai');
  assert.equal(providerBaseUrl('openrouter', {}), 'https://openrouter.ai/api/v1');
  const dev = { dev: { enabled: true, baseUrl: 'http://localhost:4320/openai/v1/' } };
  for (const p of CLOUD_PROVIDERS) assert.equal(providerBaseUrl(p, dev), 'http://localhost:4320/openai/v1');
  assert.equal(providerBaseUrl('openai', { dev: { enabled: true, baseUrl: 'http://evil.example/v1' } }), 'https://api.openai.com/v1');
  assert.equal(providerBaseUrl('openai', { dev: { enabled: false, baseUrl: 'http://localhost:1/v1' } }), 'https://api.openai.com/v1');
});

test('SEC-05 LLM-13 optional host permissions: none for Groq or the dev mock; the manifest lists exactly the others', () => {
  assert.equal(hostPermissionFor('groq', {}), null);
  assert.equal(hostPermissionFor('anthropic', {}), 'https://api.anthropic.com/*');
  assert.equal(hostPermissionFor('openai', { dev: { enabled: true, baseUrl: 'http://localhost:4320/openai/v1' } }), null);
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  for (const p of optionalProviderPermissions()) {
    assert.ok(manifest.optional_host_permissions.includes(p), p);
    assert.ok(!manifest.host_permissions.includes(p), `${p} must not be a required permission`);
  }
  assert.ok(manifest.host_permissions.includes(PROVIDERS.groq.permission));
});

test('SEC-01 LLM-13 key storage names: Groq keeps its names, others get their own', () => {
  assert.deepEqual(keyStorageNames('groq'), { plain: 'groqKey', enc: 'groqKeyEnc', state: 'keyState' });
  assert.deepEqual(keyStorageNames('openrouter'), { plain: 'openrouterKey', enc: 'openrouterKeyEnc', state: 'openrouterKeyState' });
  assert.equal(isKeyStorageName('anthropicKeyEnc'), true);
  assert.equal(isKeyStorageName('keyState'), true);
  assert.equal(isKeyStorageName('settings'), false);
});

test('LLM-10 LLM-13 key gate names each provider that lacks a key; local models need none', () => {
  const keys = { groq: { saved: false }, anthropic: { saved: true } };
  assert.deepEqual(missingKeys(['anthropic:claude-sonnet-5-5', 'local:x'], keys), []);
  assert.equal(keyBlockText(['openai/gpt-oss-120b'], keys), 'Add your Groq API key in Settings first.');
  assert.equal(keyBlockText(['openai:gpt-5', 'google:gemini-pro-latest'], keys), 'Add your API keys in Settings first: OpenAI, Google Gemini.');
  assert.equal(keyBlockText(['anthropic:claude-sonnet-5-5'], keys), '');
});

test('LLM-02 LLM-13 model list answers keep chat models only', () => {
  const openai = providerChatModels('openai', { data: ['gpt-5', 'gpt-5-mini', 'o4-mini', 'text-embedding-3-small', 'gpt-4o-realtime-preview', 'dall-e-3', 'whisper-1', 'gpt-image-1', 'tts-1', 'omni-moderation-latest', 'gpt-3.5-turbo-instruct'].map((id) => ({ id })) });
  assert.deepEqual(openai.map((m) => m.id), ['openai:gpt-5', 'openai:gpt-5-mini', 'openai:o4-mini']);
  const google = providerChatModels('google', { data: ['models/gemini-pro-latest', 'models/gemini-flash-latest', 'models/text-embedding-004', 'models/gemini-embedding-001', 'models/imagen-4', 'models/gemma-3-27b-it'].map((id) => ({ id })) });
  assert.deepEqual(google.map((m) => m.id), ['google:gemini-flash-latest', 'google:gemini-pro-latest', 'google:gemma-3-27b-it']);
  const or = providerChatModels('openrouter', { data: [
    { id: 'anthropic/claude-sonnet-5.5', architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] } },
    { id: 'black-forest-labs/flux', architecture: { input_modalities: ['text'], output_modalities: ['image'] } },
    { id: 'meta/plain' },
  ] });
  assert.deepEqual(or.map((m) => m.id), ['openrouter:anthropic/claude-sonnet-5.5', 'openrouter:meta/plain']);
  assert.deepEqual(providerChatModels('anthropic', { data: [{ id: 'claude-sonnet-5-5', type: 'model' }] }).map((m) => m.id), ['anthropic:claude-sonnet-5-5']);
  assert.deepEqual(providerModels('anthropic', null), ['anthropic:claude-opus-5-5', 'anthropic:claude-sonnet-5-5', 'anthropic:claude-haiku-5-5']);
  assert.deepEqual(providerModels('openai', null), []);
  assert.deepEqual(providerModels('openai', { models: [{ id: 'openai:gpt-5' }] }), ['openai:gpt-5']);
});

// ------------------------------------------------------------ pickers, identity, reviewer

test('LLM-13 decision 49 pickers: providers with a saved key are listed; Groq hides only when its key is missing and another provider has models', () => {
  const groq = DEFAULT_MODELS.map((m) => m.id);
  const s = mergeSettings(null);
  assert.deepEqual(availableModels(null, null, s, DEFAULT_MODELS), groq);
  assert.deepEqual(availableModels(null, null, s, DEFAULT_MODELS, { keys: { groq: { saved: true } }, caches: {} }), groq);
  const anth = ['anthropic:claude-opus-5-5', 'anthropic:claude-sonnet-5-5', 'anthropic:claude-haiku-5-5'];
  assert.deepEqual(availableModels(null, null, s, DEFAULT_MODELS, { keys: { anthropic: { saved: true } }, caches: {} }), anth);
  assert.deepEqual(availableModels(null, null, s, DEFAULT_MODELS, { keys: { groq: { saved: true }, anthropic: { saved: true } }, caches: {} }), [...groq, ...anth]);
  // OpenAI has no starting list: until it is refreshed, Groq's models stay so a picker is never empty.
  assert.deepEqual(availableModels(null, null, s, DEFAULT_MODELS, { keys: { openai: { saved: true } }, caches: {} }), groq);
  assert.deepEqual(availableModels(null, null, s, DEFAULT_MODELS, { keys: { openai: { saved: true } }, caches: { openai: { models: [{ id: 'openai:gpt-5' }] } } }), ['openai:gpt-5']);
});

test('LLM-13 decision 65.3 picker entries keep a provider-and-model identity; independence uses the underlying model', () => {
  assert.equal(modelIdentity('anthropic:Claude-Sonnet-5-5'), 'anthropic:claude-sonnet-5-5');
  assert.equal(modelIdentity('google:models/gemini-pro-latest'), 'google:gemini-pro-latest');
  assert.equal(modelIdentity('openrouter:openai/gpt-oss-120b'), 'openrouter:openai/gpt-oss-120b');
  // Decision 65.3 (supersedes the provider-and-model reading of decision 55 for independence).
  assert.equal(sameModel('openrouter:openai/gpt-oss-120b', 'openai/gpt-oss-120b'), true);
  assert.equal(sameModel('anthropic:claude-sonnet-5-5', 'anthropic:CLAUDE-SONNET-5-5'), true);
  assert.equal(modelLabel('anthropic:claude-sonnet-5-5'), 'claude-sonnet-5-5 (Anthropic)');
  assert.equal(modelLabel('openrouter:openai/gpt-5'), 'openai/gpt-5 (OpenRouter)');
  assert.equal(modelLabel('openai/gpt-oss-20b'), 'openai/gpt-oss-20b');
});

test('GEN-09 decisions 30 55 LLM-13 automatic reviewer: another model of the generator\'s provider when there is one', () => {
  const anth = ['anthropic:claude-opus-5-5', 'anthropic:claude-sonnet-5-5', 'anthropic:claude-haiku-5-5'];
  assert.equal(reviewModelFor('auto', 'anthropic:claude-sonnet-5-5', anth).model, 'anthropic:claude-opus-5-5');
  assert.equal(reviewModelFor('auto', 'anthropic:claude-opus-5-5', anth).model, 'anthropic:claude-sonnet-5-5');
  // Groq keeps decision 30's pairing.
  assert.equal(reviewModelFor('auto', 'openai/gpt-oss-120b', DEFAULT_MODELS.map((m) => m.id)).model, 'openai/gpt-oss-20b');
  // Only one model of the provider: any other available model, never the generator.
  assert.equal(reviewModelFor('auto', 'openai:gpt-5', ['openai:gpt-5', 'anthropic:claude-haiku-5-5']).model, 'anthropic:claude-haiku-5-5');
  const none = reviewModelFor('auto', 'openai:gpt-5', ['openai:gpt-5']);
  assert.equal(none.model, null);
});

// ------------------------------------------------------------ Anthropic Messages API

test('LLM-13 Anthropic body: system apart, one user message, required max_tokens, temperature 0 to 1, no JSON mode', () => {
  const b = buildAnthropicBody({ model: 'anthropic:claude-sonnet-5-5', system: 'S', user: 'U', json: true }, { temperature: 1.6, outputCaps: DEFAULT_OUTPUT_CAPS });
  assert.deepEqual(b, { model: 'claude-sonnet-5-5', max_tokens: 32000, system: 'S', messages: [{ role: 'user', content: 'U' }], temperature: 1 });
  const c = buildAnthropicBody({ model: 'anthropic:x', system: 'S', user: 'U' }, { maxTokens: 500, outputCaps: DEFAULT_OUTPUT_CAPS }, { unsupported: ['temperature', 'max_tokens'] });
  assert.equal(c.temperature, undefined);
  assert.equal(c.max_tokens, 500);
  assert.deepEqual(anthropicHeaders('sk-ant-x'), { 'Content-Type': 'application/json', 'x-api-key': 'sk-ant-x', 'anthropic-version': ANTHROPIC_VERSION, 'anthropic-dangerous-direct-browser-access': 'true' });
});

test('LLM-13 Anthropic answer: text blocks joined, thinking left out, max_tokens is truncation', () => {
  const m = parseAnthropicMessage({ content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: '{"a":' }, { type: 'text', text: '1}' }], stop_reason: 'max_tokens', usage: { input_tokens: 5, output_tokens: 8, cache_read_input_tokens: 2 } });
  assert.deepEqual(m, { text: '{"a":1}', truncated: true, usageRaw: { prompt_tokens: 7, completion_tokens: 8 } });
  assert.equal(parseAnthropicMessage({ error: {} }), null);
});

test('LLM-06 LLM-13 Anthropic stream: text deltas in any split, usage from start and delta, error events', () => {
  const events = [
    'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12,"output_tokens":1}}}\n\n',
    'event: ping\ndata: {"type":"ping"}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"{\\"x\\":"}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"2}"}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":30}}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n',
  ].join('');
  const p = createAnthropicSseParser();
  for (let i = 0; i < events.length; i += 7) p.feed(events.slice(i, i + 7));
  p.end();
  assert.equal(p.state.text, '{"x":2}');
  assert.equal(p.state.finishReason, 'end_turn');
  assert.deepEqual(p.state.usage, { prompt_tokens: 12, completion_tokens: 30 });
  assert.equal(p.state.done, true);
  const e = createAnthropicSseParser();
  e.feed('event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":3}}\n');
  e.feed('event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n');
  assert.equal(e.state.finishReason, 'length');
  assert.deepEqual(e.state.error, { message: 'Overloaded', code: 'overloaded_error' });
});

test('LLM-10 LLM-13 callModel Anthropic: /messages with x-api-key, no Bearer; text and usage read back', async () => {
  const KEY = 'sk-ant-test-1234567890';
  const f = fakeFetch([{ status: 200, body: { content: [{ type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn', usage: { input_tokens: 11, output_tokens: 4 } } }]);
  const r = await callModel({ task: 'testcases', model: 'anthropic:claude-haiku-5-5', system: 'S', user: 'U', json: true }, { apiKey: KEY, settings, fetchImpl: f, sleep: noSleep });
  assert.equal(f.calls[0].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(f.calls[0].init.headers['x-api-key'], KEY);
  assert.equal(f.calls[0].init.headers.Authorization, undefined);
  assert.equal(f.calls[0].body.model, 'claude-haiku-5-5');
  assert.equal(f.calls[0].body.response_format, undefined);
  assert.equal(r.text, '{"ok":true}');
  assert.deepEqual(r.usage, { inputTokens: 11, outputTokens: 4, reasoningTokens: 0, estimated: false });
  assert.equal(r.model, 'anthropic:claude-haiku-5-5');
});

test('LLM-05 LLM-13 Anthropic errors: 401 names the provider and never shows the key; 529 overloaded retries once', async () => {
  const KEY = 'sk-ant-secret-0987654321';
  const f = fakeFetch([{ status: 401, body: { type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key ${KEY}` } } }]);
  await assert.rejects(callModel({ task: 't', model: 'anthropic:claude-sonnet-5-5', system: 'S', user: 'U' }, { apiKey: KEY, settings, fetchImpl: f, sleep: noSleep }),
    (e) => e.code === 'auth' && e.message === 'Anthropic rejected the API key. Check it in Settings.' && e.status === 401);
  const g = fakeFetch([
    { status: 529, body: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } },
    { status: 200, body: { content: [{ type: 'text', text: 'fine' }], stop_reason: 'end_turn' } },
  ]);
  const r = await callModel({ task: 't', model: 'anthropic:claude-sonnet-5-5', system: 'S', user: 'U' }, { apiKey: KEY, settings, fetchImpl: g, sleep: noSleep });
  assert.equal(r.text, 'fine');
  const h = fakeFetch([{ status: 400, body: { type: 'error', error: { type: 'invalid_request_error', message: `bad ${KEY}` } } }]);
  await assert.rejects(callModel({ task: 't', model: 'anthropic:claude-sonnet-5-5', system: 'S', user: 'U' }, { apiKey: KEY, settings, fetchImpl: h, sleep: noSleep }),
    (e) => e.code === 'api' && !e.message.includes(KEY) && /^Anthropic returned an error \(HTTP 400\)/.test(e.message));
});

test('LLM-06 LLM-13 callModel Anthropic streaming', async () => {
  const sse = [
    'data: {"type":"message_start","message":{"usage":{"input_tokens":3,"output_tokens":1}}}\n\n',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"{\\"a\\":1}"}}\n\n',
    'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":5}}\n\n',
    'data: {"type":"message_stop"}\n\n',
  ].join('');
  const f = fakeFetch([{ status: 200, headers: { 'content-type': 'text/event-stream' }, body: sse }]);
  const r = await callModel({ task: 't', model: 'anthropic:claude-sonnet-5-5', system: 'S', user: 'U', stream: true }, { apiKey: 'sk-ant-1', settings, fetchImpl: f, sleep: noSleep });
  assert.equal(f.calls[0].body.stream, true);
  assert.equal(f.calls[0].body.stream_options, undefined);
  assert.equal(r.text, '{"a":1}');
  assert.equal(r.truncated, true);
  assert.equal(r.streamed, true);
  assert.deepEqual(r.usage, { inputTokens: 3, outputTokens: 5, reasoningTokens: 0, estimated: false });
});

// ------------------------------------------------------------ OpenAI-compatible providers

test('LLM-01 LLM-13 OpenAI, Gemini, OpenRouter: chat completions with a Bearer key, the provider\'s model name and token parameter', async () => {
  const cases = [
    ['openai:gpt-5', 'https://api.openai.com/v1/chat/completions', 'gpt-5', 'max_completion_tokens'],
    ['google:gemini-flash-latest', 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', 'gemini-flash-latest', 'max_tokens'],
    ['openrouter:openai/gpt-oss-120b', 'https://openrouter.ai/api/v1/chat/completions', 'openai/gpt-oss-120b', 'max_tokens'],
  ];
  for (const [model, url, name, param] of cases) {
    const f = fakeFetch([{ status: 200, body: chatOk('{"a":1}') }]);
    const r = await callModel({ task: 't', model, system: 'S', user: 'U', json: true, stream: true }, { apiKey: 'k-123', settings: { ...settings, stream: false }, fetchImpl: f, sleep: noSleep });
    const b = f.calls[0].body;
    assert.equal(f.calls[0].url, url, model);
    assert.equal(f.calls[0].init.headers.Authorization, 'Bearer k-123');
    assert.equal(b.model, name);
    assert.ok(b[param] > 0, `${model} ${param}`);
    assert.equal(b[param === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens'], undefined);
    // reasoning_effort stays a Groq gpt-oss parameter (LLM-03), even for the same model through OpenRouter.
    assert.equal(b.reasoning_effort, undefined);
    assert.deepEqual(b.response_format, { type: 'json_object' });
    // Streamed answers ask for usage at the end.
    assert.deepEqual(b.stream_options, { include_usage: true });
    assert.equal(r.text, '{"a":1}');
  }
});

test('LLM-05 LLM-13 Gemini answers an invalid key with HTTP 400: treated as a rejected key; OpenRouter 402 explains credits', async () => {
  const f = fakeFetch([{ status: 400, body: [{ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }] }]);
  await assert.rejects(callModel({ task: 't', model: 'google:gemini-pro-latest', system: 'S', user: 'U' }, { apiKey: 'AIza-x', settings, fetchImpl: f, sleep: noSleep }),
    (e) => {
      assert.equal(e.code, 'auth');
      assert.equal(e.message, 'Gemini rejected the API key. Check it in Settings.');
      assert.equal(authOutcome({ ok: false, error: e, usedStoredKey: true }), 'rejected');
      return true;
    });
  const g = fakeFetch([{ status: 402, body: { error: { message: 'Insufficient credits', code: 402 } } }]);
  await assert.rejects(callModel({ task: 't', model: 'openrouter:x/y', system: 'S', user: 'U' }, { apiKey: 'sk-or-1', settings, fetchImpl: g, sleep: noSleep }),
    (e) => e.code === 'credits' && /OpenRouter says the account has no credits/.test(e.message));
  // Decision 62 is unchanged for other answers: a 400 that is not about the key never marks it rejected.
  const h = fakeFetch([{ status: 400, body: { error: { message: 'something else' } } }]);
  await assert.rejects(callModel({ task: 't', model: 'openai:gpt-5', system: 'S', user: 'U' }, { apiKey: 'sk-1', settings, fetchImpl: h, sleep: noSleep }),
    (e) => authOutcome({ ok: false, error: e, usedStoredKey: true }) === null);
});

test('LLM-05 LLM-13 OpenAI models that refuse a custom temperature: dropped, remembered, retried', async () => {
  const f = fakeFetch([
    { status: 400, body: { error: { message: "Unsupported value: 'temperature' does not support 0.2 with this model. Only the default (1) value is supported.", type: 'invalid_request_error', param: 'temperature', code: 'unsupported_value' } } },
    { status: 200, body: chatOk('done') },
  ]);
  const saved = {};
  const caps = { get: async () => ({}), set: async (m, p) => { saved[m] = p; } };
  const r = await callModel({ task: 't', model: 'openai:gpt-5', system: 'S', user: 'U' }, { apiKey: 'sk-1', settings, fetchImpl: f, sleep: noSleep, caps });
  assert.equal(r.text, 'done');
  assert.equal(f.calls[1].body.temperature, undefined);
  assert.deepEqual(saved['openai:gpt-5'], { unsupported: ['temperature'] });
});

test('LLM-02 LLM-11 LLM-13 listModels per provider: Anthropic headers and paging, OpenRouter checks the key first, Gemini 400 key error', async () => {
  const a = fakeFetch([{ status: 200, body: { data: [{ id: 'claude-sonnet-5-5', type: 'model' }], has_more: false } }]);
  const am = await listModels({ provider: 'anthropic', apiKey: 'sk-ant-1', settings: {}, fetchImpl: a });
  assert.equal(a.calls[0].url, 'https://api.anthropic.com/v1/models?limit=1000');
  assert.equal(a.calls[0].init.headers['x-api-key'], 'sk-ant-1');
  assert.deepEqual(am.map((m) => m.id), ['anthropic:claude-sonnet-5-5']);
  const o = fakeFetch([{ status: 401, body: { error: { message: 'No auth credentials found', code: 401 } } }]);
  await assert.rejects(listModels({ provider: 'openrouter', apiKey: 'sk-or-bad', settings: {}, fetchImpl: o }), (e) => e.code === 'auth' && e.message === 'OpenRouter rejected the API key. Check it in Settings.');
  assert.equal(o.calls[0].url, 'https://openrouter.ai/api/v1/key');
  const o2 = fakeFetch([{ status: 200, body: { data: { label: 'k' } } }, { status: 200, body: { data: [{ id: 'x/y' }] } }]);
  assert.deepEqual((await listModels({ provider: 'openrouter', apiKey: 'sk-or-1', settings: {}, fetchImpl: o2 })).map((m) => m.id), ['openrouter:x/y']);
  const g = fakeFetch([{ status: 400, body: [{ error: { code: 400, message: 'API key not valid.', status: 'INVALID_ARGUMENT' } }] }]);
  await assert.rejects(listModels({ provider: 'google', apiKey: 'AIza-bad', settings: {}, fetchImpl: g }), (e) => e.code === 'auth');
  await assert.rejects(listModels({ provider: 'openai', apiKey: '', settings: {} }), (e) => e.code === 'no_key' && e.message === 'No OpenAI API key. Add it in Settings.');
});

// ------------------------------------------------------------ runs and the key pill

test('LLM-10 LLM-13 decision 34 a run uses each provider\'s own key and names the provider whose key is missing', async () => {
  const seen = [];
  const run = createRun({
    settings: mergeSettings(null), keys: { groq: '', anthropic: 'sk-ant-1' }, keyMessages: { groq: 'Your Groq key is locked. Unlock it in Settings.' }, monthSpentUsd: 0,
    estimate: { inputTokens: 1, outputTokens: 1, costUsd: null, priceKnown: false },
    callModel: async (req, deps) => { seen.push([req.model, deps.apiKey]); return { text: 'x', usage: { inputTokens: 1, outputTokens: 1, reasoningTokens: 0 }, durationMs: 1 }; },
    recordUsage: async (rec) => { seen.push(['usage', rec.provider]); },
  });
  await run.call({ task: 't', model: 'anthropic:claude-sonnet-5-5', system: 'S', user: 'U' });
  assert.deepEqual(seen, [['anthropic:claude-sonnet-5-5', 'sk-ant-1'], ['usage', 'anthropic']]);
  await assert.rejects(run.call({ task: 't', model: 'openai/gpt-oss-120b', system: 'S', user: 'U' }), (e) => e.code === 'no_key' && e.message === 'Your Groq key is locked. Unlock it in Settings.');
  await assert.rejects(run.call({ task: 't', model: 'openai:gpt-5', system: 'S', user: 'U' }), (e) => e.code === 'no_key' && e.message === 'No OpenAI API key. Add it in Settings.');
});

test('UX-04 decision 65 key pill with several providers', () => {
  const p = (o) => keyPill({ saved: false, local: false, ...o });
  assert.equal(p({}).text, 'Add API key');
  assert.deepEqual(p({ providers: { anthropic: { saved: true } } }), { text: 'Anthropic key: saved', tone: 'ok', target: 'settings', label: 'Anthropic (Claude) key saved. Open Settings.' });
  assert.equal(p({ saved: true, providers: { groq: { saved: true }, openai: { saved: true } } }).text, '2 API keys saved');
  assert.equal(p({ providers: { openai: { saved: true }, google: { saved: true } }, local: true }).text, '2 API keys saved · Local model');
  assert.deepEqual(p({ providers: { openai: { saved: true, rejected: true } } }), { text: 'Key rejected', tone: 'error', target: 'settings', label: 'OpenAI rejected the saved key. Open Settings to check it.' });
  assert.equal(p({ providers: { google: { saved: true, locked: true } } }).text, 'Gemini key: locked');
});

// ------------------------------------------------------------ owner decision 66: cost and output limits

test('GEN-11 decision 66 rules 1 to 4 new providers: unknown price stays unknown, an edited $0 price gives no local exemption, the fallback cap applies only without a row', async () => {
  const { estimateRun, budgetCheck, estimateCostText, outputCapFor } = await import('../background/llm/usage.js');
  const s = mergeSettings(null);
  // Rule 1: no row, cost unknown, never $0.
  const est = estimateRun({ system: 'S'.repeat(400), user: 'U'.repeat(400), cases: 10, model: 'anthropic:claude-sonnet-5-5', pricing: s.pricing });
  assert.equal(est.priceKnown, false);
  assert.equal(est.costUsd, null);
  assert.equal(estimateCostText(est), 'unknown (price unavailable for this model)');
  // Rule 2: with a cap, an unpriced remote run asks for confirmation.
  assert.equal(budgetCheck({ estimateUsd: est.costUsd, local: est.local, monthSpentUsd: 0, budget: { perRunUsd: 1 } }).status, 'unpriced');
  // Rule 3: a user-entered $0 for a remote model is not the local exemption (decision 56).
  const zero = estimateRun({ system: 'S', user: 'U', cases: 5, model: 'openai:gpt-5', pricing: [{ model: 'openai:gpt-5', input: 0, output: 0, verified: false }] });
  assert.equal(zero.local, false);
  const capped = budgetCheck({ estimateUsd: zero.costUsd, local: zero.local, monthSpentUsd: 5, budget: { monthlyUsd: 1, action: 'block' } });
  assert.equal(capped.exempt, undefined);
  assert.equal(capped.status, 'over');
  // Rule 4: the provider rows apply; 8,192 only when no row matches.
  assert.equal(outputCapFor('anthropic:claude-sonnet-5-5', s.outputCaps), 32000);
  assert.equal(outputCapFor('anthropic:claude-sonnet-5-5', [{ pattern: '^openai/gpt-oss-', cap: 65536 }, { pattern: '.*', cap: 8192 }]), 8192);
});

test('decision 66 rule 5 Reset knows which edited tables it would replace', async () => {
  const { editedLimitTables } = await import('../shared/settings.js');
  const s = mergeSettings(null);
  assert.deepEqual(editedLimitTables(s), []);
  assert.deepEqual(editedLimitTables({ ...s, outputCaps: [{ pattern: '.*', cap: 4096 }] }), ['Output caps']);
  assert.deepEqual(editedLimitTables({ ...s, tpmLimits: { 'openai:gpt-5': 30000 }, pricing: [...s.pricing, { model: 'openai:gpt-5', input: 1, output: 2, verified: true }] }), ['Tokens-per-minute limits', 'Pricing']);
  // A table saved before decision 65 (no provider rows) counts as edited: Reset replaces it, after the warning.
  assert.deepEqual(editedLimitTables({ ...s, outputCaps: s.outputCaps.filter((r) => !/:/.test(r.pattern)) }), ['Output caps']);
});
