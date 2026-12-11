// EXP-04 Markdown export: summary, Salesforce context, cases with step tables.
// Review scores (Phase 4), RTM (Phase 3) and automation files (Phase 2) are added when present. Pure module.
import { rtmToMarkdownLines } from './rtm.js';

/** Escape a value for a Markdown table cell. */
export function mdCell(v) {
  return String(v == null ? '' : v).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
}

/** Escape inline Markdown text (headings, list items). */
function mdText(v) {
  return String(v == null ? '' : v).replace(/([\\`*_[\]<>#])/g, '\\$1');
}

function contextLines(ctx) {
  if (!ctx) return [];
  const rows = [
    ['Org type', ctx.orgType], ['Page type', ctx.pageType], ['Object', ctx.objectApiName], ['Record id', ctx.recordId],
    ['Record name', ctx.recordName], ['App', ctx.appName], ['Path stage', ctx.pathCurrent], ['UI language', ctx.lang],
  ].filter(([, v]) => v);
  if (!rows.length) return [];
  return ['## Salesforce context', '', '| Item | Value |', '|---|---|', ...rows.map(([k, v]) => `| ${k} | ${mdCell(v)} |`), ''];
}

/** Longest run of backticks in a string, for safe code fences. */
function fenceFor(content) {
  const runs = String(content).match(/`+/g) || [];
  const max = runs.reduce((m, r) => Math.max(m, r.length), 0);
  return '`'.repeat(Math.max(3, max + 1));
}

/**
 * EXP-04 Markdown document.
 * @param {{title?:string, summary?:string, context?:object, testCases:object[], scores?:Record<string, number|string>,
 *          rtm?:{criteria:{id:string,text:string}[]}, automation?:{files:{path:string, content:string}[]},
 *          review?:{overallScore:number|null, model:string, duplicates:{a:string,b:string,reason:string}[],
 *            coverageGaps:{area:string,detail:string}[], requiredFieldsWithoutNegative:string[]}}} suite
 */
export function testCasesToMarkdown(suite) {
  const out = [];
  out.push(`# ${mdText(suite.title || 'Test cases')}`, '');
  if (suite.summary) out.push('## Summary', '', mdText(suite.summary), '');
  out.push(...contextLines(suite.context));

  const cases = suite.testCases || [];
  out.push(`## Test cases (${cases.length})`, '');
  out.push('| ID | Title | Type | Priority |', '|---|---|---|---|');
  for (const c of cases) out.push(`| ${mdCell(c.id)} | ${mdCell(c.title)} | ${mdCell(c.type)} | ${mdCell(c.priority)} |`);
  out.push('');

  for (const c of cases) {
    out.push(`### ${mdText(c.id)}: ${mdText(c.title)}`, '');
    const meta = [
      ['Module', c.module], ['Salesforce object', c.sfObject], ['Type', c.type], ['Priority', c.priority],
      ['Tags', (c.tags || []).join(', ')], ['Acceptance criteria', (c.acceptanceCriteria || []).join(', ')],
      ['User context', c.userContext],
      ['Review score', suite.scores && suite.scores[c.id] != null ? suite.scores[c.id] : ''],
    ].filter(([, v]) => v !== '' && v != null);
    for (const [k, v] of meta) out.push(`- **${k}:** ${mdText(v)}`);
    for (const [k, arr] of [['Preconditions', c.preconditions], ['Data setup', c.dataSetup], ['Test data', c.testData]]) {
      if (arr && arr.length) {
        out.push(`- **${k}:**`);
        for (const x of arr) out.push(`  - ${mdText(x)}`);
      }
    }
    out.push('', '| # | Action | Expected |', '|---|---|---|');
    for (const s of c.steps || []) out.push(`| ${s.step} | ${mdCell(s.action)} | ${mdCell(s.expected)} |`);
    out.push('', `**Expected result:** ${mdText(c.expectedResult)}`, '');
    if (c.automationCandidate) {
      out.push(`**Automation candidate:** ${c.automationCandidate.value ? 'Yes' : 'No'}${c.automationCandidate.reason ? ' (' + mdText(c.automationCandidate.reason) + ')' : ''}`, '');
    }
  }

  // GEN-09 review summary (scores per case are in each case's list above).
  if (suite.review) {
    const rv = suite.review;
    out.push('## AI review', '', `- **Overall score:** ${rv.overallScore == null ? 'none' : `${rv.overallScore} / 5`}`, `- **Reviewed by:** ${mdText(rv.model)}`, '');
    const list = (title, items) => {
      out.push(`### ${title}`, '');
      if (items.length) for (const x of items) out.push(`- ${mdText(x)}`);
      else out.push('None.');
      out.push('');
    };
    list('Possible duplicates', (rv.duplicates || []).map((d) => `${d.a} and ${d.b}${d.reason ? `: ${d.reason}` : ''}`));
    list('Coverage gaps', (rv.coverageGaps || []).map((g) => `${g.area}${g.detail ? `: ${g.detail}` : ''}`));
    list('Required fields without a negative case', rv.requiredFieldsWithoutNegative || []);
  }

  if (suite.rtm && suite.rtm.criteria && suite.rtm.criteria.length) {
    out.push(...rtmToMarkdownLines(suite.rtm.criteria, cases, { heading: '## Requirements traceability' }));
  }

  if (suite.automation && suite.automation.files && suite.automation.files.length) {
    out.push('## Automation files', '');
    for (const f of suite.automation.files) {
      const fence = fenceFor(f.content);
      out.push(`### ${mdText(f.path)}`, '', fence, f.content, fence, '');
    }
  }
  return out.join('\n');
}
