// LLM-13 / owner decision 65 end to end: API keys for Anthropic (Claude), OpenAI, Google Gemini and OpenRouter beside
// Groq. The mock server plays every provider behind the dev base URL (LLM-12), so no real key and no real host.
import { test, expect, openFixture, openPanel, storage, waitForStorage, MOCK_BASE, mockReset } from './fixtures.mjs';

/** A small stopped recording, stored directly: these tests are about the providers, not the recorder. */
function seededRecording(tabId) {
  const url = 'http://localhost:4310/lightning/o/Opportunity/new';
  const target = { tag: 'button', role: 'button', accessibleName: 'Save', candidates: [{ strategy: 'role', role: 'button', name: 'Save', exact: true, value: 'button', score: 95, matchCount: 1, totalCount: 1 }], shadowPath: [] };
  return {
    id: 'rec-providers', active: false, tabId, windowId: 1, startedAt: Date.now() - 60_000, stoppedAt: Date.now(),
    org: { host: 'localhost', orgType: 'Not Salesforce', overridden: false }, lang: 'en', options: { maskAllTyped: false },
    events: [
      { id: 'e1', type: 'navigate', ts: Date.now() - 50_000, url, fromUrl: '', frame: { isTop: true, frameId: 0 }, framePath: [], target: null },
      { id: 'e2', type: 'click', ts: Date.now() - 40_000, url, frame: { isTop: true }, framePath: [], target },
    ],
    snapshots: [], warnings: [], dropped: 0, contextOverride: null,
  };
}

async function setup(context, sw, extensionId, consoleErrors) {
  await mockReset();
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  await sw.evaluate(async (rec) => chrome.storage.local.set({ recording: rec }), seededRecording(tabId));
  await sw.evaluate(async () => chrome.storage.local.set({ settings: { generation: { batchSize: 25, previewSeen: true } } }));
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.getByRole('tab', { name: 'Settings' }).click();
  await panel.getByLabel('Dev mode').check();
  await panel.getByLabel('Model provider base URL override').fill(MOCK_BASE);
  await expect.poll(async () => (await storage(sw, 'settings')).dev.baseUrl).toBe(MOCK_BASE);
  return panel;
}

/** Choose a provider in Settings > API keys and save its key; returns the message shown. */
async function saveKey(panel, provider, key) {
  const section = panel.locator('#api-keys');
  await section.getByLabel('Provider', { exact: true }).selectOption(provider);
  await section.getByLabel('API key', { exact: true }).fill(key);
  await section.getByRole('button', { name: 'Save key' }).click();
  const msg = section.locator('.msg-ok, .msg-error');
  await expect(msg).toBeVisible();
  return msg;
}

async function generate(panel, sw) {
  await panel.getByRole('tab', { name: 'Generate' }).click();
  await expect(panel.getByRole('button', { name: 'Generate test cases' })).toBeEnabled();
  const before = await storage(sw, 'job');
  await panel.getByRole('button', { name: 'Generate test cases' }).click();
  const job = await waitForStorage(sw, 'job', (j) => j && (!before || j.id !== before.id) && (j.status === 'done' || j.status === 'failed'), 30_000);
  expect(job.error || '').toBe('');
  return waitForStorage(sw, 'results', (r) => r && r.testCases && r.testCases.length > 0, 10_000);
}

