// Sample reference script (owner decision 14): Playwright for Java with JUnit 5 and PlaywrightAssertions (AUTO-01).
// Flow: create an opportunity on the "New Opportunity" dialog and check the success toast.
// Login (AUTO-05): SF_FRONTDOOR_URL from the environment (sf org open --url-only --target-org <alias>).
// Credentials never appear in code.
import static com.microsoft.playwright.assertions.PlaywrightAssertions.assertThat;

import com.microsoft.playwright.Browser;
import com.microsoft.playwright.BrowserContext;
import com.microsoft.playwright.Locator;
import com.microsoft.playwright.Page;
import com.microsoft.playwright.Playwright;
import com.microsoft.playwright.options.AriaRole;
import java.net.URI;
import java.util.regex.Pattern;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

public class OpportunityTest {
    // Locators follow docs/locator-strategy.md: role + exact name, visible copies only, scoped to the dialog.
    // NOT YET CONFIRMED on a real org (SPEC section 16, A3 and A7). Confirm each one and add a dated CONFIRMED note.
    private static final String DIALOG = "[role=\"dialog\"]:not(#auraError)";
    private static final String SPINNERS = "lightning-spinner, .slds-spinner_container";
    private static final String TOAST_MESSAGE = ".slds-notify_toast .toastMessage";

    private static Playwright playwright;
    private static Browser browser;
    private BrowserContext context;
    private Page page;

    @BeforeAll
    static void launch() {
        playwright = Playwright.create();
        browser = playwright.chromium().launch();
    }

    @AfterAll
    static void shutDown() {
        playwright.close();
    }

    @BeforeEach
    void logIn() {
        String frontdoor = System.getenv("SF_FRONTDOOR_URL");
        Assertions.assertNotNull(frontdoor, "Set SF_FRONTDOOR_URL (sf org open --url-only --target-org <alias>).");
        context = browser.newContext();
        page = context.newPage();
        page.navigate(frontdoor);
        page.waitForURL(Pattern.compile("/lightning/"));
    }

    @AfterEach
    void closeContext() {
        context.close();
    }

    private Locator visible(String css) {
        return page.locator(css).filter(new Locator.FilterOptions().setVisible(true));
    }

    @Test
    @DisplayName("TC-001 Create an opportunity with the required fields")
    void tc001CreateOpportunity() {
        String name = "Tracewright sample " + System.currentTimeMillis();
        page.navigate(URI.create(page.url()).resolve("/lightning/o/Opportunity/new").toString());
        Locator form = visible(DIALOG);
        assertThat(form).isVisible();

        form.getByRole(AriaRole.TEXTBOX, new Locator.GetByRoleOptions().setName("Opportunity Name").setExact(true)).fill(name);
        // Dates use the recorded locale format (en-US here).
        form.getByRole(AriaRole.TEXTBOX, new Locator.GetByRoleOptions().setName("Close Date").setExact(true)).fill("12/31/2026");
        // Combobox: click it by its label, then pick the option by its exact name.
        form.getByRole(AriaRole.COMBOBOX, new Locator.GetByRoleOptions().setName("Stage").setExact(true)).click();
        page.getByRole(AriaRole.OPTION, new Page.GetByRoleOptions().setName("Qualification").setExact(true)).click();

        // "Save" only: exact matching keeps "Save & New" out.
        form.getByRole(AriaRole.BUTTON, new Locator.GetByRoleOptions().setName("Save").setExact(true)).click();

        // Wait for the outcome, never a fixed delay.
        assertThat(visible(SPINNERS)).hasCount(0);
        assertThat(visible(TOAST_MESSAGE)).hasText("Opportunity \"" + name + "\" was created.");
    }
}
