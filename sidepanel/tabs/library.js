// REC-08 Recordings library drawer, part of the Record tab: save, open, rename, duplicate, delete, combine, import,
// and EXP-10 exports (`.md`, `.json`) that follow "Keep masked in exports" (owner decision 22).
import { RECORDING_IMPORT_MAX } from '../../shared/constants.js';
import { masking } from '../../shared/dual.js';
import { recordingToJson, recordingToMarkdown } from '../../shared/recording-io.js';
import { exportFilename } from '../../shared/exporters/filenames.js';
import { h, setChildren, field, message, confirmDialog, announce, downloadText } from '../lib/ui.js';
import { state, sendMessage } from '../lib/store.js';

const els = {};
let entries = [];
let filter = '';
let note = { kind: '', text: '' };
let renaming = null;
let key = '';
// Typed name and tags survive re-renders (the list loads asynchronously); reset when another recording is current.
let draft = { for: '', name: '', tags: '' };

/** REC-08 Mount the drawer into a container of the Record tab. */
export function mountLibrary(container) {
  els.root = h('details', { class: 'section library', id: 'library' });
  els.body = h('div');
  els.root.append(h('summary', {}, h('h2', { class: 'inline', text: 'Recordings library' })), els.body);
  els.root.addEventListener('toggle', () => { if (els.root.open) refresh(); });
  container.append(els.root);
  render();
}

export function updateLibrary(changed) {
  if (changed.has('recording') || changed.has('settings')) render();
}

let loaded = false;
const listeners = new Set();
/** UX-06 Called after the saved list changed (the Record tab's empty state lists the latest three). */
export function onEntries(fn) { listeners.add(fn); }

/** REC-08 Reload the list from IndexedDB (the worker owns it). */
export async function refresh() {
  const res = await sendMessage({ type: 'lib:list' });
  entries = res.ok ? res.entries : [];
  loaded = true;
  if (!res.ok) note = { kind: 'error', text: res.error };
  key = '';
  render();
  for (const fn of listeners) fn();
}

/** UX-06 Load the saved list once (the empty state needs it before the drawer is opened). */
export async function ensureEntries() {
  if (!loaded) await refresh();
}

/** UX-06 The most recently saved recordings, newest first. */
export function recentEntries(n = 3) {
  return [...entries].sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0)).slice(0, n);
}

/** UX-06 Open the library drawer and move focus into it. */
export async function openDrawer() {
  els.root.open = true;
  await refresh();
  const s = els.root.querySelector('summary');
  if (s) s.focus();
}

function unsaved(r) {
  return !!r && r.events.length > 0 && (!r.savedAt || (r.changedAt || 0) > r.savedAt);
}

function render() {
  if (!els.body) return;
  const r = state.recording;
  const k = JSON.stringify([entries, filter, note, renaming, r && [r.id, r.name, r.tags, r.libraryId, r.savedAt, r.changedAt, r.active, r.events.length],
    state.settings.results.keepMaskedInExports]);
  if (k === key) return;
  key = k;
  setChildren(els.body,
    note.text ? message(note.kind || 'info', note.text) : null,
    currentSection(r),
    combineSection(),
    listSection(),
    importSection());
}

function setNote(kind, text) {
  note = { kind, text };
  announce(text);
}

function currentSection(r) {
  if (!r || !r.events.length) return h('p', { class: 'hint', text: 'Record a flow, then save it here to reuse it later.' });
  const draftKey = `${r.id}|${r.name || ''}|${(r.tags || []).join(',')}`;
  if (draft.for !== draftKey) draft = { for: draftKey, name: r.name || '', tags: (r.tags || []).join(', ') };
  // Decision 57: data-keep keeps focus and caret when the list arrives or settings change while the user types.
  const name = h('input', { type: 'text', value: draft.name, maxlength: 120, placeholder: 'e.g. Quote discount approval', 'data-keep': 'lib-name', on: { input: (e) => { draft.name = e.target.value; } } });
  const tags = h('input', { type: 'text', value: draft.tags, placeholder: 'comma separated', 'data-keep': 'lib-tags', on: { input: (e) => { draft.tags = e.target.value; } } });
  const save = async (asNew) => {
    const res = await sendMessage({ type: 'lib:save', name: name.value, tags: tags.value, asNew });
    setNote(res.ok ? 'ok' : 'error', res.ok ? `Saved "${res.name}" to the library.` : res.error);
    await refresh();
  };
  const status = r.active ? 'Recording. Stop to save.' : r.libraryId ? (unsaved(r) ? 'Unsaved changes since the last save.' : 'Saved in the library.') : 'Not saved yet.';
  return h('div', { class: 'lib-current' },
    h('h3', { text: 'Current recording' }),
    h('p', { class: 'hint', role: 'status', text: status }),
    field('Name', name),
    field('Tags', tags),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-primary', text: r.libraryId ? 'Save' : 'Save to library', disabled: r.active, on: { click: () => save(false) } }),
      r.libraryId ? h('button', { type: 'button', class: 'btn', text: 'Save as new', disabled: r.active, on: { click: () => save(true) } }) : null,
      h('button', { type: 'button', class: 'btn', text: 'Export .md', on: { click: () => exportRecording(r, 'md') } }),
      h('button', { type: 'button', class: 'btn', text: 'Export .json', on: { click: () => exportRecording(r, 'json') } })),
    h('p', { class: 'hint', text: exportHint() }));
}

