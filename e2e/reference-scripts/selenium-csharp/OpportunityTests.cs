// Sample reference script (owner decision 14): Selenium 4, C#, NUnit, WebDriverWait (AUTO-01).
// Flow: create an opportunity on the "New Opportunity" dialog and check the success toast.
// Login (AUTO-05): SF_FRONTDOOR_URL from the environment (sf org open --url-only --target-org <alias>).
// Credentials never appear in code. Selenium Manager finds the driver: no driver paths.
using System;
using System.Linq;
using NUnit.Framework;
using OpenQA.Selenium;
using OpenQA.Selenium.Chrome;
using OpenQA.Selenium.Support.UI;

[TestFixture]
public class OpportunityTests
{
    // Locators follow docs/locator-strategy.md (Selenium order): stable attributes by CSS, exact text with
    // normalize-space(.)= in the light DOM, never contains(). Stored as By, found again for each action.
    // NOT YET CONFIRMED on a real org (SPEC section 16, A1, A3 and A7). Confirm each one and add a dated CONFIRMED note.
    private static readonly By Dialog = By.CssSelector("[role='dialog']:not(#auraError)");
    private static readonly By Name = By.CssSelector("[data-target-selection-name='sfdc:RecordField.Opportunity.Name'] input");
    private static readonly By CloseDate = By.CssSelector("[data-target-selection-name='sfdc:RecordField.Opportunity.CloseDate'] input");
    private static readonly By Stage = By.CssSelector("[data-target-selection-name='sfdc:RecordField.Opportunity.StageName'] [role='combobox']");
    private static readonly By StageQualification = By.XPath("//*[@role='option'][normalize-space(.)='Qualification']");
    // Exact text: "Save" only, never "Save & New".
    private static readonly By Save = By.XPath(".//button[normalize-space(.)='Save']");
    private static readonly By Spinners = By.CssSelector("lightning-spinner, .slds-spinner_container");
    private static readonly By ToastMessage = By.CssSelector(".slds-notify_toast .toastMessage");

    private IWebDriver driver;
    private WebDriverWait wait;

    [SetUp]
    public void LogIn()
    {
        var frontdoor = Environment.GetEnvironmentVariable("SF_FRONTDOOR_URL")
            ?? throw new InvalidOperationException("Set SF_FRONTDOOR_URL (sf org open --url-only --target-org <alias>).");
        driver = new ChromeDriver();
        wait = new WebDriverWait(driver, TimeSpan.FromSeconds(20));
        driver.Navigate().GoToUrl(frontdoor);
        wait.Until(d => d.Url.Contains("/lightning/"));
    }

    [TearDown]
    public void Quit()
    {
        driver.Quit();
        driver.Dispose();
    }

    // Crosses shadow roots one host at a time; each hop is CSS only.
    private static ISearchContext ShadowPath(ISearchContext start, params string[] hostCss)
    {
        var ctx = start;
        foreach (var css in hostCss) ctx = ctx.FindElement(By.CssSelector(css)).GetShadowRoot();
        return ctx;
    }

    // Exactly one visible match; two or more fail at once (the locator is wrong).
    private IWebElement VisibleUnique(ISearchContext ctx, By by)
    {
        return wait.Until(_ =>
        {
            var hits = ctx.FindElements(by).Where(e => e.Displayed).ToList();
            if (hits.Count > 1) throw new InvalidOperationException($"{by} matched {hits.Count} visible elements");
            return hits.Count == 1 ? hits[0] : null;
        });
    }

    [Test, Description("TC-001 Create an opportunity with the required fields")]
    public void TC001_CreateOpportunity()
    {
        var name = $"Tracewright sample {DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        driver.Navigate().GoToUrl(new Uri(new Uri(driver.Url), "/lightning/o/Opportunity/new"));

        VisibleUnique(VisibleUnique(driver, Dialog), Name).SendKeys(name);
        // Dates use the recorded locale format (en-US here).
        VisibleUnique(VisibleUnique(driver, Dialog), CloseDate).SendKeys("12/31/2026");
        // Combobox: click it, then pick the option by its exact text.
        VisibleUnique(VisibleUnique(driver, Dialog), Stage).Click();
        VisibleUnique(driver, StageQualification).Click();
        VisibleUnique(VisibleUnique(driver, Dialog), Save).Click();

        // Wait for the outcome, never a fixed delay.
        wait.Until(d => !d.FindElements(Spinners).Any(e => e.Displayed));
        Assert.That(VisibleUnique(driver, ToastMessage).Text.Trim(), Is.EqualTo($"Opportunity \"{name}\" was created."));
    }
}
