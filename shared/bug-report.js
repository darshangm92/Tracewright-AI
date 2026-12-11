// TOOL-02 / EXP-08 bug report. Owner decision 41: code owns the facts (environment, preconditions, the steps word for
// word from the recording, the evidence inventory, identifiers, gaps); the model drafts only the title, expected,
// actual and severity. Owner decision 39: screenshots are listed by file name only; images never reach the model.
// Pure module: no chrome.*.
import { describeEvent, describeObservation, tabNumber } from './steps.js';
import { validate, BUG_DRAFT_SCHEMA } from './schema.js';
import { slugPart } from './exporters/filenames.js';
import { AUTO_EVENT_TYPES } from './constants.js';

export const BUG_DESCRIPTION_MAX = 2000;
export const BUG_TITLE_MAX = 150;
export const SEVERITIES = ['Critical', 'Major', 'Minor', 'Trivial'];

function pathOf(url) {
  try { const u = new URL(url); return u.pathname; } catch { return ''; }
}

function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/** EXP-08 / EXP-11 The file name of a screenshot in a bug report: tracewright-bug-<object>-<stamp>-step-04.jpg. */
export function shotFileName(objectName, stepNumber, date) {
  return `tracewright-bug-${slugPart(objectName) || 'page'}-${stamp(date)}-step-${String(stepNumber).padStart(2, '0')}.jpg`;
}

/** SF-10 user context in one line, or ''. */
export function userContextText(u) {
  if (!u) return '';
  const parts = [];
  if (u.profile) parts.push(`Profile: ${u.profile}`);
  if (u.role) parts.push(`Role: ${u.role}`);
  if (u.permissionSets) parts.push(`Permission sets: ${u.permissionSets}`);
  return parts.join('; ');
}

/**
 * TOOL-02 / owner decision 41 The factual part of a bug report, from the recording only.
 * @param {any} recording
 * @param {{from:number, to:number, shotIds?:string[], errorIds?:string[], browser?:string, loginIds?:string[],
 *          objectName?:string, date?:Date}} o `from` and `to` are recorded step numbers (1-based, inclusive);
 *          `loginIds` are the login steps that are never listed (owner decision 17)
 */
export function bugFacts(recording, o) {
  const events = (recording && recording.events) || [];
  const from = Math.max(1, Math.min(o.from, events.length));
  const to = Math.max(from, Math.min(o.to, events.length));
  const shots = new Set(o.shotIds || []);
  const errs = new Set(o.errorIds || []);
  const login = new Set(o.loginIds || []);
  const date = o.date || new Date();
  const steps = [];
  const evidence = [];
  const gaps = [];
  let masked = 0;
  let ignored = 0;
  let loginLeft = 0;
  const tabs = new Set();
  for (let i = from - 1; i < to; i++) {
    const e = events[i];
    const n = i + 1;
    if (e.tab != null) tabs.add(e.tab);
    // Evidence is numbered by the report's own steps: "after step 4" is the 4th step listed (0: before the first).
    const shot = () => { if (shots.has(e.id)) evidence.push({ kind: 'screenshot', step: steps.length, recorded: n, file: shotFileName(o.objectName, steps.length, date), eventId: e.id }); };
    if (e.type === 'observe') { evidence.push({ kind: 'observation', step: steps.length, recorded: n, text: describeObservation(e) }); shot(); continue; }
    if (e.type === 'consoleError' || e.type === 'netError') {
      if (errs.has(e.id)) evidence.push({ kind: e.type, step: steps.length, recorded: n, text: describeEvent(e) });
      shot();
      continue;
    }
    if (AUTO_EVENT_TYPES.includes(e.type) || login.has(e.id) || e.ignored) {
      if (login.has(e.id)) loginLeft++;
      else if (e.ignored) ignored++;
      shot();
      continue;
    }
    if (e.masked) masked++;
    steps.push({ recorded: n, text: e.type === 'note' ? `Note: ${e.text || ''}` : describeEvent(e), tab: e.tab });
    shot();
  }
  const first = events[from - 1];
  const preconditions = ['User is authenticated using the configured login method.'];
  const user = userContextText(recording && recording.runningUser);
  if (user) preconditions.push(`The user has this access: ${user}.`);
  const startUrl = first && (first.url || (first.frame && first.frame.url));
  if (startUrl) preconditions.push(`Start on ${pathOf(startUrl) || startUrl}.`);
  if (from > 1) gaps.push(`The report starts at recorded step ${from}; ${from === 2 ? 'step 1 is' : `steps 1 to ${from - 1} are`} not included, so the starting state may need setup.`);
  if (loginLeft) gaps.push(`${loginLeft} recorded login step${loginLeft === 1 ? ' is' : 's are'} not listed; the first precondition covers authentication.`);
  if (ignored) gaps.push(`${ignored} step${ignored === 1 ? '' : 's'} marked "ignore for generation" ${ignored === 1 ? 'is' : 'are'} left out.`);
  if (masked) gaps.push(`${masked} step${masked === 1 ? ' has a value' : 's have values'} masked when recorded (<MASKED>); the original values were never stored.`);
  if (tabs.size > 1) gaps.push(`The steps span ${tabs.size} browser tabs (${[...tabs].sort().map(tabNumber).map((t) => `tab ${t}`).join(', ')}); "Switch to tab" steps mark the moves.`);
  if (recording && recording.options && !recording.options.captureErrors) gaps.push('Console and network errors were not captured during this recording.');
  if (!evidence.some((x) => x.kind === 'screenshot')) gaps.push('No screenshots are attached.');
  gaps.push('Steps are the recorder\'s description of what the tester did; page loads and waits are not listed.');
  return {
    ids: { recordingId: (recording && recording.id) || '', recordingName: (recording && recording.name) || '', libraryId: (recording && recording.libraryId) || '' },
    range: { from, to, total: events.length },
    object: o.objectName || '',
    environment: {
      orgType: (recording && recording.org && recording.org.orgType) || '',
      host: (recording && recording.org && recording.org.host) || '',
      browser: o.browser || '',
      userContext: user || 'Not recorded',
    },
    preconditions,
    steps,
    evidence,
    gaps,
  };
}

