// GEN-13 Run history drawer on the Results tab: list (name, date, model, cases, review score, cost), Open (with a
// confirmation), Rename, Delete, Compare two. Owner decision 31: the current run is always saved, so opening another
// run loses nothing. Drafts (rename text, compare picks) live in module state so re-renders keep them.
import { formatUsd } from '../../../background/llm/usage.js';
import { h, setChildren, field, select, message, confirmDialog, announce } from '../../lib/ui.js';
import { sendMessage, state } from '../../lib/store.js';

const ui = { open: false, runs: [], currentId: null, loaded: false, renaming: '', renameText: '', a: '', b: '', diff: null, msg: '' };
let root = null;

function label(r) {
  if (r.name) return r.name;
  const what = r.context && (r.context.objectApiName || r.context.pageType);
  return `${what || 'Run'}, ${new Date(r.createdAt).toLocaleString()}`;
}

async function load() {
  const res = await sendMessage({ type: 'hist:list' });
  ui.runs = res.ok ? res.runs : [];
  ui.currentId = res.ok ? res.currentId : null;
  ui.loaded = true;
  if (!res.ok) ui.msg = res.error || 'The history could not be read.';
  draw();
}

/** Mount (or re-mount after a Results re-render) the drawer into a container. */
export function historySection(container) {
  root = container;
  draw();
  if (ui.open) load();
}

/** Called when the results change: the list shows the latest state of the current run. */
export function refreshHistory() {
  if (ui.open) setTimeout(load, 400); // after the worker's debounced sync
}

function draw() {
  if (!root) return;
  const summary = h('summary', {}, h('h2', { text: 'Run history', class: 'inline', style: 'display:inline' }));
  const det = h('details', { class: 'history', open: ui.open }, summary);
  det.addEventListener('toggle', () => { if (det.open !== ui.open) { ui.open = det.open; if (ui.open) load(); } });
  if (ui.open) det.appendChild(body());
  setChildren(root, det);
}

function body() {
  if (!ui.loaded) return h('p', { class: 'hint', text: 'Loading…' });
  const list = ui.runs;
  const opts = [{ value: '', label: 'Choose a run' }, ...list.map((r) => ({ value: r.id, label: label(r) }))];
  return h('div', { style: 'margin-top:8px' },
    h('p', { class: 'hint', text: 'The last 20 runs, newest first. Each keeps its latest state, its original output and its review. The current run is saved as you work.' }),
    ui.msg ? message('info', ui.msg) : null,
    list.length ? h('ul', { class: 'lib-list', 'aria-label': 'Saved runs' }, list.map(item)) : h('p', { class: 'hint', text: 'No runs yet.' }),
    list.length > 1 ? h('fieldset', {}, h('legend', { text: 'Compare two runs' }),
      h('div', { class: 'grid-2' },
        field('First run', select(opts, ui.a, (v) => { ui.a = v; ui.diff = null; draw(); })),
        field('Second run', select(opts, ui.b, (v) => { ui.b = v; ui.diff = null; draw(); }))),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Compare', disabled: !ui.a || !ui.b || ui.a === ui.b, on: { click: compare } }),
      ui.diff ? diffView(ui.diff) : null) : null);
}

