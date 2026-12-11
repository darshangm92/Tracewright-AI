Tracewright AI: Playwright TypeScript scripts

Cases: TC-001, TC-002, TC-003
Model: openai/gpt-oss-120b
Values: masked placeholders such as <EMAIL_1>, exactly as the model wrote them. <MASKED> values have no original.

Files
- tests/opportunity.spec.ts (spec)
- pages/OpportunityNewPage.ts (page)
- data/opportunity-g1.json (test data: values are exact, so a value starting with =, +, - or @ is data; not protected for spreadsheet apps, edit it in a code editor)
- evil/helper.ts (setup)

Locators in the page classes are marked NOT YET CONFIRMED. Add a dated CONFIRMED note after running each one on your org.

Not covered (generate the remaining cases in Tracewright)
- TC-003

Code checks: fix these lines before running the script
- opportunity.spec.ts line 2: fixed sleep

Gaps (each is also a TODO comment in the code)
- The Stage picklist values were not recorded

Gaps in the recording
- Step 4: the Save button is in a closed shadow root

Assumptions
- The user is logged in through SF_FRONTDOOR_URL

Folders changed so every file stays inside the archive
- ../../evil/helper.ts -> evil/helper.ts