/**
 * TOOL-02 / owner decision 41 Check the model's draft. A missing text becomes "Needs confirmation". The title is cut
 * to BUG_TITLE_MAX.
 * @returns {{ok:true, draft:any, warnings:string[]}|{ok:false, error:string}}
 */
export function processBugDraft(value) {
  const errors = validate(value, BUG_DRAFT_SCHEMA);
  if (errors.length) return { ok: false, error: `The draft is not in the expected shape (${errors.slice(0, 3).join('; ')}).` };
  const warnings = [];
  const part = (p, label) => {
    const text = String(p.text || '').trim();
    if (!text) warnings.push(`The model left the ${label} empty; it is marked as needing confirmation.`);
    return { text: text || 'Needs confirmation.', needsConfirmation: !text || !!p.needsConfirmation };
  };
  let title = String(value.title).trim();
  if (title.length > BUG_TITLE_MAX) { title = title.slice(0, BUG_TITLE_MAX).trim(); warnings.push('The title was shortened.'); }
  return {
    ok: true,
    draft: {
      title,
      expected: part(value.expected, 'expected result'),
      actual: part(value.actual, 'actual result'),
      severity: { value: value.severity.value, reason: String(value.severity.reason || '').trim() },
    },
    warnings,
  };
}

/** "after step 4" (or "before step 1"). */
export function evidenceWhen(x) {
  return x.step > 0 ? `after step ${x.step}` : 'before step 1';
}

/** One evidence line, for exports and the prompt. */
export function evidenceLine(x) {
  if (x.kind === 'screenshot') return `Screenshot ${evidenceWhen(x)}: ${x.file}`;
  const label = x.kind === 'observation' ? 'Observed' : x.kind === 'netError' ? 'Network error' : 'Console error';
  return `${label} ${evidenceWhen(x)}: ${x.kind === 'netError' ? x.text.replace(/^Network error: /, '') : x.text}`;
}

/** The report as sections of lines, shared by the Markdown and text writers. */
function sections(r) {
  const d = r.draft;
  const conf = (p) => (p.needsConfirmation ? ' (needs confirmation)' : '');
  const env = r.facts.environment;
  return [
    ['Summary', [`Severity: ${d.severity.value}${d.severity.reason ? `. ${d.severity.reason}` : ''}`, `Status: ${r.reviewed ? 'reviewed by the tester' : 'draft, not reviewed'}`]],
    ['Environment', [`Org type: ${env.orgType || 'unknown'}`, `Host: ${env.host || 'unknown'}`, `Browser: ${env.browser || 'unknown'}`, `User context: ${env.userContext}`]],
    ['Identifiers', [
      `Recording: ${r.facts.ids.recordingName || 'Untitled'} (${r.facts.ids.recordingId})`,
      `Recorded steps ${r.facts.range.from} to ${r.facts.range.to} of ${r.facts.range.total}`,
      `Report: ${r.id}, created ${new Date(r.createdAt).toISOString()}${r.model ? `; title, expected, actual and severity drafted by ${r.model}` : ''}`,
    ]],
    ['Preconditions', r.facts.preconditions],
    ['Steps to reproduce', r.facts.steps.map((s) => s.text)],
    ['Expected result', [`${d.expected.text}${conf(d.expected)}`]],
    ['Actual result', [`${d.actual.text}${conf(d.actual)}`]],
    ['Tester\'s description', [r.description || '']],
    ['Evidence', r.facts.evidence.length ? r.facts.evidence.map(evidenceLine) : ['None selected.']],
    ['Gaps and known limitations', r.facts.gaps],
  ];
}

const NUMBERED = new Set(['Preconditions', 'Steps to reproduce']);

/** EXP-08 Markdown. */
export function bugReportMarkdown(r) {
  const out = [`# ${r.draft.title}`, ''];
  for (const [h, lines] of sections(r)) {
    out.push(`## ${h}`, '');
    lines.forEach((l, i) => out.push(NUMBERED.has(h) ? `${i + 1}. ${l}` : h === 'Expected result' || h === 'Actual result' || h === 'Tester\'s description' ? l : `- ${l}`));
    out.push('');
  }
  return out.join('\n');
}

function wrap(text, width, indent) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > width) { lines.push(cur); cur = indent + w; } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) lines.push(cur);
  return lines.join('\n');
}

/** EXP-08 Plain text, wrapped at 100 characters (as EXP-03). */
export function bugReportText(r) {
  const out = [r.draft.title.toUpperCase(), '='.repeat(Math.min(100, r.draft.title.length)), ''];
  for (const [h, lines] of sections(r)) {
    out.push(h.toUpperCase());
    lines.forEach((l, i) => out.push(wrap(NUMBERED.has(h) ? `${i + 1}. ${l}` : `- ${l}`, 100, '   ')));
    out.push('');
  }
  return out.join('\n');
}
