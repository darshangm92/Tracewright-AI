// Sample reference script (owner decision 14): Selenium 4, JavaScript, selenium-webdriver with Mocha (AUTO-01).
// Flow: create an opportunity on the "New Opportunity" dialog and check the success toast.
// Login (AUTO-05): SF_FRONTDOOR_URL from the environment (sf org open --url-only --target-org <alias>).
// Credentials never appear in code. Selenium Manager finds the driver: no driver paths.
const assert = require('node:assert/strict');
const { Builder, By, until } = require('selenium-webdriver');

// Locators follow docs/locator-strategy.md (Selenium order): stable attributes by CSS, exact text with
// normalize-space(.)= in the light DOM, never contains(). Stored as By, found again for each action.
// NOT YET CONFIRMED on a real org (SPEC section 16, A1, A3 and A7). Confirm each one and add a dated CONFIRMED note.
const DIALOG = By.css("[role='dialog']:not(#auraError)");
const NAME = By.css("[data-target-selection-name='sfdc:RecordField.Opportunity.Name'] input");
const CLOSE_DATE = By.css("[data-target-selection-name='sfdc:RecordField.Opportunity.CloseDate'] input");
const STAGE = By.css("[data-target-selection-name='sfdc:RecordField.Opportunity.StageName'] [role='combobox']");
const STAGE_QUALIFICATION = By.xpath("//*[@role='option'][normalize-space(.)='Qualification']");
// Exact text: "Save" only, never "Save & New".
const SAVE = By.xpath(".//button[normalize-space(.)='Save']");
const SPINNERS = By.css('lightning-spinner, .slds-spinner_container');
const TOAST_MESSAGE = By.css('.slds-notify_toast .toastMessage');

let driver;

// Crosses shadow roots one host at a time; each hop is CSS only.
async function shadowPath(start, ...hostCss) {
  let ctx = start;
  for (const css of hostCss) ctx = await ctx.findElement(By.css(css)).getShadowRoot();
  return ctx;
}

// Exactly one visible match; two or more fail at once (the locator is wrong).
async function visibleUnique(ctx, by, timeout = 20000) {
  return driver.wait(async () => {
    const hits = [];
    for (const e of await ctx.findElements(by)) if (await e.isDisplayed()) hits.push(e);
    if (hits.length > 1) throw new Error(by + ' matched ' + hits.length + ' visible elements');
    return hits[0] || null;
  }, timeout, by + ' has no visible match');
}

describe('Opportunity', function () {
  this.timeout(120000);

  before(async function () {
    const frontdoor = process.env.SF_FRONTDOOR_URL;
    if (!frontdoor) throw new Error('Set SF_FRONTDOOR_URL (sf org open --url-only --target-org <alias>).');
    driver = await new Builder().forBrowser('chrome').build();
    await driver.get(frontdoor);
    await driver.wait(until.urlContains('/lightning/'), 20000);
  });

  after(async function () {
    if (driver) await driver.quit();
  });

  it('TC-001 Create an opportunity with the required fields', async function () {
    const name = `Tracewright sample ${Date.now()}`;
    await driver.get(new URL('/lightning/o/Opportunity/new', await driver.getCurrentUrl()).toString());

    await (await visibleUnique(await visibleUnique(driver, DIALOG), NAME)).sendKeys(name);
    // Dates use the recorded locale format (en-US here).
    await (await visibleUnique(await visibleUnique(driver, DIALOG), CLOSE_DATE)).sendKeys('12/31/2026');
    // Combobox: click it, then pick the option by its exact text.
    await (await visibleUnique(await visibleUnique(driver, DIALOG), STAGE)).click();
    await (await visibleUnique(driver, STAGE_QUALIFICATION)).click();
    await (await visibleUnique(await visibleUnique(driver, DIALOG), SAVE)).click();

    // Wait for the outcome, never a fixed delay.
    await driver.wait(async () => {
      for (const e of await driver.findElements(SPINNERS)) if (await e.isDisplayed()) return false;
      return true;
    }, 20000, 'the spinner is still visible');
    assert.equal((await (await visibleUnique(driver, TOAST_MESSAGE)).getText()).trim(), `Opportunity "${name}" was created.`);
  });
});
