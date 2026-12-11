// TOOL-02 bug report generator on the Tools tab, with EXP-08 exports. Owner decision 41: the facts come from code; the
// model drafts the title, expected, actual and severity; the tester reviews (and may edit) before any export. Owner
// decision 39: screenshots are local evidence only; their files download separately under a masking warning.
import { STORAGE_KEYS } from '../../../shared/constants.js';
import { describeEvent } from '../../../shared/steps.js';
import { bugReportMarkdown, bugReportText, evidenceLine, BUG_DESCRIPTION_MAX, SEVERITIES } from '../../../shared/bug-report.js';
import { exportFilename } from '../../../shared/exporters/filenames.js';
import { masking } from '../../../shared/dual.js';
import { buildBugRequest } from '../../../background/bug-input.js';
import { estimateCostText } from '../../../background/llm/usage.js';
import { h, setChildren, field, checkbox, message, emptyState, announce, downloadText, downloadBlob, copyText } from '../../lib/ui.js';
import { state, setLocal, jobRunning, keyBlock, keySig } from '../../lib/store.js';
import { startModelJob } from '../../lib/budget.js';
import { refreshShots, shotMeta, shotUrl, shotBlob } from '../../lib/shots.js';

let root = null;
let key = '';
/** Panel-only choices: the step range, unticked errors and screenshots (ticked by default), the description. */
const sel = { from: 1, to: 0, offErrors: new Set(), offShots: new Set(), description: '', recordingId: '' };
let msg = null;

export function mount(container) {
  root = container;
  render();
  loadShots();
}

export function update(changed) {
  if (changed.has('recording')) loadShots();
  if (['recording', 'bugReport', 'job', 'settings', 'keyStatus'].some((k) => changed.has(k))) render();
}

async function loadShots() {
  const r = state.recording;
  if (await refreshShots(r ? r.events.map((e) => e.id) : [])) { key = ''; render(); }
}

function events() { return (state.recording && state.recording.events) || []; }

function browserText() {
  const m = /Chrome\/([\d.]+)/.exec(navigator.userAgent);
  return m ? `Chrome ${m[1]}` : navigator.userAgent.slice(0, 80);
}

/** The job parameters for the current choices. */
function params() {
  const ev = events();
  const range = ev.slice(sel.from - 1, sel.to);
  return {
    from: sel.from,
    to: sel.to,
    errorIds: range.filter((e) => (e.type === 'consoleError' || e.type === 'netError') && !sel.offErrors.has(e.id)).map((e) => e.id),
    shotIds: range.filter((e) => { const m = shotMeta(e.id); return m && m.status === 'ok' && !sel.offShots.has(e.id); }).map((e) => e.id),
    browser: browserText(),
    description: sel.description,
  };
}

