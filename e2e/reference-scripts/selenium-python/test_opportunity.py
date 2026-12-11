# Sample reference script (owner decision 14): Selenium 4, Python, pytest, WebDriverWait (AUTO-01).
# Flow: create an opportunity on the "New Opportunity" dialog and check the success toast.
# Login (AUTO-05): SF_FRONTDOOR_URL from the environment (sf org open --url-only --target-org <alias>).
# Credentials never appear in code. Selenium Manager finds the driver: no driver paths.
import os
import uuid
from urllib.parse import urljoin

import pytest
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

# Locators follow docs/locator-strategy.md (Selenium order): stable attributes by CSS, exact text with
# normalize-space(.)= in the light DOM, never contains(). Stored as locators, found again for each action.
# NOT YET CONFIRMED on a real org (SPEC section 16, A1, A3 and A7). Confirm each one and add a dated CONFIRMED note.
DIALOG = (By.CSS_SELECTOR, "[role='dialog']:not(#auraError)")
NAME = (By.CSS_SELECTOR, "[data-target-selection-name='sfdc:RecordField.Opportunity.Name'] input")
CLOSE_DATE = (By.CSS_SELECTOR, "[data-target-selection-name='sfdc:RecordField.Opportunity.CloseDate'] input")
STAGE = (By.CSS_SELECTOR, "[data-target-selection-name='sfdc:RecordField.Opportunity.StageName'] [role='combobox']")
STAGE_QUALIFICATION = (By.XPATH, "//*[@role='option'][normalize-space(.)='Qualification']")
# Exact text: "Save" only, never "Save & New".
SAVE = (By.XPATH, ".//button[normalize-space(.)='Save']")
SPINNERS = (By.CSS_SELECTOR, "lightning-spinner, .slds-spinner_container")
TOAST_MESSAGE = (By.CSS_SELECTOR, ".slds-notify_toast .toastMessage")


def shadow_path(start, *host_css):
    """Crosses shadow roots one host at a time; each hop is CSS only."""
    ctx = start
    for css in host_css:
        ctx = ctx.find_element(By.CSS_SELECTOR, css).shadow_root
    return ctx


def visible_unique(ctx, by, timeout=20):
    """Exactly one visible match; two or more fail at once (the locator is wrong)."""
    def one(_):
        hits = [e for e in ctx.find_elements(*by) if e.is_displayed()]
        if len(hits) > 1:
            raise AssertionError(f"{by} matched {len(hits)} visible elements")
        return hits[0] if hits else False
    return WebDriverWait(ctx, timeout).until(one)


@pytest.fixture
def driver():
    frontdoor = os.environ.get("SF_FRONTDOOR_URL")
    if not frontdoor:
        pytest.fail("Set SF_FRONTDOOR_URL (sf org open --url-only --target-org <alias>).")
    drv = webdriver.Chrome()
    drv.get(frontdoor)
    WebDriverWait(drv, 20).until(EC.url_contains("/lightning/"))
    yield drv
    drv.quit()


def test_tc_001_create_opportunity(driver):
    """TC-001 Create an opportunity with the required fields."""
    name = f"Tracewright sample {uuid.uuid4().hex[:6]}"
    driver.get(urljoin(driver.current_url, "/lightning/o/Opportunity/new"))

    visible_unique(visible_unique(driver, DIALOG), NAME).send_keys(name)
    # Dates use the recorded locale format (en-US here).
    visible_unique(visible_unique(driver, DIALOG), CLOSE_DATE).send_keys("12/31/2026")
    # Combobox: click it, then pick the option by its exact text.
    visible_unique(visible_unique(driver, DIALOG), STAGE).click()
    visible_unique(driver, STAGE_QUALIFICATION).click()
    visible_unique(visible_unique(driver, DIALOG), SAVE).click()

    # Wait for the outcome, never a fixed delay.
    WebDriverWait(driver, 20).until(lambda d: not any(e.is_displayed() for e in d.find_elements(*SPINNERS)))
    assert visible_unique(driver, TOAST_MESSAGE).text.strip() == f'Opportunity "{name}" was created.'