function exportHint() {
  return state.settings.results.keepMaskedInExports
    ? 'Exports are masked ("Keep masked in exports" on the Results tab). A masked .json re-imports with placeholders.'
    : 'Exports hold original values ("Keep masked in exports" is off on the Results tab).';
}

/** EXP-10 / EXP-11 / owner decision 22 Download a recording as `.md` or `.json`. */
function exportRecording(rec, ext) {
  const masker = state.settings.results.keepMaskedInExports ? masking.createMasker({ detectors: state.settings.masking.detectors }) : null;
  const snaps = rec.snapshots || [];
  const ctx = (rec.contextOverride && rec.contextOverride.objectApiName) || (snaps.length && snaps[snaps.length - 1].context && snaps[snaps.length - 1].context.objectApiName) || rec.name || '';
  const name = exportFilename('recording', ctx, ext);
  if (ext === 'json') downloadText(name, recordingToJson(rec, { masker }), 'application/json');
  else downloadText(name, recordingToMarkdown(rec, { masker }), 'text/markdown');
}

function combineSection() {
  if (entries.length < 2) return null;
  const opts = (sel) => entries.map((e) => h('option', { value: e.id, text: `${e.name} (${e.steps} steps)`, selected: e.id === sel }));
  const a = h('select', {}, opts(entries[0].id));
  const b = h('select', {}, opts(entries[1].id));
  const go = async () => {
    const res = await sendMessage({ type: 'lib:combine', a: a.value, b: b.value });
    setNote(res.ok ? (res.warnings && res.warnings.length ? 'warning' : 'ok') : 'error',
      res.ok ? `Combined into "${res.name}".${res.warnings && res.warnings.length ? ' ' + res.warnings.join(' ') : ''} Open it to generate from the whole journey.` : res.error);
    await refresh();
  };
  return h('details', { class: 'lib-combine' },
    h('summary', { text: 'Combine two recordings' }),
    h('p', { class: 'hint', text: 'The steps of the second follow the first, as one journey. The result is saved as a new recording.' }),
    field('First', a), field('Then', b),
    h('button', { type: 'button', class: 'btn', text: 'Combine', on: { click: go } }));
}

function listSection() {
  const search = h('input', { type: 'search', value: filter, placeholder: 'Name, tag, host or object', on: { input: (e) => { filter = e.target.value; key = ''; render(); const s = els.body.querySelector('input[type=search]'); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } } } });
  const q = filter.trim().toLowerCase();
  const shown = entries.filter((e) => !q || [e.name, e.host, e.object, ...(e.tags || [])].some((x) => String(x || '').toLowerCase().includes(q)));
  return h('div', {},
    h('h3', { text: `Saved recordings (${entries.length})` }),
    entries.length ? field('Search', search) : h('p', { class: 'hint', text: 'No saved recordings yet.' }),
    h('ul', { class: 'lib-list', 'aria-label': 'Saved recordings' }, shown.map(entryItem)));
}

function entryItem(e) {
  const meta = [e.orgType, e.host, e.object, `${e.steps} steps`, new Date(e.savedAt).toLocaleString()].filter(Boolean).join(' · ');
  if (renaming === e.id) {
    const name = h('input', { type: 'text', value: e.name, maxlength: 120 });
    const tags = h('input', { type: 'text', value: (e.tags || []).join(', ') });
    const done = async (saveIt) => {
      if (saveIt) {
        const res = await sendMessage({ type: 'lib:rename', id: e.id, name: name.value, tags: tags.value });
        setNote(res.ok ? 'ok' : 'error', res.ok ? 'Renamed.' : res.error);
      }
      renaming = null;
      await refresh();
    };
    return h('li', { class: 'lib-item' }, field('Name', name), field('Tags', tags),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-primary btn-small', text: 'Save', on: { click: () => done(true) } }),
        h('button', { type: 'button', class: 'btn btn-small', text: 'Cancel', on: { click: () => done(false) } })));
  }
  const act = (label, fn, cls = '') => h('button', { type: 'button', class: `btn btn-small ${cls}`, text: label, 'aria-label': `${label} ${e.name}`, on: { click: fn } });
  return h('li', { class: 'lib-item' },
    h('strong', { text: e.name }),
    (e.tags || []).length ? h('span', {}, ' ', e.tags.map((t) => h('span', { class: 'tag', text: t }))) : null,
    h('div', { class: 'hint', text: meta }),
    h('div', { class: 'row' },
      act('Open', () => openEntry(e), 'btn-primary'),
      act('Rename', () => { renaming = e.id; key = ''; render(); }),
      act('Duplicate', async () => { const res = await sendMessage({ type: 'lib:duplicate', id: e.id }); setNote(res.ok ? 'ok' : 'error', res.ok ? 'Duplicated.' : res.error); await refresh(); }),
      act('Export .md', () => exportSaved(e.id, 'md')),
      act('Export .json', () => exportSaved(e.id, 'json')),
      act('Delete', () => deleteEntry(e), 'btn-danger')));
}

