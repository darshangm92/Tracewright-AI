// LLM-10 optional local model (Phase 6), owner decisions 49 and 50, end to end against a mock Ollama that applies
// Ollama's origin rule: listing models works without an Origin header, while a chat request from the extension gets
// 403 until its exact origin is allowed (OLLAMA_ORIGINS). No Groq key is saved in this test.
import { test, expect, openFixture, openPanel, storage, waitForStorage, LOCAL_BASE, mockReset, ollamaOrigins, startRecording, stopRecording, clickGenerate } from './fixtures.mjs';

test('LLM-10 decisions 49 50 local model: loopback only, exact origin, masked requests without a key, $0 apart from Groq usage', async ({ context, sw, extensionId, consoleErrors, servers }) => {
  test.setTimeout(90_000);
  await mockReset();
  await ollamaOrigins([]);
  const origin = `chrome-extension://${extensionId}`;
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  const settingsTab = panel.getByRole('tabpanel', { name: 'Settings' });
  const local = settingsTab.locator('#local-model');

  // Off by default; turning it on shows the URL and this extension's exact origin setting (decision 50).
  await panel.getByRole('tab', { name: 'Settings' }).click();
  expect((await storage(sw, 'settings') || {}).local).toBeUndefined();
  await local.getByText('Local model (Ollama)').click();
  await local.getByLabel('Use local models on this computer (Ollama)').check();
  await expect.poll(async () => (await storage(sw, 'settings')).local).toEqual({ enabled: true, url: 'http://localhost:11434/v1' });
  await expect(local.locator('#ollama-origins')).toHaveText(`OLLAMA_ORIGINS=${origin}`);

  // Decision 50: a host that is not this computer is refused and not saved.
  await local.getByLabel('Local model URL').fill('http://192.168.1.20:11434/v1');
  await local.getByRole('button', { name: 'Save URL' }).click();
  await expect(local.getByText(/192\.168\.1\.20 is not this computer\..*The URL was not saved\./)).toBeVisible();
  expect((await storage(sw, 'settings')).local.url).toBe('http://localhost:11434/v1');
  await local.getByLabel('Local model URL').fill(`${LOCAL_BASE}/`);
  await local.getByRole('button', { name: 'Save URL' }).click();
  await expect.poll(async () => (await storage(sw, 'settings')).local.url).toBe(LOCAL_BASE);

  // Listing works with Ollama's defaults (a GET carries no Origin); embedding models are left out.
  await local.getByRole('button', { name: 'Refresh local models' }).click();
  await expect(local.getByText(/^Found 1 local model\./)).toBeVisible();
  expect(await storage(sw, 'localModelCache')).toMatchObject({ url: LOCAL_BASE, models: ['llama3.2:3b'] });
  // A chat request carries the extension origin: 403 until it is allowed, and the message says exactly what to set.
  await local.getByRole('button', { name: 'Test local model' }).click();
  await expect(local.locator('.msg-error')).toContainText(`Ollama refused the request from this extension (HTTP 403). Allow this extension's origin only: set OLLAMA_ORIGINS=${origin} for Ollama`);
  const seen = servers.ollama.headersSeen;
  expect(seen.find((x) => x.method === 'GET' && x.path === '/v1/models').origin).toBeNull();
  expect(seen.find((x) => x.method === 'POST').origin).toBe(origin);
  await ollamaOrigins([origin]);
  await local.getByRole('button', { name: 'Test local model' }).click();
  await expect(local.getByText(/^Ollama answered in \d+\.\d s\./)).toBeVisible();

  // Record a flow with an email, then generate with the local model and a strict budget: no key, no confirmation.
  await sw.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...settings, budget: { perRunUsd: 0.01, monthlyUsd: 0.01, action: 'block' } } });
  });
  await panel.getByRole('tab', { name: /Record/ }).click();
  await startRecording(panel, sw);
  await page.bringToFront();
  await page.getByLabel('Opportunity Name').fill('Local Opp');
  await page.getByLabel('Opportunity Name').press('Tab');
  await page.getByLabel('Contact Email').fill('jane.doe@example.com');
  await page.getByLabel('Contact Email').press('Tab');
  await page.getByTestId('save-opportunity').click();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'click'));
  await panel.bringToFront();
  await stopRecording(panel, sw);

  const gen = panel.getByRole('tabpanel', { name: 'Generate' });
  await panel.getByRole('tab', { name: 'Generate' }).click();
  await gen.getByLabel('Model', { exact: true }).selectOption('local:llama3.2:3b');
  await expect.poll(async () => (await storage(sw, 'settings')).model).toBe('local:llama3.2:3b');
  await gen.getByLabel(/Max cases/).fill('5');
  await gen.getByLabel(/Max cases/).blur();
  await expect(gen.getByText(/\$0\.00 \(local model\)/)).toBeVisible();
  await expect(gen.getByRole('button', { name: 'Generate test cases' })).toBeEnabled(); // no Groq key needed
  const groqBefore = servers.groq.requests.length;
  await clickGenerate(panel, sw);
  const results = await waitForStorage(sw, 'results', (r) => r && r.testCases && r.testCases.length === 5, 20_000);

  // Decision 49: the same masked request as for Groq, to this computer only, without a key; known $0 cost.
  const req = servers.ollama.requests.at(-1);
  expect(req.model).toBe('llama3.2:3b');
  expect(req.max_tokens).toBeGreaterThan(0);
  expect(req.messages[1].content).toContain('<EMAIL_1>');
  expect(req.messages[1].content).not.toContain('jane.doe@example.com');
  expect(servers.ollama.headersSeen.filter((x) => x.method === 'POST').every((x) => x.authorization === null)).toBe(true);
  expect(servers.groq.requests.length).toBe(groqBefore);
  expect(results.model).toBe('local:llama3.2:3b');
  expect(results.costUsd).toBe(0);

  // Local usage is counted apart from Groq usage.
  const usage = await storage(sw, 'usageTotals');
  const month = Object.values(usage.months)[0];
  expect(month.calls).toBe(0);
  expect(month.local.calls).toBeGreaterThanOrEqual(1);
  await panel.getByRole('tab', { name: 'Settings' }).click();
  await expect(settingsTab.locator('#usage-local')).toContainText('$0.00 (on this computer)');
  expect(consoleErrors).toEqual([]);
});