test('LLM-13 decision 65 Anthropic: key saved apart from Groq, Claude models listed, generation through the Messages API', async ({ context, sw, extensionId, consoleErrors, servers }) => {
  const panel = await setup(context, sw, extensionId, consoleErrors);
  const pill = panel.locator('#key-pill');
  await expect(pill).toHaveText('Add API key');

  // Saving the key tests it, loads the Claude models and, as no Groq key exists, makes a Claude model the default.
  const msg = await saveKey(panel, 'anthropic', 'sk-ant-mock-key-for-tests-0001');
  await expect(msg).toHaveText('Key saved. Key works (3 models). Default model set to claude-opus-5-5 (Anthropic).');
  await expect(pill).toHaveText('Anthropic key: saved');
  expect(await storage(sw, 'anthropicKey')).toBe('sk-ant-mock-key-for-tests-0001');
  expect(await storage(sw, 'groqKey')).toBeUndefined();
  expect((await storage(sw, 'settings')).model).toBe('anthropic:claude-opus-5-5');
  expect((await storage(sw, 'providerModelCache')).anthropic.models.map((m) => m.id)).toEqual(['anthropic:claude-haiku-5-5', 'anthropic:claude-opus-5-5', 'anthropic:claude-sonnet-5-5']);
  // The provider choice says which keys exist; Groq's own section text is unchanged.
  await expect(panel.locator('#key-provider option[value="anthropic"]')).toHaveText('Anthropic (Claude) (key saved)');

  // Pickers list the Claude models; Groq's are hidden while no Groq key is saved.
  await panel.getByRole('tab', { name: 'Generate' }).click();
  const options = await panel.getByRole('tabpanel', { name: 'Generate' }).getByLabel('Model', { exact: true }).locator('option').allTextContents();
  expect(options).toEqual(['claude-haiku-5-5 (Anthropic)', 'claude-opus-5-5 (Anthropic)', 'claude-sonnet-5-5 (Anthropic)']);

  const results = await generate(panel, sw);
  expect(results.testCases[0].id).toBe('TC-001');
  const call = servers.groq.headersSeen.filter((h) => h.method === 'POST').at(-1);
  expect(call).toMatchObject({ path: '/openai/v1/messages', bearer: null, xApiKey: 'sk-ant-', anthropicVersion: '2023-06-01', browserAccess: 'true' });
  const body = servers.groq.requests.at(-1);
  expect(body.model).toBe('claude-opus-5-5');
  expect(typeof body.system).toBe('string');
  expect(body.messages).toHaveLength(1);
  expect(body.max_tokens).toBe(32000);
  expect(body.response_format).toBeUndefined();
  expect((await storage(sw, 'usageTotals')).last).toMatchObject({ model: 'anthropic:claude-opus-5-5', provider: 'anthropic', inputTokens: 1200, outputTokens: 2400 });

  // GEN-09 decisions 30, 55, 65: the automatic reviewer of a Claude run is another Claude model (the worker sees the
  // same models as the panel), never the generator.
  await panel.getByRole('tab', { name: /^Results/ }).click();
  const review = panel.getByRole('tabpanel', { name: 'Results' }).locator('#review-section');
  await expect(review.locator('#reviewer-line')).toContainText('Reviewer: claude-haiku-5-5 (Anthropic) (automatic');
  await review.getByRole('button', { name: 'Review suite' }).click();
  await waitForStorage(sw, 'results', (r) => r.review && r.review.overallScore != null, 20_000);
  expect(servers.groq.requests.at(-1).model).toBe('claude-haiku-5-5');
  expect(consoleErrors).toEqual([]);
});

