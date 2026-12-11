# Saving an opportunity shows a server error

## Summary

- Severity: Major. Core flow fails.
- Status: reviewed by the tester

## Environment

- Org type: Sandbox
- Host: acme--uat.sandbox.my.salesforce.com
- Browser: Chrome 131
- User context: Profile: Sales User; Role: AE; Permission sets: CPQ User

## Identifiers

- Recording: New opportunity (rec-1)
- Recorded steps 2 to 8 of 8
- Report: bug-1, created 2026-12-05T09:30:00.000Z; title, expected, actual and severity drafted by openai/gpt-oss-120b

## Preconditions

1. User is authenticated using the configured login method.
2. The user has this access: Profile: Sales User; Role: AE; Permission sets: CPQ User.
3. Start on /lightning/o/Opportunity/new.

## Steps to reproduce

1. Navigate to /lightning/o/Opportunity/new?x=1
2. Enter "Acme" in textbox "Opportunity Name"
3. Enter "<MASKED>" in textbox "Card"
4. Click button "Save"

## Expected result

Needs confirmation. (needs confirmation)

## Actual result

A "We hit a snag." toast appears.

## Tester's description

Save fails with an error toast.

## Evidence

- Screenshot after step 4: tracewright-bug-opportunity-20261205-0930-step-04.jpg
- Observed after step 4: Toast (error) "We hit a snag."
- Network error after step 4: POST https://acme/aura returned 500

## Gaps and known limitations

- The report starts at recorded step 2; step 1 is not included, so the starting state may need setup.
- 1 step marked "ignore for generation" is left out.
- 1 step has a value masked when recorded (<MASKED>); the original values were never stored.
- Steps are the recorder's description of what the tester did; page loads and waits are not listed.
