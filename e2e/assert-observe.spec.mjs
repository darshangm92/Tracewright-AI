// TEST-03 REC-05 assert mode and REC-06 auto observations on the Lightning-like fixture.
import { test, expect, openFixture, openPanel, storage, waitForStorage, startRecording, stopRecording } from './fixtures.mjs';

/** Alt+click like a user (raw mouse input with Alt held; the menu sits in a closed shadow root Playwright cannot see). */
async function altClickAt(page, x, y) {
  await page.keyboard.down('Alt');
  await page.mouse.click(x, y);
  await page.keyboard.up('Alt');
}

async function altClick(page, locator) {
  const b = await locator.boundingBox();
  await altClickAt(page, b.x + b.width / 2, b.y + b.height / 2);
}

/** Focus inside a closed shadow root shows as its host in the page: the menu is open when its host has focus. */
async function menuOpen(page, open = true) {
  const focused = () => page.evaluate(() => document.activeElement && document.activeElement.tagName);
  if (open) await expect.poll(focused).toBe('TRACEWRIGHT-ASSERT');
  else await expect.poll(focused).not.toBe('TRACEWRIGHT-ASSERT');
}

/** Choose an assert type by its index in the menu's select, with the keyboard. */
async function pickType(page, index) {
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowUp');
  for (let i = 0; i < index; i++) await page.keyboard.press('ArrowDown');
}

const asserts = (r) => r.events.filter((e) => e.type === 'assert');

