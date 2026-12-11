# Sample reference scripts

One sample per framework and language (owner decisions 6 and 14). Each follows that pair's default conventions
(AUTO-01, `FRAMEWORKS` in `shared/constants.js`) and the locator rules in
[docs/locator-strategy.md](../../docs/locator-strategy.md).

All nine run the same flow. They open the "New Opportunity" dialog, fill the name, close date and stage, click Save,
wait for the spinner to go, and check the success toast. Each one logs in with `SF_FRONTDOOR_URL`, which you get from
`sf org open --url-only --target-org <alias>`.

| Framework | Language | File |
|---|---|---|
| Playwright | TypeScript | [playwright-typescript/opportunity.spec.ts](playwright-typescript/opportunity.spec.ts) |
| Playwright | JavaScript | [playwright-javascript/opportunity.spec.js](playwright-javascript/opportunity.spec.js) |
| Playwright | Python | [playwright-python/test_opportunity.py](playwright-python/test_opportunity.py) |
| Playwright | Java | [playwright-java/OpportunityTest.java](playwright-java/OpportunityTest.java) |
| Playwright | C# | [playwright-csharp/OpportunityTests.cs](playwright-csharp/OpportunityTests.cs) |
| Selenium | Java | [selenium-java/OpportunityTest.java](selenium-java/OpportunityTest.java) |
| Selenium | Python | [selenium-python/test_opportunity.py](selenium-python/test_opportunity.py) |
| Selenium | JavaScript | [selenium-javascript/opportunity.test.js](selenium-javascript/opportunity.test.js) |
| Selenium | C# | [selenium-csharp/OpportunityTests.cs](selenium-csharp/OpportunityTests.cs) |

**Use one as a reference:** paste it, or click "Load file", on the Automation tab with the matching framework and
language. The reference sets the flow, structure and style of the generated script. Locators, waits and assertions
always follow the locator rules (owner decision 13).

**Not yet confirmed on a real org.** The Salesforce locators in these samples are unverified (SPEC section 16, A1, A3
and A7): the dialog, the field containers, the combobox, the toast message and the spinner. Before relying on a
sample, run it against a sandbox. Then add a dated CONFIRMED note to each locator, as the locator strategy describes.

`tests/reference-scripts.test.js` checks the samples: one per pair, native file names, the code checks, exact role
names, the Selenium helpers, and login from the environment only. The Playwright config runs only `*.spec.mjs`, so
`npm run e2e` never runs these samples.