test('LLM-13 decision 65 OpenAI, Gemini and OpenRouter: one Bearer key each, generation through Gemini, removing a key removes its models', async ({ context, sw, extensionId, consoleErrors, servers }) => {
  const panel = await setup(context, sw, extensionId, consoleErrors);
  const pill = panel.locator('#key-pill');
  await expect(await saveKey(panel, 'openai', 'sk-mock-openai-key-0001')).toHaveText('Key saved. Key works (2 models). Default model set to gpt-5 (OpenAI).');
  await expect(await saveKey(panel, 'google', 'AIza-mock-gemini-key-0001')).toHaveText('Key saved. Key works (2 models).');
  await expect(await saveKey(panel, 'openrouter', 'sk-or-mock-key-0001')).toHaveText('Key saved. Key works (1 model).');
  await expect(pill).toHaveText('3 API keys saved');
  const cache = await storage(sw, 'providerModelCache');
  expect(cache.openai.models.map((m) => m.id)).toEqual(['openai:gpt-5', 'openai:gpt-5-mini']);
  expect(cache.google.models.map((m) => m.id)).toEqual(['google:gemini-flash-latest', 'google:gemini-pro-latest']);
  expect(cache.openrouter.models.map((m) => m.id)).toEqual(['openrouter:openai/gpt-oss-120b']);
  // OpenRouter lists models without a key, so its key is checked first.
  expect(servers.groq.headersSeen.some((h) => h.path === '/openai/v1/key' && h.bearer === 'sk-or-')).toBe(true);

  // Generate with a Gemini model: its model name, its output limit parameter, usage asked for in the stream.
  await panel.getByRole('tab', { name: 'Generate' }).click();
  await panel.getByRole('tabpanel', { name: 'Generate' }).getByLabel('Model', { exact: true }).selectOption('google:gemini-flash-latest');
  await expect.poll(async () => (await storage(sw, 'settings')).model).toBe('google:gemini-flash-latest');
  await generate(panel, sw);
  const body = servers.groq.requests.at(-1);
  expect(body.model).toBe('gemini-flash-latest');
  expect(body.max_tokens).toBe(32768);
  expect(body.max_completion_tokens).toBeUndefined();
  expect(body.stream_options).toEqual({ include_usage: true });
  expect(servers.groq.headersSeen.filter((h) => h.method === 'POST').at(-1)).toMatchObject({ path: '/openai/v1/chat/completions', bearer: 'AIza' });

  // Removing the OpenRouter key removes its models; the others stay.
  await panel.getByRole('tab', { name: 'Settings' }).click();
  const section = panel.locator('#api-keys');
  await section.getByLabel('Provider', { exact: true }).selectOption('openrouter');
  await section.getByRole('button', { name: 'Remove key' }).click();
  await panel.getByRole('dialog', { name: 'Remove the OpenRouter key?' }).getByRole('button', { name: 'Remove' }).click();
  await expect(section.locator('.msg-ok')).toHaveText('Key removed.');
  await expect(pill).toHaveText('2 API keys saved');
  await expect.poll(async () => Object.keys(await storage(sw, 'providerModelCache')).sort()).toEqual(['google', 'openai']);
  expect(await storage(sw, 'openrouterKey')).toBeUndefined();
  expect(consoleErrors).toEqual([]);
});

test('LLM-05 LLM-13 decision 62 a rejected Anthropic key turns the pill red and names Anthropic; Groq is not affected', async ({ context, sw, extensionId, consoleErrors }) => {
  const panel = await setup(context, sw, extensionId, consoleErrors);
  const msg = await saveKey(panel, 'anthropic', 'sk-wrong-prefix-0001');
  await expect(msg).toHaveText('Key saved. Anthropic rejected the API key. Check it in Settings.');
  await expect(panel.locator('#key-pill')).toHaveText('Key rejected');
  await expect(panel.locator('#key-pill')).toHaveClass(/pill-error/);
  await expect(panel.locator('#api-keys')).toContainText('Anthropic (Claude) rejected this key the last time it was used.');
  expect(await storage(sw, 'anthropicKeyState')).toMatchObject({ rejected: true });
  expect(await storage(sw, 'keyState')).toBeUndefined();
  expect(consoleErrors).toEqual([]);
});