function render() {
  if (!root) return;
  const r = state.recording;
  const ev = events();
  if (r && r.id !== sel.recordingId) { sel.recordingId = r.id; sel.from = 1; sel.to = ev.length; sel.offErrors.clear(); sel.offShots.clear(); }
  if (sel.to > ev.length || sel.to < 1) sel.to = ev.length;
  const job = state.job;
  const k = JSON.stringify([r && r.id, ev.length, r && r.changedAt, sel.from, sel.to, [...sel.offErrors], [...sel.offShots], state.bugReport && [state.bugReport.id, state.bugReport.reviewed, state.bugReport.edited], job && job.kind === 'bugReport' && [job.status, job.progress, job.error], jobRunning(), msg, state.settings.results, state.settings.model, keySig()]);
  if (k === key) return;
  key = k;
  const parts = [h('h2', { text: 'Bug report' })];
  if (!ev.length) {
    parts.push(emptyState('Record a flow first', 'Record the steps that lead to the problem, then pick them here.'));
    setChildren(root, parts);
    return;
  }
  const opts = ev.map((e, i) => ({ value: String(i + 1), label: `${i + 1}. ${describeEvent(e).slice(0, 70)}` }));
  const pick = (labelText, value, onChange) => {
    const s = h('select', { on: { change: (e) => { onChange(Number(e.target.value)); key = ''; render(); } } },
      opts.map((o) => h('option', { value: o.value, text: o.label, selected: Number(o.value) === value })));
    return field(labelText, s);
  };
  parts.push(h('p', { class: 'hint', text: 'Pick the steps that reproduce the problem and say what went wrong. Steps, environment and evidence come from the recording; the model drafts the title, expected and actual results, and severity. You review it before exporting.' }),
    h('div', { class: 'grid-2' },
      pick('From step', sel.from, (v) => { sel.from = v; if (sel.to < v) sel.to = v; }),
      pick('To step', sel.to, (v) => { sel.to = v; if (sel.from > v) sel.from = v; })));
  const range = ev.slice(sel.from - 1, sel.to);
  const errs = range.filter((e) => e.type === 'consoleError' || e.type === 'netError');
  if (errs.length) {
    parts.push(h('fieldset', {}, h('legend', { text: `Errors in these steps (${errs.length})` }),
      errs.map((e) => checkbox(describeEvent(e).slice(0, 140), !sel.offErrors.has(e.id), (on) => { if (on) sel.offErrors.delete(e.id); else sel.offErrors.add(e.id); key = ''; render(); }))));
  } else {
    parts.push(h('p', { class: 'hint', text: r.options && r.options.captureErrors ? 'No errors were captured in these steps.' : 'Errors were not captured in this recording (turn on "Capture errors" on the Record tab).' }));
  }
  const shots = range.map((e) => ({ e, n: ev.indexOf(e) + 1, m: shotMeta(e.id) })).filter((x) => x.m && x.m.status === 'ok');
  if (shots.length) {
    parts.push(h('fieldset', {}, h('legend', { text: `Screenshots in these steps (${shots.length})` }),
      h('p', { class: 'hint', text: 'Attached as files only; images are never sent to Groq.' }),
      h('div', { class: 'shot-pick' }, shots.map(({ e, n }) => {
        const img = h('img', { class: 'shot-thumb', alt: `Screenshot after step ${n}`, width: '96' });
        shotUrl(e.id).then((u) => { if (u) img.src = u; });
        return h('label', {}, h('span', {}, h('input', { type: 'checkbox', checked: !sel.offShots.has(e.id), on: { change: (x) => { if (x.target.checked) sel.offShots.delete(e.id); else sel.offShots.add(e.id); key = ''; render(); } } }), ` After step ${n}`), img);
      }))));
  }
  const desc = h('textarea', { rows: 4, maxlength: String(BUG_DESCRIPTION_MAX), value: sel.description, placeholder: 'What did you expect, and what happened instead?', on: { input: (e) => { sel.description = e.target.value; } } });
  parts.push(field('What went wrong', desc, 'Your words are sent to Groq (masked). Say what you expected; otherwise the expected result is marked as needing confirmation.'));
  let req = null;
  try { req = buildBugRequest(state.settings, r, { ...params(), description: sel.description || 'x' }); } catch { req = null; }
  if (req) parts.push(h('p', { class: 'hint', text: `Model ${req.model}. Estimate: ~${req.estimate.inputTokens.toLocaleString()} in / ~${req.estimate.outputTokens.toLocaleString()} out tokens, cost ${estimateCostText(req.estimate)}.` }));
  const why = keyBlock([state.settings.model]) || (jobRunning() ? 'Another job is running.' : '');
  parts.push(h('button', { type: 'button', class: 'btn btn-primary', text: 'Draft bug report', disabled: !!why, on: { click: generate } }));
  if (why) parts.push(h('p', { class: 'hint', text: why }));
  if (job && job.kind === 'bugReport' && jobRunning()) parts.push(h('p', { class: 'hint', role: 'status', text: job.progress || 'Working...' }));
  if (job && job.kind === 'bugReport' && job.status === 'failed') parts.push(message('error', job.error || 'The bug report failed.'));
  if (msg) parts.push(message(msg[0], msg[1]));
  if (state.bugReport) parts.push(reportView(state.bugReport));
  setChildren(root, parts);
}

async function generate() {
  if (!sel.description.trim()) { msg = ['error', 'Describe what went wrong first.']; announce(msg[1]); key = ''; render(); return; }
  const p = params();
  let req;
  try { req = buildBugRequest(state.settings, state.recording, p); } catch (e) { msg = ['error', String(e && e.message)]; key = ''; render(); return; }
  const res = await startModelJob('bugReport', p, req.estimate, `Draft a bug report with ${req.model}`);
  msg = res.ok ? null : ['error', res.error || 'The bug report could not start.'];
  if (res.ok) announce('Drafting the bug report.');
  key = '';
  render();
}

/** Owner decision 11: show original values locally; exports follow "Keep masked in exports". */
function view(report, forExport) {
  const restore = forExport ? !state.settings.results.keepMaskedInExports : state.settings.results.showOriginal;
  return restore ? masking.unmaskDeep(report, report.maskMap || []) : report;
}

