// Sample reference script (owner decision 14): Playwright for .NET, Microsoft.Playwright.NUnit PageTest (AUTO-01).
// Flow: create an opportunity on the "New Opportunity" dialog and check the success toast.
// Login (AUTO-05): SF_FRONTDOOR_URL from the environment (sf org open --url-only --target-org <alias>).
// Credentials never appear in code.
using System;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.Playwright;
using Microsoft.Playwright.NUnit;
using NUnit.Framework;

[Parallelizable(ParallelScope.Self)]
[TestFixture]
public class OpportunityTests : PageTest
{
    // Locators follow docs/locator-strategy.md: role + exact name, visible copies only, scoped to the dialog.
    // NOT YET CONFIRMED on a real org (SPEC section 16, A3 and A7). Confirm each one and add a dated CONFIRMED note.
    private const string DialogCss = "[role=\"dialog\"]:not(#auraError)";
    private const string SpinnersCss = "lightning-spinner, .slds-spinner_container";
    private const string ToastMessageCss = ".slds-notify_toast .toastMessage";

    private ILocator Visible(string css) => Page.Locator(css).Filter(new() { Visible = true });

    [SetUp]
    public async Task LogIn()
    {
        var frontdoor = Environment.GetEnvironmentVariable("SF_FRONTDOOR_URL")
            ?? throw new InvalidOperationException("Set SF_FRONTDOOR_URL (sf org open --url-only --target-org <alias>).");
        await Page.GotoAsync(frontdoor);
        await Page.WaitForURLAsync(new Regex("/lightning/"));
    }

    [Test, Description("TC-001 Create an opportunity with the required fields")]
    public async Task TC001_CreateOpportunity()
    {
        var name = $"Tracewright sample {DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        await Page.GotoAsync(new Uri(new Uri(Page.Url), "/lightning/o/Opportunity/new").ToString());
        var form = Visible(DialogCss);
        await Expect(form).ToBeVisibleAsync();

        await form.GetByRole(AriaRole.Textbox, new() { Name = "Opportunity Name", Exact = true }).FillAsync(name);
        // Dates use the recorded locale format (en-US here).
        await form.GetByRole(AriaRole.Textbox, new() { Name = "Close Date", Exact = true }).FillAsync("12/31/2026");
        // Combobox: click it by its label, then pick the option by its exact name.
        await form.GetByRole(AriaRole.Combobox, new() { Name = "Stage", Exact = true }).ClickAsync();
        await Page.GetByRole(AriaRole.Option, new() { Name = "Qualification", Exact = true }).ClickAsync();

        // "Save" only: exact matching keeps "Save & New" out.
        await form.GetByRole(AriaRole.Button, new() { Name = "Save", Exact = true }).ClickAsync();

        // Wait for the outcome, never a fixed delay.
        await Expect(Visible(SpinnersCss)).ToHaveCountAsync(0);
        await Expect(Visible(ToastMessageCss)).ToHaveTextAsync($"Opportunity \"{name}\" was created.");
    }
}