test('decisions 65.1 65.3 65.4 access is explained first; the same model through OpenRouter cannot review Groq\'s; a Groq selection without its key is unavailable, never rerouted', async ({ context, sw, extensionId, consoleErrors }) => {
  await mockReset();
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  await sw.evaluate(async (rec) => chrome.storage.local.set({ recording: rec }), seededRecording(tabId));
  await sw.evaluate(async () => chrome.storage.local.set({ settings: { generation: { batchSize: 25, previewSeen: true } } }));
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.getByRole('tab', { name: 'Settings' }).click();
  const section = panel.locator('#api-keys');

  // 65.1 rule 6: before Save key, the panel says which site Chrome will ask for and why (Groq's access is built in).
  await expect(section.locator('#key-access')).toBeHidden();
  await section.getByLabel('Provider', { exact: true }).selectOption('anthropic');
  await expect(section.locator('#key-access')).toHaveText(/^When you click Save key, Chrome asks to let Tracewright reach api\.anthropic\.com: the only site this key is sent to/);
  // With the development mock every request goes to localhost, so there is nothing to ask for.
  await panel.getByLabel('Dev mode').check();
  await panel.getByLabel('Model provider base URL override').fill(MOCK_BASE);
  await expect.poll(async () => (await storage(sw, 'settings')).dev.baseUrl).toBe(MOCK_BASE);
  await expect(section.locator('#key-access')).toBeHidden();

  await expect(await saveKey(panel, 'groq', 'gsk_mock_key_for_tests_0001')).toHaveText('Key saved.');
  await expect(await saveKey(panel, 'openrouter', 'sk-or-mock-key-0001')).toHaveText('Key saved. Key works (1 model).');
  expect((await storage(sw, 'settings')).model).toBe('openai/gpt-oss-120b'); // the Groq default runs: unchanged
  await generate(panel, sw);

  // 65.3: OpenRouter's openai/gpt-oss-120b is the model that generated the run (through Groq): refused, explained,
  // not offered, nothing substituted.
  await sw.evaluate(async () => { const { settings } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, reviewModel: 'openrouter:openai/gpt-oss-120b' } }); });
  await panel.getByRole('tab', { name: /^Results/ }).click();
  const review = panel.getByRole('tabpanel', { name: 'Results' }).locator('#review-section');
  await expect(review.getByRole('alert')).toContainText('openai/gpt-oss-120b (OpenRouter) is the same underlying model as openai/gpt-oss-120b, which generated these cases (through another provider, version or snapshot), so it cannot review them');
  const offered = await review.getByLabel('Review model').locator('option').evaluateAll((os) => os.map((o) => o.value));
  expect(offered).not.toContain('openrouter:openai/gpt-oss-120b');
  expect(offered).not.toContain('openai/gpt-oss-120b');
  expect(offered).toContain('openai/gpt-oss-20b');
  await expect(review.getByRole('button', { name: /Review/ })).toHaveCount(0);

  // 65.4 rules 4 to 6: remove the Groq key. Groq's models leave the pickers; the saved Groq selection stays, marked
  // unavailable, and Generate asks for an available model instead of running it elsewhere.
  await panel.getByRole('tab', { name: 'Settings' }).click();
  await section.getByLabel('Provider', { exact: true }).selectOption('groq');
  await section.getByRole('button', { name: 'Remove key' }).click();
  await panel.getByRole('dialog', { name: 'Remove the Groq key?' }).getByRole('button', { name: 'Remove' }).click();
  await expect(panel.locator('#key-pill')).toHaveText('OpenRouter key: saved');
  await panel.getByRole('tab', { name: 'Generate' }).click();
  const gen = panel.getByRole('tabpanel', { name: 'Generate' });
  const options = await gen.getByLabel('Model', { exact: true }).locator('option').allTextContents();
  expect(options).toEqual(['openai/gpt-oss-120b (unavailable: no Groq key)', 'openai/gpt-oss-120b (OpenRouter)']);
  await expect(gen.getByRole('button', { name: 'Generate test cases' })).toBeDisabled();
  await expect(gen.locator('#generate-why')).toHaveText('openai/gpt-oss-120b is unavailable: no Groq API key is saved. Choose an available model, or add the Groq key in Settings.');
  expect((await storage(sw, 'settings')).model).toBe('openai/gpt-oss-120b');
  // Choosing the available entry is the user's decision.
  await gen.getByLabel('Model', { exact: true }).selectOption('openrouter:openai/gpt-oss-120b');
  await expect(gen.getByRole('button', { name: 'Generate test cases' })).toBeEnabled();
  expect(consoleErrors).toEqual([]);
});

test('decision 65.1 a key being typed survives a settings change; only the access sentence follows it', async ({ context, sw, extensionId, consoleErrors }) => {
  await mockReset();
  const { tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await panel.getByRole('tab', { name: 'Settings' }).click();
  const section = panel.locator('#api-keys');
  await section.getByLabel('Provider', { exact: true }).selectOption('openai');
  await expect(section.locator('#key-access')).toContainText('api.openai.com');
  const input = section.getByLabel('API key', { exact: true });
  await input.fill('sk-typed-not-saved-0001');
  // Two settings saves while the key is typed (dev mode, then the debounced base URL).
  await panel.getByLabel('Dev mode').check();
  await panel.getByLabel('Model provider base URL override').fill(MOCK_BASE);
  await expect.poll(async () => (await storage(sw, 'settings')).dev.baseUrl).toBe(MOCK_BASE);
  await expect(section.locator('#key-access')).toBeHidden();
  await expect(input).toHaveValue('sk-typed-not-saved-0001');
  expect(consoleErrors).toEqual([]);
});
