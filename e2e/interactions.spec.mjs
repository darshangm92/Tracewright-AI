// Phase 3 recorder end to end: REC-13 interactions, REC-14 grid edits, SF-06 CPQ line editor, SF-07 Revenue Cloud.
import { test, expect, openFixture, openPanel, waitForStorage, startRecording, stopRecording } from './fixtures.mjs';

const pick = (e) => ({ type: e.type, name: e.target && (e.target.accessibleName || e.target.text) });

test('REC-13 hover, double-click, native and pointer drag, upload are recorded as single steps', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/lightning/n/Interactions');
  page.on('pageerror', (e) => consoleErrors.push(`page: ${e.message}`));
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await startRecording(panel, sw);
  await page.bringToFront();

  // Hover: rest on a button with aria-haspopup; the menu appears; then pick an item.
  await page.getByRole('button', { name: 'More actions' }).hover();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'hover'));
  await page.getByRole('menuitem', { name: 'Change Owner' }).click();
  // Double-click folds its two clicks.
  await page.getByRole('button', { name: 'Rename Acme Corp' }).dblclick();
  // Native drag and drop.
  await page.getByText('Low', { exact: true }).dragTo(page.getByText('High', { exact: true }));
  // Pointer drag: press, move more than 30 px, release over another list.
  const a = await page.getByText('Card A').boundingBox();
  const b = await page.getByRole('list', { name: 'Won' }).boundingBox();
  await page.mouse.move(a.x + 10, a.y + 10);
  await page.mouse.down();
  await page.mouse.move(b.x + 20, b.y + 20, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole('list', { name: 'Won' }).getByText('Card A')).toBeVisible();
  // A short pointer movement on text is not a drag.
  const t = await page.getByRole('heading', { name: 'Board' }).boundingBox();
  await page.mouse.move(t.x + 2, t.y + 5);
  await page.mouse.down();
  await page.mouse.move(t.x + 20, t.y + 5);
  await page.mouse.up();
  // Upload: names and sizes only.
  await page.getByLabel('Attachment').setInputFiles([{ name: 'quote.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(2048) }]);
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'upload'));
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  const user = rec.events.filter((e) => e.type !== 'observe' && e.type !== 'navigate');
  expect(user.map(pick)).toEqual([
    { type: 'hover', name: 'More actions' },
    { type: 'click', name: 'Change Owner' },
    { type: 'dblclick', name: 'Rename Acme Corp' },
    { type: 'drag', name: 'Low' },
    { type: 'drag', name: 'Card A' },
    { type: 'click', name: 'Board' }, // under 30 px: a click, not a drag
    { type: 'upload', name: 'Attachment' },
  ]);
  expect(user[0].popup).toBe('menu');
  expect(user[3]).toMatchObject({ method: 'native', dropTarget: expect.objectContaining({ text: 'High' }) });
  expect(user[4]).toMatchObject({ method: 'pointer', dropTarget: expect.objectContaining({ accessibleName: 'Won' }) });
  expect(user[6].files).toEqual([{ name: 'quote.pdf', size: 2048 }]);
  expect(JSON.stringify(user[6])).not.toContain('application/pdf');

  // The step list describes them.
  const steps = panel.getByRole('list', { name: 'Recorded steps' });
  await expect(steps.getByText('Hover over button "More actions" (menu opens)')).toBeVisible();
  await expect(steps.getByText('Drag listitem "Card A" to list "Won"')).toBeVisible();
  await expect(steps.getByText('Upload 1 file (quote.pdf 2 KB) in input "Attachment"')).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('REC-14 datatable inline edit, data checkbox and row selection keep the row key', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/lightning/n/Interactions');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await startRecording(panel, sw);
  await page.bringToFront();
  // The pencil opens an editor panel outside the cell; Enter commits.
  await page.getByTitle('Edit Quantity: Widget Premium').click();
  await page.locator('#ie-input').fill('7');
  await page.locator('#ie-input').press('Enter');
  // Escape cancels: no step.
  await page.getByTitle('Edit Quantity: Widget Standard').click();
  await page.locator('#ie-input').fill('99');
  await page.locator('#ie-input').press('Escape');
  await page.getByRole('row', { name: /WID-200/ }).getByLabel('Taxable').check();
  await page.getByLabel('Select item 1').check();
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'check'));
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  const user = rec.events.filter((e) => e.type !== 'observe' && e.type !== 'navigate');
  expect(user).toHaveLength(3);
  expect(user[0]).toMatchObject({ type: 'gridEdit', rowKey: 'WID-200', rowLabel: 'Widget Premium', column: 'Quantity', oldValue: '5', newValue: '7' });
  expect(user[1]).toMatchObject({ type: 'gridEdit', rowKey: 'WID-200', column: 'Taxable', oldValue: 'unchecked', newValue: 'checked' });
  expect(user[2]).toMatchObject({ type: 'check', checked: true, rowKey: 'WID-100', rowLabel: 'Widget Standard' });
  await expect(panel.getByText('Edit "Quantity" of line "WID-200" (Widget Premium) from "5" to "7"')).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('SF-06 CPQ line editor: named steps, screens, product selection and the line snapshot', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/apex/sbqq__sb?id=a0x000000000001AAA');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  const frame = page.frameLocator('iframe[title="Quote Line Editor"]');
  await expect(frame.getByRole('button', { name: 'Calculate' })).toBeVisible();
  await startRecording(panel, sw);
  await page.bringToFront();
  await frame.locator('[name=disc-2]').fill('15');
  await frame.locator('[name=disc-2]').press('Tab');
  await frame.getByRole('button', { name: 'Calculate' }).click();
  await frame.getByRole('button', { name: 'Add Products' }).click();
  await frame.getByPlaceholder('Search Products').fill('Widget');
  await frame.getByLabel('Select WID-300').check();
  await frame.getByRole('button', { name: 'Select' }).click();
  await expect(frame.getByRole('button', { name: 'Calculate' })).toBeVisible();
  const rec0 = await waitForStorage(sw, 'recording', (r) => r.lineSnapshot && r.lineSnapshot.lines.length === 3);
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  const user = rec.events.filter((e) => e.type !== 'observe' && e.type !== 'navigate');
  expect(user.map((e) => [e.type, e.cpqAction || '', e.cpqScreen || ''])).toEqual([
    ['gridEdit', '', ''],
    ['click', 'Calculate', ''],
    ['click', 'Add Products', ''],
    ['change', '', 'productSelection'],
    ['check', '', 'productSelection'],
    ['click', 'Select', 'productSelection'],
  ]);
  expect(user[0]).toMatchObject({ rowKey: 'WID-200', column: 'Additional Disc. (%)', columnField: 'SBQQ__AdditionalDiscount__c', oldValue: '0', newValue: '15' });
  expect(user[4]).toMatchObject({ rowKey: 'WID-300', rowLabel: 'Widget Lite', checked: true });
  expect(rec.detectedProduct).toBe('cpq');
  const s = rec0.lineSnapshot;
  expect(s.columns.filter((c) => c.price).map((c) => c.field)).toEqual(['SBQQ__AdditionalDiscount__c', 'SBQQ__NetTotal__c']);
  expect(s.lines[1]).toMatchObject({ rowKey: 'WID-200', rowLabel: 'Widget Premium', quantity: '5', prices: { 'Additional Disc. (%)': '15', 'Net Total': '1062.50' } });
  await expect(panel.getByText('CPQ: Calculate (button "Calculate")')).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('SF-06 REC-14 real line editor markup (2026-12-12): nested shadow roots, sb-custom-action toolbar, line actions, /apex/sb', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/apex/sb?id=a0x000000000001AAA');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  const frame = page.frameLocator('iframe[title="Quote Line Editor"]');
  await expect(frame.getByRole('button', { name: 'Calculate' })).toBeVisible();
  // The real-org symptom: a plain document query finds no toolbar button.
  expect(await page.frames()[1].evaluate(() => document.querySelectorAll('paper-button').length)).toBe(0);
  await startRecording(panel, sw);
  await page.bringToFront();
  const row = (i) => frame.locator(`sf-le-table-row[data-index="${i}"]`);
  await row(1).getByRole('spinbutton', { name: 'Quantity' }).fill('7');
  await row(1).getByRole('spinbutton', { name: 'Quantity' }).press('Tab');
  await frame.getByRole('button', { name: 'Calculate' }).click();
  await frame.getByRole('button', { name: 'Ungroup' }).click();
  await row(0).locator('sf-line-actions button[name="Clone Line"]').click();
  await row(2).locator('sf-line-actions button[name="Reconfigure Line"]').click();
  await frame.getByRole('button', { name: 'Add Products' }).click();
  await frame.getByPlaceholder('Search Products').fill('Hub');
  await frame.getByLabel('Select HUB-500').check();
  await frame.getByRole('button', { name: 'Select', exact: true }).click();
  await frame.getByRole('button', { name: 'Apply Rules' }).click();
  await frame.locator('paper-button#pcSave').click();
  await expect(frame.getByRole('button', { name: 'Calculate' })).toBeVisible();
  const rec0 = await waitForStorage(sw, 'recording', (r) => r.lineSnapshot && r.lineSnapshot.lines.length === 4);
  await panel.bringToFront();
  const rec = await stopRecording(panel, sw);
  const user = rec.events.filter((e) => e.type !== 'observe' && e.type !== 'navigate');
  // The line editor's hidden "Search Products" input does not make its events Product Selection.
  expect(user.map((e) => [e.type, e.cpqAction || '', e.cpqScreen || '', e.rowKey || ''])).toEqual([
    ['gridEdit', '', '', 'WID-200'],
    ['click', 'Calculate', '', ''],
    ['click', 'Ungroup', '', ''],
    ['click', 'Clone Lines', '', 'WID-100'],
    ['click', 'Reconfigure Line', '', 'HUB-500'],
    ['click', 'Add Products', '', ''],
    ['change', '', 'productSelection', ''],
    ['check', '', 'productSelection', ''],
    ['click', 'Select', 'productSelection', ''],
    ['click', 'Apply Rules', 'configureProducts', ''],
    ['click', 'Save', 'configureProducts', ''],
  ]);
  // REC-14 through sf-standard-table > sf-le-table-row > div.td[field]; the header text is rendered upper case.
  expect(user[0]).toMatchObject({ rowKeyFrom: 'column', rowLabel: 'Widget Premium', column: 'QUANTITY', columnField: 'SBQQ__Quantity__c', oldValue: '5', newValue: '7' });
  expect(user[1].framePath).toEqual([expect.objectContaining({ selector: 'iframe[name="sb-frame"]', src: '/apex/sb' })]);
  expect(rec.detectedProduct).toBe('cpq');
  expect(rec.snapshots[rec.snapshots.length - 1].context.pageType).toBe('cpq-line-editor');
  const s = rec0.lineSnapshot;
  expect(s.columns.map((c) => c.field)).toEqual(['SBQQ__ProductCode__c', 'SBQQ__ProductName__c', 'SBQQ__Quantity__c', 'SBQQ__NetTotal__c']);
  expect(s.lines.map((l) => [l.rowKey, l.quantity])).toEqual([['WID-100', '10'], ['WID-200', '7'], ['HUB-500', '1'], ['HUB-500', '1']]);
  expect(s.lines[1].prices).toEqual({ 'NET TOTAL': '1750.00' });
  await expect(panel.getByText(/of line "WID-200" \(Widget Premium\) from "5" to "7"/)).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('SF-07 Revenue Cloud: a line editor grid on a Quote page tags the product and its edits are grid edits', async ({ context, sw, extensionId, consoleErrors }) => {
  const { page, tabId } = await openFixture(context, sw, '/lightning/r/Quote/0Q0Hn00000AbCdEKAU/view');
  const panel = await openPanel(context, extensionId, tabId, consoleErrors);
  await startRecording(panel, sw);
  await page.bringToFront();
  const qty = page.getByRole('row', { name: /SUB-10/ }).getByLabel('Quantity');
  await qty.fill('30');
  await qty.press('Tab');
  await waitForStorage(sw, 'recording', (r) => r.events.some((e) => e.type === 'gridEdit'));
  await panel.bringToFront();
  const rec = await waitForStorage(sw, 'recording', (r) => r.snapshots.some((x) => x.context.product === 'revenue-cloud'));
  const snap = rec.snapshots.find((x) => x.context.product === 'revenue-cloud');
  expect(snap.context.objectApiName).toBe('Quote');
  expect(snap.lineEditor.lines.map((l) => [l.rowKey, l.rowLabel])).toEqual([['SUB-10', 'Analytics Seat'], ['SUB-20', 'Support Plan']]);
  expect(rec.events.find((e) => e.type === 'gridEdit')).toMatchObject({ rowKey: 'SUB-10', column: 'Quantity', oldValue: '25', newValue: '30' });
  await stopRecording(panel, sw);
  // The Context tab shows the detected product and lets the user override it.
  await panel.getByRole('tab', { name: 'Context' }).click();
  await expect(panel.getByLabel('Product')).toHaveValue('');
  await expect(panel.getByText('Detected: Revenue Cloud.')).toBeVisible();
  await panel.getByLabel('Product').selectOption('cpq');
  await waitForStorage(sw, 'recording', (r) => r.contextOverride && r.contextOverride.product === 'cpq');
  expect(consoleErrors).toEqual([]);
});
