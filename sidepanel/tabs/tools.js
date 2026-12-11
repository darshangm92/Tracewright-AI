// Tools tab (section 5.2): TOOL-02 bug report, TOOL-01 data setup and TOOL-03 model comparison (each in
// `sidepanel/tabs/tools/`), and the TOOL-04 prompt pack editor: edit, reset to default, add custom packs, import and
// export as `.md`. Owner decision 26: the evidence clause is shown read-only under every pack and is never part of the
// edited text.
import {
  effectivePacks, PACK_EVIDENCE_CLAUSE, PACK_BODY_MAX, CUSTOM_PACKS_MAX, packProblem, customPackId, packsToMarkdown,
  packsFromMarkdown, stripClause,
} from '../../background/prompts/packs/index.js';
import { exportFilename } from '../../shared/exporters/filenames.js';
import { h, setChildren, field, message, announce, confirmDialog, downloadText } from '../lib/ui.js';
import { state, saveSettings } from '../lib/store.js';
import * as bugTool from './tools/bugreport.js';
import * as dataTool from './tools/datasetup.js';
import * as compareTool from './tools/compare.js';

export const id = 'tools';
export const label = 'Tools';

const els = {};
let key = '';
let note = { kind: '', text: '' };
const openPacks = new Set();

export function mount(container) {
  els.bug = h('div', { class: 'section tool', id: 'tool-bug' });
  els.data = h('div', { class: 'section tool', id: 'tool-data' });
  els.compare = h('div', { class: 'section tool', id: 'tool-compare' });
  els.root = h('div', { id: 'tool-packs' });
  setChildren(container, els.bug, els.data, els.compare, els.root);
  bugTool.mount(els.bug);
  dataTool.mount(els.data);
  compareTool.mount(els.compare);
  render();
}

export function update(changed) {
  bugTool.update(changed);
  dataTool.update(changed);
  compareTool.update(changed);
  if (changed.has('settings')) render();
}

function packsSettings() {
  const p = state.settings.packs || {};
  return { selected: p.selected || [], overrides: p.overrides || {}, custom: p.custom || [] };
}

function setNote(kind, text) {
  note = { kind, text };
  announce(text);
  key = '';
  render();
}

function render() {
  const ps = packsSettings();
  const k = JSON.stringify([ps.overrides, ps.custom, note]);
  if (k === key) return;
  key = k;
  const packs = effectivePacks(ps.overrides, ps.custom);
  setChildren(els.root,
    h('div', { class: 'section' },
      h('h2', { text: 'Prompt packs' }),
      h('p', { class: 'hint', text: `Edit the focus areas of each pack, or add your own. Every pack ends with the evidence clause below; it is added automatically and cannot be removed. A pack holds at most 1,500 characters with the clause (${PACK_BODY_MAX} for your text).` }),
      h('blockquote', { class: 'clause', id: 'evidence-clause' }, PACK_EVIDENCE_CLAUSE),
      note.text ? message(note.kind || 'info', note.text) : null,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-small', text: 'Export all packs (.md)', on: { click: () => exportPacks(packs) } }),
        h('label', { class: 'btn btn-small file-btn' }, 'Import packs (.md)',
          h('input', { type: 'file', accept: '.md,text/markdown,text/plain', class: 'visually-hidden', 'aria-label': 'Import packs (.md)', on: { change: importPacks } })))),
    h('div', { class: 'section' }, packs.map((p) => packEditor(p))),
    addSection(ps));
}

/** TOOL-04 One pack: editable text with a counter, the read-only clause, Save, Reset or Delete, Export. */
function packEditor(p) {
  const counter = h('span', { class: 'hint', 'aria-live': 'polite' });
  const area = h('textarea', { rows: 10, value: p.body, maxlength: PACK_BODY_MAX, 'aria-describedby': 'evidence-clause' });
  const count = () => { counter.textContent = `${area.value.length + PACK_EVIDENCE_CLAUSE.length + 1} of 1,500 characters with the clause`; };
  area.addEventListener('input', count);
  count();
  const save = async () => {
    const why = packProblem(p.name, area.value);
    if (why) { setNote('error', `${p.name}: ${why}`); return; }
    const ps = packsSettings();
    if (p.builtIn) await saveSettings({ packs: { overrides: { ...ps.overrides, [p.id]: { text: stripClause(area.value) } } } });
    else await saveSettings({ packs: { custom: ps.custom.map((c) => (c.id === p.id ? { ...c, body: stripClause(area.value) } : c)) } });
    setNote('ok', `Saved "${p.name}".`);
  };
  const reset = async () => {
    const ps = packsSettings();
    const next = { ...ps.overrides };
    delete next[p.id];
    await saveSettings({ packs: { overrides: next } });
    setNote('ok', `"${p.name}" is back to the built-in text.`);
  };
  const remove = async () => {
    if (!await confirmDialog('Delete this pack?', `"${p.name}" is removed. Recordings and results are not affected.`, 'Delete', true)) return;
    const ps = packsSettings();
    await saveSettings({ packs: { custom: ps.custom.filter((c) => c.id !== p.id), selected: ps.selected.filter((s) => s !== p.id) } });
    setNote('ok', `Deleted "${p.name}".`);
  };
  const d = h('details', { class: 'pack', 'data-pack': p.id, open: openPacks.has(p.id) },
    h('summary', { text: `${p.name}${p.builtIn ? (p.edited ? ' (edited)' : '') : ' (custom)'}` }),
    field(`Focus areas for ${p.name}`, area),
    counter,
    h('p', { class: 'hint', text: 'Followed by the evidence clause (always added).' }),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-primary btn-small', text: 'Save pack', on: { click: save } }),
      p.builtIn && p.edited ? h('button', { type: 'button', class: 'btn btn-small', text: 'Reset to default', on: { click: reset } }) : null,
      !p.builtIn ? h('button', { type: 'button', class: 'btn btn-small btn-danger', text: 'Delete pack', on: { click: remove } }) : null,
      h('button', { type: 'button', class: 'btn btn-small', text: 'Export (.md)', on: { click: () => exportPacks([p]) } })));
  d.addEventListener('toggle', () => { if (d.open) openPacks.add(p.id); else openPacks.delete(p.id); });
  return d;
}

