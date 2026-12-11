// SEC-05 / owner decision 65.1 rule 7: Test key, model discovery and model execution fail closed when the provider's
// optional site access is absent. The worker modules run here against an in-memory `chrome` (storage and
// permissions); `fetch` fails the test if anything is sent without the permission.
import { test } from 'node:test';
import assert from 'node:assert/strict';

function area() {
  const data = {};
  return {
    data,
    async get(keys) {
      const list = keys == null ? Object.keys(data) : [].concat(keys);
      return Object.fromEntries(list.filter((k) => k in data).map((k) => [k, data[k]]));
    },
    async set(o) { Object.assign(data, o); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };
}

const granted = new Set();
globalThis.chrome = {
  storage: { local: area(), session: area() },
  permissions: { contains: async ({ origins }) => origins.every((o) => granted.has(o)) },
  runtime: { getURL: (p = '') => `chrome-extension://abcdefghijklmnop/${p}` },
};
let sent = 0;
globalThis.fetch = async () => {
  sent++;
  return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"ok":true}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
};

const { checkHostAccess, openRun } = await import('../background/model-call.js');
const { mergeSettings } = await import('../shared/settings.js');

const settings = mergeSettings({ stream: false });
const estimate = { inputTokens: 1, outputTokens: 1, costUsd: null, priceKnown: false };
const ctx = { signal: new AbortController().signal, progress: () => {} };

test('SEC-05 decision 65.1 rule 7 a call to a provider without its site access is refused before anything is sent', async () => {
  await chrome.storage.local.set({ anthropicKey: 'sk-ant-unit-0001' });
  granted.clear();
  sent = 0;
  await assert.rejects(checkHostAccess('anthropic', settings), (e) => e.code === 'permission' && /no access to api\.anthropic\.com, so nothing was sent/.test(e.message));
  const run = await openRun(ctx, { settings, estimate });
  await assert.rejects(run.call({ task: 't', model: 'anthropic:claude-haiku-5-5', system: 'S', user: 'U' }), (e) => e.code === 'permission');
  assert.equal(sent, 0);
  // The refusal is not an answer about the key: "Key rejected" is not set (decision 62).
  assert.equal((await chrome.storage.local.get('anthropicKeyState')).anthropicKeyState, undefined);
});

test('SEC-05 decision 65.1 with the site access granted the call goes out; Groq and the dev mock need no optional access', async () => {
  granted.add('https://api.anthropic.com/*');
  sent = 0;
  const run = await openRun(ctx, { settings, estimate });
  const res = await run.call({ task: 't', model: 'anthropic:claude-haiku-5-5', system: 'S', user: 'U' });
  assert.equal(res.text, '{"ok":true}');
  assert.equal(sent, 1);
  await checkHostAccess('groq', settings);
  await checkHostAccess('openai', mergeSettings({ dev: { enabled: true, baseUrl: 'http://localhost:4320/openai/v1' } }));
  await assert.rejects(checkHostAccess('openai', settings), (e) => e.code === 'permission');
});

test('SEC-05 decision 65.1 rule 7 Test key and Refresh model list check the same site access before listing models', async () => {
  const { readFileSync } = await import('node:fs');
  const sw = readFileSync(new URL('../background/sw.js', import.meta.url), 'utf8');
  const route = sw.slice(sw.indexOf("case 'key:test':"), sw.indexOf("case 'local:refresh':"));
  assert.ok(route.indexOf('await checkHostAccess(provider, settings);') > 0);
  assert.ok(route.indexOf('await checkHostAccess(provider, settings);') < route.indexOf('await listModels('));
});