/** The report for review: editable interpretive fields, read-only facts, review, exports. */
function reportView(stored) {
  const r = view(stored, false);
  const d = r.draft;
  const title = h('input', { type: 'text', value: d.title, maxlength: '150' });
  const expected = h('textarea', { rows: 3, value: d.expected.text });
  const actual = h('textarea', { rows: 3, value: d.actual.text });
  const expConf = h('input', { type: 'checkbox', checked: d.expected.needsConfirmation });
  const actConf = h('input', { type: 'checkbox', checked: d.actual.needsConfirmation });
  const sev = h('select', {}, SEVERITIES.map((v) => h('option', { value: v, text: v, selected: v === d.severity.value })));
  const reason = h('input', { type: 'text', value: d.severity.reason });
  const save = async () => {
    // Edits are stored masked again with the report's placeholders (decision 11).
    const masker = masking.createMasker({ detectors: state.settings.masking.detectors, seed: stored.maskMap || [] });
    const draft = {
      title: masker.maskText(title.value.trim() || stored.draft.title),
      expected: { text: masker.maskText(expected.value.trim()), needsConfirmation: expConf.checked },
      actual: { text: masker.maskText(actual.value.trim()), needsConfirmation: actConf.checked },
      severity: { value: sev.value, reason: masker.maskText(reason.value.trim()) },
    };
    await setLocal(STORAGE_KEYS.bugReport, { ...stored, draft, edited: true, reviewed: false, maskMap: masker.mapping() });
    announce('Changes saved. Review the report again before exporting.');
  };
  const setReviewed = async (on) => { await setLocal(STORAGE_KEYS.bugReport, { ...stored, reviewed: on }); announce(on ? 'Marked as reviewed. Exports are available.' : 'Marked as not reviewed.'); };
  const out = view(stored, true);
  const base = out.facts.object || 'page';
  const md = () => bugReportMarkdown(out);
  const shots = out.facts.evidence.filter((x) => x.kind === 'screenshot');
  const dlShot = async (x) => { const b = await shotBlob(x.eventId); if (b) downloadBlob(x.file, b); else announce(`The screenshot after step ${x.step} is no longer stored.`); };
  const conf = (p) => (p.needsConfirmation ? h('span', { class: 'tag tag-warn', text: 'needs confirmation' }) : null);
  return h('section', { class: 'bug-report', 'aria-label': 'Bug report draft' },
    h('h3', { text: 'Draft' }),
    h('p', { class: 'hint', text: `Drafted by ${stored.model}${stored.edited ? '; edited by you' : ''}. Cost ${stored.costUsd == null ? 'unknown' : `$${stored.costUsd.toFixed(4)}`}.` }),
    stored.warnings && stored.warnings.length ? message('warning', 'Warnings', stored.warnings) : null,
    field('Title', title),
    h('div', { class: 'row' }, h('strong', { text: 'Expected result' }), conf(d.expected)),
    field('Expected result', expected),
    h('label', { class: 'check' }, expConf, 'Expected result needs confirmation'),
    h('div', { class: 'row' }, h('strong', { text: 'Actual result' }), conf(d.actual)),
    field('Actual result', actual),
    h('label', { class: 'check' }, actConf, 'Actual result needs confirmation'),
    h('div', { class: 'grid-2' }, field('Severity', sev), field('Reason', reason)),
    h('button', { type: 'button', class: 'btn btn-small', text: 'Save changes', on: { click: save } }),
    h('h3', { text: 'Facts from the recording' }),
    h('p', { class: 'hint', text: 'Not written by the model and not editable here: change the recording to change them.' }),
    h('h4', { text: 'Environment' }),
    h('ul', {}, [`Org type: ${r.facts.environment.orgType || 'unknown'}`, `Host: ${r.facts.environment.host || 'unknown'}`, `Browser: ${r.facts.environment.browser || 'unknown'}`, `User context: ${r.facts.environment.userContext}`].map((t) => h('li', { text: t }))),
    h('h4', { text: 'Preconditions' }), h('ol', {}, r.facts.preconditions.map((t) => h('li', { text: t }))),
    h('h4', { text: 'Steps to reproduce' }), h('ol', {}, r.facts.steps.map((s) => h('li', { text: s.text }))),
    h('h4', { text: 'Evidence' }), r.facts.evidence.length ? h('ul', {}, r.facts.evidence.map((x) => h('li', { text: evidenceLine(x) }))) : h('p', { class: 'hint', text: 'None selected.' }),
    h('h4', { text: 'Gaps and known limitations' }), h('ul', {}, r.facts.gaps.map((t) => h('li', { text: t }))),
    h('h3', { text: 'Review and export' }),
    checkbox('I reviewed this report', !!stored.reviewed, setReviewed, { id: 'bug-reviewed' }),
    stored.reviewed ? null : h('p', { class: 'hint', text: 'Exports are available after you review the draft (owner decision 41).' }),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-small', text: 'Download .md', disabled: !stored.reviewed, on: { click: () => downloadText(exportFilename('bug', base, 'md'), md(), 'text/markdown') } }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Download .txt', disabled: !stored.reviewed, on: { click: () => downloadText(exportFilename('bug', base, 'txt'), bugReportText(out)) } }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Copy Markdown', disabled: !stored.reviewed, on: { click: () => copyText(md(), 'Bug report') } })),
    shots.length ? h('div', {},
      h('p', { class: 'hint', text: 'Screenshots show the page as it was: only masked fields are blacked out. Names, emails and amounts elsewhere stay visible. Check them before sharing.' }),
      h('div', { class: 'row' },
        shots.map((x) => h('button', { type: 'button', class: 'btn btn-small', text: `Screenshot ${x.step > 0 ? `after step ${x.step}` : 'before step 1'} (.jpg)`, disabled: !stored.reviewed, on: { click: () => dlShot(x) } })),
        shots.length > 1 ? h('button', { type: 'button', class: 'btn btn-small', text: 'All screenshots', disabled: !stored.reviewed, on: { click: async () => { for (const x of shots) await dlShot(x); } } }) : null)) : null);
}
