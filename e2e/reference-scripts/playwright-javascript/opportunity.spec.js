// Sample reference script (owner decision 14): Playwright, JavaScript, @playwright/test with require (AUTO-01).
// Flow: create an opportunity on the "New Opportunity" dialog and check the success toast.
// Login (AUTO-05): SF_FRONTDOOR_URL from the environment (sf org open --url-only --target-org <alias>).
// Credentials never appear in code.
const { test, expect } = require('@playwright/test');

// Locators follow docs/locator-strategy.md: role + exact name, visible copies only, scoped to the dialog.
// NOT YET CONFIRMED on a real org (SPEC section 16, A3 and A7). Confirm each one and add a dated CONFIRMED note.
const dialog = (page) => page.locator('[role="dialog"]:not(#auraError)').filter({ visible: true });
const spinners = (page) => page.locator('lightning-spinner, .slds-spinner_container').filter({ visible: true });
const toastMessage = (page) => page.locator('.slds-notify_toast .toastMessage').filter({ visible: true });

test.describe('Opportunity', () => {
  test.beforeEach(async ({ page }) => {
    const frontdoor = process.env.SF_FRONTDOOR_URL;
    if (!frontdoor) throw new Error('Set SF_FRONTDOOR_URL (sf org open --url-only --target-org <alias>).');
    await page.goto(frontdoor);
    await page.waitForURL(/\/lightning\//);
  });

  test('TC-001 Create an opportunity with the required fields', async ({ page }) => {
    const name = `Tracewright sample ${Date.now()}`;
    await page.goto(new URL('/lightning/o/Opportunity/new', page.url()).toString());
    const form = dialog(page);
    await expect(form).toBeVisible();

    await form.getByRole('textbox', { name: 'Opportunity Name', exact: true }).fill(name);
    // Dates use the recorded locale format (en-US here).
    await form.getByRole('textbox', { name: 'Close Date', exact: true }).fill('12/31/2026');
    // Combobox: click it by its label, then pick the option by its exact name.
    await form.getByRole('combobox', { name: 'Stage', exact: true }).click();
    await page.getByRole('option', { name: 'Qualification', exact: true }).click();

    // "Save" only: exact matching keeps "Save & New" out.
    await form.getByRole('button', { name: 'Save', exact: true }).click();

    // Wait for the outcome, never a fixed delay.
    await expect(spinners(page)).toHaveCount(0);
    await expect(toastMessage(page)).toHaveText(`Opportunity "${name}" was created.`);
  });
});
