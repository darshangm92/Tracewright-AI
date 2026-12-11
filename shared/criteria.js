// GEN-10 User story and acceptance criteria: parsing and traceability (RTM). Pure module.

export const STORY_MAX = 8000;
export const CRITERIA_MAX = 50;
export const CRITERION_TEXT_MAX = 500;

// A criterion starts at a line beginning with "AC" (AC1, AC-1, AC 1:), "Given", or a number ("1.", "1)", "1 ").
const AC_RE = /^AC[\s_-]*(\d+)\s*[:.)\-]?\s*(.*)$/i;
const GIVEN_RE = /^Given\b/i;
const NUM_RE = /^(\d+)\s*[.):-]?\s+(.*)$/;

/**
 * GEN-10 / plan assumption 14 Split the text into the story and its criteria.
 * Lines before the first criterion are the story. Lines that start no criterion (When, Then, And, bullets) continue
 * the current one. The user's own AC numbers are kept when every criterion has a unique one; otherwise all criteria
 * are numbered AC-1, AC-2 in order.
 * @param {string} text
 * @returns {{story:string, criteria:{id:string, text:string}[], truncated:boolean}}
 */
export function parseStory(text) {
  const lines = String(text || '').slice(0, STORY_MAX).replace(/\r\n?/g, '\n').split('\n');
  const story = [];
  /** @type {{num:number|null, parts:string[]}[]} */
  const found = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    let m;
    if ((m = AC_RE.exec(line))) found.push({ num: Number(m[1]), parts: [m[2].trim()] });
    else if (GIVEN_RE.test(line)) found.push({ num: null, parts: [line] });
    else if ((m = NUM_RE.exec(line))) found.push({ num: null, parts: [m[2].trim()] });
    else if (found.length) found[found.length - 1].parts.push(line.replace(/^[-*•]\s*/, ''));
    else story.push(line);
  }
  const usable = found.filter((f) => f.parts.join(' ').trim());
  const truncated = usable.length > CRITERIA_MAX;
  const kept = usable.slice(0, CRITERIA_MAX);
  const nums = kept.map((f) => f.num);
  const keepOwn = kept.length > 0 && nums.every((n) => n != null && n > 0) && new Set(nums).size === nums.length;
  const criteria = kept.map((f, i) => ({
    id: `AC-${keepOwn ? f.num : i + 1}`,
    text: f.parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, CRITERION_TEXT_MAX),
  }));
  return { story: story.join('\n'), criteria, truncated };
}

/**
 * GEN-10 / EXP-06 Requirements traceability: for each criterion, the cases that list it.
 * @param {{id:string, text:string}[]} criteria
 * @param {{id:string, acceptanceCriteria?:string[]}[]} cases
 * @returns {{rows:{id:string, text:string, cases:string[], covered:boolean}[], uncovered:string[]}}
 */
export function traceability(criteria, cases) {
  const rows = (criteria || []).map((ac) => {
    const ids = (cases || []).filter((c) => (c.acceptanceCriteria || []).includes(ac.id)).map((c) => c.id);
    return { id: ac.id, text: ac.text, cases: ids, covered: ids.length > 0 };
  });
  return { rows, uncovered: rows.filter((r) => !r.covered).map((r) => r.id) };
}

/**
 * GEN-05 / GEN-10 Remove criterion ids a case lists that are not among the known criteria.
 * With no known criteria every reference is unknown, so cases lose them all.
 * @returns {{cases:object[], removed:number}}
 */
export function dropUnknownCriteria(cases, criteria) {
  const known = new Set((criteria || []).map((c) => c.id));
  let removed = 0;
  const out = (cases || []).map((c) => {
    const list = c.acceptanceCriteria || [];
    const kept = list.filter((id) => known.has(id));
    removed += list.length - kept.length;
    return kept.length === list.length ? c : { ...c, acceptanceCriteria: kept };
  });
  return { cases: out, removed };
}