/** REC-08 / owner decision 21 Open: the saved recording becomes the current one. UX-06 opens from the empty state. */
export async function openEntry(e) {
  const r = state.recording;
  if (r && r.active) { setNote('error', 'Stop recording first, then open a saved recording.'); key = ''; render(); return; }
  if (unsaved(r)) {
    const ok = await confirmDialog('Replace the current recording?', `The current recording (${r.events.length} steps) has unsaved changes. Opening "${e.name}" replaces it.`, 'Open');
    if (!ok) return;
  }
  const res = await sendMessage({ type: 'lib:open', id: e.id });
  setNote(res.ok ? 'ok' : 'error', res.ok ? `Opened "${e.name}". Its story and running user are on the Context tab.` : res.error);
  key = '';
  render();
  if (res.ok) openedHook();
  return res;
}

let openedHook = () => {};
/** UX-06 / owner decision 64 Where focus goes after a recording was opened or imported (the Record tab sets it). */
export function onOpened(fn) { openedHook = fn; }

/**
 * REC-08 / UX-06 / owner decision 64 Import a `.json` recording: add it to the library and open it as the current
 * recording, after the unsaved-recording confirmation. Cancel, a running recording or a file that does not validate
 * leave the current recording as it was, and nothing is imported. `returnFocus` gets focus back after a cancel or an
 * error.
 * @param {File} file
 * @param {() => (HTMLElement|null)} returnFocus finds the control to focus again (lists are rebuilt meanwhile)
 * @returns {Promise<{ok:boolean, error?:string, cancelled?:boolean}>}
 */
export async function importFile(file, returnFocus) {
  const back = () => { const el = returnFocus && returnFocus(); if (el) el.focus(); };
  const fail = (text) => { setNote('error', text); key = ''; render(); back(); return { ok: false, error: text }; };
  if (file.size > RECORDING_IMPORT_MAX) return fail('The file is larger than 10 MB.');
  const r = state.recording;
  if (r && r.active) return fail('Stop recording first, then import a recording.');
  if (unsaved(r)) {
    const ok = await confirmDialog('Replace the current recording?', `The current recording (${r.events.length} steps) has unsaved changes. Importing "${file.name}" opens it in its place.`, 'Import and open');
    if (!ok) { announce('Import cancelled. The current recording is unchanged.'); back(); return { ok: false, cancelled: true }; }
  }
  const res = await sendMessage({ type: 'lib:importOpen', text: await file.text() });
  if (!res.ok) { await refresh(); return fail(res.error || 'The recording could not be imported.'); }
  setNote(res.warnings.length ? 'warning' : 'ok', `Imported and opened "${res.name}"${res.valuesMasked ? ' (its values are masked)' : ''}.${res.warnings.length ? ' ' + res.warnings.join(' ') : ''}`);
  await refresh();
  openedHook();
  return { ok: true };
}

async function exportSaved(id, ext) {
  const res = await sendMessage({ type: 'lib:get', id });
  if (!res.ok) { setNote('error', res.error); key = ''; render(); return; }
  exportRecording(res.recording, ext);
}

async function deleteEntry(e) {
  const ok = await confirmDialog('Delete this recording?', `"${e.name}" is removed from the library. The current recording is not affected.`, 'Delete', true);
  if (!ok) return;
  const res = await sendMessage({ type: 'lib:delete', id: e.id });
  setNote(res.ok ? 'ok' : 'error', res.ok ? `Deleted "${e.name}".` : res.error);
  await refresh();
}

function importSection() {
  const input = h('input', { type: 'file', accept: '.json,application/json', on: { change: async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (file) await importFile(file, () => els.body.querySelector('input[type=file]'));
  } } });
  return h('div', {}, h('h3', { text: 'Import' }), field('Recording file (.json)', input, 'A file exported from this library. It is added to the library and opened as the current recording.'));
}
