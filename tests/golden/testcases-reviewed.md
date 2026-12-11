# Test cases: Opportunity (record-view)

## Summary

Opportunity creation and stage changes in Lightning.

## Salesforce context

| Item | Value |
|---|---|
| Org type | Sandbox |
| Page type | record-view |
| Object | Opportunity |
| Record id | 006Hn00000AbCdEIAV |
| Record name | Acme - 200 Widgets |
| App | Sales |
| Path stage | Qualification |
| UI language | en-US |

## Test cases (2)

| ID | Title | Type | Priority |
|---|---|---|---|
| TC-001 | Create an opportunity with all required fields | Functional | High |
| TC-002 | =SUM(A1) formula-like title \| with a pipe | Negative | Medium |

### TC-001: Create an opportunity with all required fields

- **Module:** Opportunities
- **Salesforce object:** Opportunity
- **Type:** Functional
- **Priority:** High
- **Tags:** smoke, opportunity
- **Acceptance criteria:** AC-1
- **User context:** Sales User
- **Review score:** 4.2
- **Preconditions:**
  - User can create opportunities
  - Account "Acme Corp" exists
- **Data setup:**
  - Account "Acme Corp"
- **Test data:**
  - Opportunity Name = Acme - 200 Widgets
  - Stage = Qualification

| # | Action | Expected |
|---|---|---|
| 1 | Click "New" on the Opportunities list view | The "New Opportunity" dialog opens |
| 2 | Enter "Acme - 200 Widgets" in "Opportunity Name" | The value is shown |
| 3 | Click "Save" | Toast "Opportunity "Acme - 200 Widgets" was created." appears |

**Expected result:** The opportunity record page opens with Stage "Qualification"

**Automation candidate:** Yes (Stable, repeatable flow)

### TC-002: =SUM(A1) formula-like title | with a pipe

- **Module:** Opportunities
- **Salesforce object:** Opportunity
- **Type:** Negative
- **Priority:** Medium
- **Review score:** 2.4 (before edit)
- **Test data:**
  - -5 discount
  - @mention

| # | Action | Expected |
|---|---|---|
| 1 | Leave "Opportunity Name" empty and click "Save". This step text is deliberately long so that the plain text export has to wrap it across more than one line of output. | Error "Complete this field." under "Opportunity Name"<br>and a page-level error |

**Expected result:** + The record is not saved — Ünïcödé ✓

**Automation candidate:** No

## AI review

- **Overall score:** 3.3 / 5
- **Reviewed by:** openai/gpt-oss-20b

### Possible duplicates

- TC-001 and TC-002: Both save an opportunity

### Coverage gaps

- AC-2: No case covers it

### Required fields without a negative case

None.
