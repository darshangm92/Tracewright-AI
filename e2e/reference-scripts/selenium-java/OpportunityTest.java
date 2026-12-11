// Sample reference script (owner decision 14): Selenium 4, Java, JUnit 5, WebDriverWait (AUTO-01).
// Flow: create an opportunity on the "New Opportunity" dialog and check the success toast.
// Login (AUTO-05): SF_FRONTDOOR_URL from the environment (sf org open --url-only --target-org <alias>).
// Credentials never appear in code. Selenium Manager finds the driver: no driver paths.
import java.net.URI;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.openqa.selenium.By;
import org.openqa.selenium.SearchContext;
import org.openqa.selenium.WebDriver;
import org.openqa.selenium.WebElement;
import org.openqa.selenium.chrome.ChromeDriver;
import org.openqa.selenium.support.ui.ExpectedConditions;
import org.openqa.selenium.support.ui.WebDriverWait;

public class OpportunityTest {
    // Locators follow docs/locator-strategy.md (Selenium order): stable attributes by CSS, exact text with
    // normalize-space(.)= in the light DOM, never contains(). Stored as By, found again for each action.
    // NOT YET CONFIRMED on a real org (SPEC section 16, A1, A3 and A7). Confirm each one and add a dated CONFIRMED note.
    private static final By DIALOG = By.cssSelector("[role='dialog']:not(#auraError)");
    private static final By NAME = By.cssSelector("[data-target-selection-name='sfdc:RecordField.Opportunity.Name'] input");
    private static final By CLOSE_DATE = By.cssSelector("[data-target-selection-name='sfdc:RecordField.Opportunity.CloseDate'] input");
    private static final By STAGE = By.cssSelector("[data-target-selection-name='sfdc:RecordField.Opportunity.StageName'] [role='combobox']");
    private static final By STAGE_QUALIFICATION = By.xpath("//*[@role='option'][normalize-space(.)='Qualification']");
    // Exact text: "Save" only, never "Save & New".
    private static final By SAVE = By.xpath(".//button[normalize-space(.)='Save']");
    private static final By SPINNERS = By.cssSelector("lightning-spinner, .slds-spinner_container");
    private static final By TOAST_MESSAGE = By.cssSelector(".slds-notify_toast .toastMessage");

    private WebDriver driver;
    private WebDriverWait wait;

    @BeforeEach
    void logIn() {
        String frontdoor = System.getenv("SF_FRONTDOOR_URL");
        Assertions.assertNotNull(frontdoor, "Set SF_FRONTDOOR_URL (sf org open --url-only --target-org <alias>).");
        driver = new ChromeDriver();
        wait = new WebDriverWait(driver, Duration.ofSeconds(20));
        driver.get(frontdoor);
        wait.until(ExpectedConditions.urlContains("/lightning/"));
    }

    @AfterEach
    void quit() {
        driver.quit();
    }

    // Crosses shadow roots one host at a time; each hop is CSS only.
    SearchContext shadowPath(SearchContext start, String... hostCss) {
        SearchContext ctx = start;
        for (String css : hostCss) ctx = ctx.findElement(By.cssSelector(css)).getShadowRoot();
        return ctx;
    }

    // Exactly one visible match; two or more fail at once (the locator is wrong). Java 16+ for toList().
    WebElement visibleUnique(SearchContext ctx, By by) {
        return wait.until(d -> {
            List<WebElement> hits = ctx.findElements(by).stream().filter(WebElement::isDisplayed).toList();
            if (hits.size() > 1) throw new IllegalStateException(by + " matched " + hits.size() + " visible elements");
            return hits.isEmpty() ? null : hits.get(0);
        });
    }

    @Test
    @DisplayName("TC-001 Create an opportunity with the required fields")
    void tc001CreateOpportunity() {
        String name = "Tracewright sample " + System.currentTimeMillis();
        driver.get(URI.create(driver.getCurrentUrl()).resolve("/lightning/o/Opportunity/new").toString());

        visibleUnique(visibleUnique(driver, DIALOG), NAME).sendKeys(name);
        // Dates use the recorded locale format (en-US here).
        visibleUnique(visibleUnique(driver, DIALOG), CLOSE_DATE).sendKeys("12/31/2026");
        // Combobox: click it, then pick the option by its exact text.
        visibleUnique(visibleUnique(driver, DIALOG), STAGE).click();
        visibleUnique(driver, STAGE_QUALIFICATION).click();
        visibleUnique(visibleUnique(driver, DIALOG), SAVE).click();

        // Wait for the outcome, never a fixed delay.
        wait.until(d -> d.findElements(SPINNERS).stream().noneMatch(WebElement::isDisplayed));
        Assertions.assertEquals("Opportunity \"" + name + "\" was created.", visibleUnique(driver, TOAST_MESSAGE).getText().trim());
    }
}