test('REC-05 assert mode: Alt+click opens a keyboard-operable menu and records all 10 assert types without reaching the page', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/new');
  page.on('pageerror', (e) => consoleErrors.push(`page: ${e.message}`));
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await expect(panel.getByLabel('Assert mode')).toHaveCount(0); // only while recording
  await startRecording(panel, sw);

  // The toggle in the Record tab, with the current shortcut (Alt+Shift+A unless the user rebound it).
  // Chrome assigns the suggested key on a normal install; Playwright's command-line load may leave it unset, so the
  // hint must match whatever Chrome reports (the manifest unit test checks the suggested key).
  const commands = await sw.evaluate(() => chrome.commands.getAll());
  const shortcut = commands.find((c) => c.name === 'toggle-assert').shortcut;
  await panel.getByLabel('Assert mode').check();
  await waitForStorage(sw, 'recording', (r) => r.assertMode === true);
  await expect(panel.getByText(shortcut ? `Shortcut: ${shortcut}.` : 'No shortcut is set.', { exact: false })).toBeVisible();

  await page.bringToFront();
  await page.getByLabel('Opportunity Name').fill('Acme');
  await page.getByLabel('Opportunity Name').press('Tab');
  await page.getByLabel('Partner Portal Password').fill('S3cret!pass');
  await page.getByLabel('Partner Portal Password').press('Tab');
  await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.type === 'change').length === 2);
  const clicksBefore = await page.evaluate(() => window.__pageClicks);
  const save = page.getByTestId('save-opportunity');

  // Escape closes the menu without recording anything.
  await altClick(page, save);
  await menuOpen(page);
  await page.keyboard.press('Escape');
  await menuOpen(page, false);

  let n = 0;
  async function add(locator, keys) {
    await altClick(page, locator);
    await menuOpen(page);
    if (keys) await keys();
    await page.keyboard.press('Enter');
    n++;
    return waitForStorage(sw, 'recording', (r) => asserts(r).length === n);
  }
  await add(save); // opens on "Text equals", prefilled with the current text
  await add(save, () => pickType(page, 0));
  await add(save, () => pickType(page, 1));
  await add(save, async () => { await pickType(page, 3); await page.keyboard.press('Tab'); await page.keyboard.press('Control+A'); await page.keyboard.type('Sav'); });
  await add(page.getByLabel('Opportunity Name')); // a field opens on "Value equals"
  await add(save, () => pickType(page, 5));
  await add(save, () => pickType(page, 6));
  await add(page.getByLabel('Private')); // a checkbox opens on "Checked state"
  await add(save, () => pickType(page, 8));
  await add(save, () => pickType(page, 9));
  await add(page.getByLabel('Partner Portal Password')); // a sensitive field: the value is never recorded
  // An element inside a closed shadow root.
  const note = await page.locator('c-secret-note').evaluate((host) => {
    const r = host._root.querySelector('textarea').getBoundingClientRect();
    return { x: r.x + 10, y: r.y + 10 };
  });
  await altClickAt(page, note.x, note.y);
  await menuOpen(page);
  await page.keyboard.press('Enter');
  n++;
  await waitForStorage(sw, 'recording', (r) => asserts(r).length === n);

  // Alt+click never reached the page: no page click handler ran, nothing was saved, no click step was recorded.
  expect(await page.evaluate(() => window.__pageClicks)).toBe(clicksBefore);
  await expect(page.locator('lightning-spinner')).toHaveCount(0);
  await expect(page).toHaveURL(/\/lightning\/o\/Opportunity\/new/);
  await expect(page.getByLabel('Private')).not.toBeChecked(); // the cancelled Alt+click did not toggle it

  // The shortcut path and the toggle share one worker call; turning it off is broadcast to the page.
  await panel.bringToFront();
  await panel.getByLabel('Assert mode').uncheck();
  await waitForStorage(sw, 'recording', (r) => r.assertMode === false);
  const rec = await stopRecording(panel, sw);

  expect(rec.events.filter((e) => e.type === 'click')).toEqual([]);
  const a = asserts(rec).map((e) => [e.assertType, e.expected]);
  expect(a).toEqual([
    ['textEquals', 'Save'],
    ['visible', ''],
    ['hidden', ''],
    ['textContains', 'Sav'],
    ['valueEquals', 'Acme'],
    ['enabled', ''],
    ['disabled', ''],
    ['checked', 'false'],
    ['count', '1'],
    ['urlContains', '/lightning/o/Opportunity/new'],
    ['valueEquals', '<MASKED>'],
    ['valueEquals', ''],
  ]);
  expect(new Set(a.map((x) => x[0])).size).toBe(10);
  const ev = asserts(rec);
  expect(ev[0].target.candidates[0]).toMatchObject({ strategy: 'role', role: 'button', name: 'Save', exact: true });
  expect(ev[9].target).toBeNull();
  expect(ev[10].masked).toBe(true);
  expect(JSON.stringify(rec)).not.toContain('S3cret!pass');
  expect(ev[11].target.shadowPath).toEqual([expect.objectContaining({ tag: 'c-secret-note', closed: true })]);
  expect(ev.every((e) => e.auto === false)).toBe(true);

  // Step list: checks are tagged.
  await expect(panel.getByText('Check text of button "Save" equals "Save"')).toBeVisible();
  await expect(panel.getByText('Check the URL contains "/lightning/o/Opportunity/new"')).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('REC-06 auto observations: dialog, spinner duration, field and page errors, toast variants', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/lightning/o/Opportunity/list');
  page.on('pageerror', (e) => consoleErrors.push(`page: ${e.message}`));
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await startRecording(panel, sw);
  await page.bringToFront();

  await page.getByRole('button', { name: 'New' }).click();
  await page.getByTestId('save-opportunity').click(); // empty name: field error and page error after the spinner
  await expect(page.getByText('Complete this field.')).toBeVisible();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.kind === 'fieldError'));
  await page.getByLabel('Opportunity Name').fill('Observed Opp');
  await page.getByTestId('save-opportunity').click();
  await expect(page).toHaveURL(/\/lightning\/r\/Opportunity\/006Hn00000XyZ12IAB\/view/);
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Clone' }).click();
  // The legacy toast fills its text 150 ms after insertion; it is recorded once readable.
  await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.kind === 'toast').length === 3);
  await page.getByRole('button', { name: 'Mark Stage as Complete' }).click();
  await waitForStorage(sw, 'recording', (r) => r.events.filter((e) => e.kind === 'toast').length === 4);

  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  const obs = rec.events.filter((e) => e.type === 'observe');
  expect(obs.every((e) => e.auto === true && e.target === null)).toBe(true);

  // The confirmed selector (2026-12-12) is listed first, so it is the one reported for the fixture's section[role=dialog].
  expect(obs.filter((e) => e.kind === 'modal')).toEqual([expect.objectContaining({ title: 'New Opportunity', selector: '[role="dialog"]:not(#auraError)' })]);
  const spinners = obs.filter((e) => e.kind === 'spinner');
  expect(spinners).toHaveLength(2);
  for (const s of spinners) {
    expect(s.selector).toBe('lightning-spinner');
    expect(s.durationMs).toBeGreaterThanOrEqual(400);
    expect(s.durationMs).toBeLessThan(3000);
  }
  expect(obs.find((e) => e.kind === 'fieldError')).toMatchObject({ field: 'Opportunity Name', text: 'Complete this field.' });
  expect(obs.find((e) => e.kind === 'errorSummary')).toMatchObject({ text: 'We hit a snag. Review the errors on this page.', selector: '.pageLevelErrors' });
  expect(obs.filter((e) => e.kind === 'toast').map((e) => [e.variant, e.text])).toEqual([
    ['success', 'Opportunity "Observed Opp" was created.'],
    ['error', "You don't have permission to delete this record."],
    ['warning', 'Clone is not available in this demo.'], // nested .forceToastMessage, text filled late: one toast
    ['info', 'The stage is already complete.'],
  ]);

  // Order: the spinner ends before the errors it revealed; observations do not break change merging.
  const idx = (pred) => rec.events.findIndex(pred);
  expect(idx((e) => e.kind === 'spinner')).toBeLessThan(idx((e) => e.kind === 'fieldError'));
  expect(idx((e) => e.kind === 'modal')).toBeLessThan(idx((e) => e.kind === 'spinner'));
  expect(rec.events.filter((e) => e.type === 'change' && e.target.label === 'Opportunity Name')).toHaveLength(1);

  // Step list: observation rows are marked "auto".
  const steps = panel.getByRole('list', { name: 'Recorded steps' });
  await expect(steps.getByText('Dialog opened "New Opportunity"')).toBeVisible();
  await expect(steps.getByText('Field error on "Opportunity Name" "Complete this field."')).toBeVisible();
  await expect(steps.locator('.step-auto').first().getByText('auto', { exact: true })).toBeVisible();
  expect(consoleErrors).toEqual([]);
});