function item(r) {
  const current = r.id === ui.currentId;
  const rename = ui.renaming === r.id;
  const score = r.overallScore != null ? `, review ${r.overallScore} / 5` : '';
  return h('li', { class: `hist-item${current ? ' current' : ''}`, 'aria-label': label(r) },
    h('strong', { text: label(r) }), current ? h('span', { class: 'tag', text: 'current' }) : null,
    h('div', { class: 'hint', text: `${r.caseCount} case${r.caseCount === 1 ? '' : 's'}${r.originalCount != null && r.originalCount !== r.caseCount ? ` (${r.originalCount} generated)` : ''}${score}; ${r.model}; ${r.calls} call${r.calls === 1 ? '' : 's'}${r.tokens != null ? `, ${r.tokens.toLocaleString('en-US')} tokens` : ''}; cost ${formatUsd(r.costUsd)}${r.edits ? `; ${r.edits} change${r.edits === 1 ? '' : 's'}` : ''}; updated ${new Date(r.updatedAt).toLocaleString()}` }),
    rename ? h('div', { class: 'row' },
      field('New name', h('input', { type: 'text', value: ui.renameText, maxlength: '120', on: { input: (e) => { ui.renameText = e.target.value; } } })),
      h('button', { type: 'button', class: 'btn btn-small btn-primary', text: 'Save name', on: { click: async () => {
        const res = await sendMessage({ type: 'hist:rename', id: r.id, name: ui.renameText });
        ui.renaming = '';
        ui.msg = res.ok ? 'Run renamed.' : res.error;
        announce(ui.msg);
        await load();
      } } }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Cancel', on: { click: () => { ui.renaming = ''; draw(); } } })) : null,
    h('div', { class: 'row' },
      current ? null : h('button', { type: 'button', class: 'btn btn-small', text: 'Open', 'aria-label': `Open ${label(r)}`, on: { click: () => open(r) } }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Rename', 'aria-label': `Rename ${label(r)}`, on: { click: () => { ui.renaming = r.id; ui.renameText = r.name || label(r); draw(); } } }),
      h('button', { type: 'button', class: 'btn btn-small btn-danger', text: 'Delete', 'aria-label': `Delete ${label(r)}`, on: { click: () => remove(r, current) } })));
}

async function open(r) {
  const ok = await confirmDialog(`Open ${label(r)}?`, 'It becomes the current results. The run you have open now stays in the history with every change, so nothing is lost.', 'Open run');
  if (!ok) return;
  const res = await sendMessage({ type: 'hist:open', id: r.id });
  ui.msg = res.ok ? `${label(r)} opened.` : res.error;
  announce(ui.msg);
  await load();
}

async function remove(r, current) {
  const ok = await confirmDialog(`Delete ${label(r)}?`, current
    ? 'This is the current run. Deleting it also clears the Results tab. This cannot be undone.'
    : 'The run is removed from the history. This cannot be undone.', 'Delete', true);
  if (!ok) return;
  const res = await sendMessage({ type: 'hist:delete', id: r.id });
  if (ui.a === r.id) ui.a = '';
  if (ui.b === r.id) ui.b = '';
  ui.diff = null;
  ui.msg = res.ok ? 'Run deleted.' : res.error;
  announce(ui.msg);
  await load();
}

async function compare() {
  // Owner decision 11: titles are shown with original values when the panel shows them.
  const res = await sendMessage({ type: 'hist:compare', a: ui.a, b: ui.b, unmask: state.settings.results.showOriginal !== false });
  ui.diff = res.ok ? res : null;
  ui.msg = res.ok ? '' : res.error;
  draw();
  if (res.ok) {
    const d = res.diff;
    announce(`${d.added.length} added, ${d.removed.length} removed, ${d.changed.length} titles changed.`);
  }
}

function diffView(res) {
  const d = res.diff;
  const show = (title, rows, fmt) => h('div', {}, h('h4', { text: `${title} (${rows.length})` }),
    rows.length ? h('ul', {}, rows.map((x) => h('li', { text: fmt(x) }))) : h('p', { class: 'hint', text: 'None.' }));
  return h('div', { role: 'region', 'aria-label': 'Run comparison', style: 'margin-top:8px' },
    h('p', { role: 'status', text: `From ${label(res.a)} to ${label(res.b)}: ${d.added.length} added, ${d.removed.length} removed, ${d.changed.length} title${d.changed.length === 1 ? '' : 's'} changed, ${d.contentChanged.length} other change${d.contentChanged.length === 1 ? '' : 's'}, ${d.same} the same.` }),
    show('Added', d.added, (x) => `${x.id}: ${x.title}`),
    show('Removed', d.removed, (x) => `${x.id}: ${x.title}`),
    show('Title changed', d.changed, (x) => `${x.id}: "${x.before}" to "${x.after}"`),
    show('Content changed, same title', d.contentChanged, (x) => `${x.id}: ${x.title}`));
}

