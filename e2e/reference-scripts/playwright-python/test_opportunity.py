# Sample reference script (owner decision 14): Playwright, Python, pytest-playwright `page` fixture (AUTO-01).
# Flow: create an opportunity on the "New Opportunity" dialog and check the success toast.
# Login (AUTO-05): SF_FRONTDOOR_URL from the environment (sf org open --url-only --target-org <alias>).
# Credentials never appear in code.
import os
import re
import uuid
from urllib.parse import urljoin

import pytest
from playwright.sync_api import Page, expect

# Locators follow docs/locator-strategy.md: role + exact name, visible copies only, scoped to the dialog.
# NOT YET CONFIRMED on a real org (SPEC section 16, A3 and A7). Confirm each one and add a dated CONFIRMED note.
DIALOG = '[role="dialog"]:not(#auraError)'
SPINNERS = "lightning-spinner, .slds-spinner_container"
TOAST_MESSAGE = ".slds-notify_toast .toastMessage"


@pytest.fixture(autouse=True)
def log_in(page: Page):
    frontdoor = os.environ.get("SF_FRONTDOOR_URL")
    if not frontdoor:
        pytest.fail("Set SF_FRONTDOOR_URL (sf org open --url-only --target-org <alias>).")
    page.goto(frontdoor)
    page.wait_for_url(re.compile(r"/lightning/"))


def test_tc_001_create_opportunity(page: Page):
    """TC-001 Create an opportunity with the required fields."""
    name = f"Tracewright sample {uuid.uuid4().hex[:6]}"
    page.goto(urljoin(page.url, "/lightning/o/Opportunity/new"))
    form = page.locator(DIALOG).filter(visible=True)
    expect(form).to_be_visible()

    form.get_by_role("textbox", name="Opportunity Name", exact=True).fill(name)
    # Dates use the recorded locale format (en-US here).
    form.get_by_role("textbox", name="Close Date", exact=True).fill("12/31/2026")
    # Combobox: click it by its label, then pick the option by its exact name.
    form.get_by_role("combobox", name="Stage", exact=True).click()
    page.get_by_role("option", name="Qualification", exact=True).click()

    # "Save" only: exact matching keeps "Save & New" out.
    form.get_by_role("button", name="Save", exact=True).click()

    # Wait for the outcome, never a fixed delay.
    expect(page.locator(SPINNERS).filter(visible=True)).to_have_count(0)
    expect(page.locator(TOAST_MESSAGE).filter(visible=True)).to_have_text(f'Opportunity "{name}" was created.')