function addSection(ps) {
  const name = h('input', { type: 'text', maxlength: 60, placeholder: 'e.g. Discount approvals' });
  const body = h('textarea', { rows: 6, maxlength: PACK_BODY_MAX, placeholder: 'Team pack focus areas.\nFocus on:\n- ...\nVerify:\n- ...\nExpected results must include:\n- ...' });
  const add = async () => {
    const why = packProblem(name.value, body.value);
    if (why) { setNote('error', why); return; }
    if (ps.custom.length >= CUSTOM_PACKS_MAX) { setNote('error', `At most ${CUSTOM_PACKS_MAX} custom packs.`); return; }
    const all = effectivePacks(ps.overrides, ps.custom);
    if (all.some((p) => p.name.toLowerCase() === name.value.trim().toLowerCase())) { setNote('error', 'A pack with that name exists. Choose another name.'); return; }
    const pack = { id: customPackId(name.value, new Set(all.map((p) => p.id))), name: name.value.trim(), body: stripClause(body.value) };
    await saveSettings({ packs: { custom: [...ps.custom, pack] } });
    openPacks.add(pack.id);
    setNote('ok', `Added "${pack.name}". Select it on the Context tab.`);
  };
  return h('div', { class: 'section' },
    h('h2', { text: 'Add a custom pack' }),
    field('Pack name', name),
    field('Focus areas', body, 'The evidence clause is added automatically.'),
    h('button', { type: 'button', class: 'btn', text: 'Add pack', on: { click: add } }));
}

/** TOOL-04 / EXP-11 Export packs as `.md` (without the clause: it is added everywhere). */
function exportPacks(packs) {
  downloadText(exportFilename('prompt-packs', packs.length === 1 ? packs[0].name : 'all', 'md'), packsToMarkdown(packs), 'text/markdown');
}

/** TOOL-04 Import packs from `.md`. A name that exists asks before replacing; a built-in name edits that pack. */
async function importPacks(e) {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  if (f.size > 200000) { setNote('error', 'The file is larger than 200 KB.'); return; }
  const { packs, problems } = packsFromMarkdown(await f.text());
  const ps = packsSettings();
  const overrides = { ...ps.overrides };
  let custom = ps.custom.slice();
  let added = 0;
  let replaced = 0;
  for (const p of packs) {
    const all = effectivePacks(overrides, custom);
    const same = all.find((x) => x.name.toLowerCase() === p.name.toLowerCase());
    if (same) {
      if (!await confirmDialog('Replace this pack?', `A pack named "${same.name}" exists. Replace its text with the imported one?`, 'Replace')) continue;
      if (same.builtIn) overrides[same.id] = { text: p.body };
      else custom = custom.map((c) => (c.id === same.id ? { ...c, body: p.body } : c));
      replaced++;
    } else {
      if (custom.length >= CUSTOM_PACKS_MAX) { problems.push(`"${p.name}": at most ${CUSTOM_PACKS_MAX} custom packs.`); continue; }
      custom.push({ id: customPackId(p.name, new Set(all.map((x) => x.id))), name: p.name.slice(0, 60), body: p.body });
      added++;
    }
  }
  await saveSettings({ packs: { overrides, custom } });
  const parts = [`Imported ${added} new pack${added === 1 ? '' : 's'}${replaced ? `, replaced ${replaced}` : ''}.`];
  if (problems.length) parts.push(`Not imported: ${problems.join(' ')}`);
  setNote(problems.length ? 'warning' : 'ok', parts.join(' '));
}
