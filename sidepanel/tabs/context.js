// Context tab (section 5.2): SF-04 detected context with user corrections, SF-05 snapshot, GEN-10 user story, SF-10
// running user, SF-08 field metadata, SF-09 prompt packs.
import { generationContext, recordingObjects } from '../../background/generate-input.js';
import { parseStory, STORY_MAX } from '../../shared/criteria.js';
import { selectFields, observedFields, isRequired, METADATA_FILE_MAX, RULES_TEXT_MAX } from '../../shared/metadata.js';
import { RUNNING_USER_MAX } from '../../shared/constants.js';
import { effectivePacks } from '../../background/prompts/packs/index.js';
import { h, setChildren, field, message, emptyState, announce, debounce } from '../lib/ui.js';
import { state, sendMessage, saveSettings, refreshMetadata } from '../lib/store.js';

export const id = 'context';
export const label = 'Context';

const els = {};
let formKey = '';
let packsKey = '';
let note = '';

const PAGE_TYPES = ['record-view', 'record-edit', 'related-list', 'list-view', 'new-record', 'object-home', 'custom-tab', 'home', 'setup', 'visualforce', 'cpq-line-editor', 'other'];
const EDITABLE = [
  ['objectApiName', 'Object API name', 'e.g. Opportunity or SBQQ__Quote__c'],
  ['recordId', 'Record id', '15 or 18 characters'],
  ['recordName', 'Record name', ''],
  ['appName', 'App', ''],
  ['activeTab', 'Active record tab', ''],
  ['pathCurrent', 'Path stage', ''],
];

export function mount(container) {
  els.detected = h('div', { class: 'section' });
  els.snapshot = h('div', { class: 'section' });
  els.packs = h('div', { class: 'section' });
  els.story = h('div', { class: 'section', id: 'story-section' });
  els.user = h('div', { class: 'section', id: 'running-user-section' });
  els.meta = h('div', { class: 'section', id: 'metadata-section' });
  setChildren(container, els.detected, els.story, els.user, els.meta, els.snapshot, els.packs);
  render();
}

export function update(changed) {
  if (changed.has('recording') || changed.has('settings') || changed.has('metadata')) render();
}

function render() {
  renderStory();
  renderRunningUser();
  renderMetadata();
  renderDetected();
  renderSnapshot();
  renderPacks();
}

function renderDetected() {
  const r = state.recording;
  const snaps = r ? r.snapshots : [];
  const key = JSON.stringify([r && r.id, snaps.length, snaps.length && snaps[snaps.length - 1].takenAt, r && r.contextOverride, note]);
  if (key === formKey) return;
  formKey = key;
  if (!r) {
    setChildren(els.detected, h('h2', { text: 'Salesforce context' }), emptyState('No context yet', 'Record a flow first. The page context is captured while you record.'));
    return;
  }
  const ctx = generationContext(r) || {};
  const override = r.contextOverride || {};
  const inputs = {};
  const rows = EDITABLE.map(([k, lab, hint]) => {
    inputs[k] = h('input', { type: 'text', value: ctx[k] || '', 'data-key': k });
    return field(lab + (override[k] != null ? ' (corrected)' : ''), inputs[k], hint);
  });
  inputs.pageType = h('select', {}, PAGE_TYPES.map((p) => h('option', { value: p, text: p, selected: p === (ctx.pageType || 'other') })));

  const save = async () => {
    const detected = { ...generationContext({ ...r, contextOverride: null }) };
    const next = {};
    for (const k of [...EDITABLE.map((e) => e[0]), 'pageType']) {
      const v = inputs[k].value.trim();
      if (v !== (detected[k] || '')) next[k] = v;
    }
    if (next.recordId) next.keyPrefix = next.recordId.slice(0, 3);
    if (override.product) next.product = override.product; // SF-07 product choice is saved on its own
    const res = await sendMessage({ type: 'rec:context', override: next });
    note = res.ok ? 'Corrections saved. They are used for the next generation.' : res.error;
    formKey = '';
    renderDetected();
    announce(note);
  };
  const reset = async () => {
    await sendMessage({ type: 'rec:context', override: {} });
    note = 'Corrections removed.';
    formKey = '';
    renderDetected();
  };
  const refresh = async () => {
    const res = await sendMessage({ type: 'rec:snapshot' });
    note = res.ok ? 'Snapshot refreshed.' : res.error;
    formKey = '';
    renderDetected();
  };

  setChildren(els.detected,
    h('div', { class: 'row spread' },
      h('h2', { text: 'Salesforce context' }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Refresh snapshot', on: { click: refresh }, disabled: !r.active, title: r.active ? '' : 'Available while recording' })),
    h('dl', { class: 'kv' },
      kv('Org type', ctx.orgType), kv('Host', r.org.host), kv('Record id prefix', ctx.keyPrefix), kv('UI language', ctx.lang),
      kv('Quick actions', (ctx.quickActions || []).join(', ')), kv('Related lists', (ctx.relatedLists || []).join(', ')),
      kv('Path stages', (ctx.pathStages || []).join(' > '))),
    productControl(r, override),
    h('h3', { text: 'Correct the context', style: 'margin-top:12px' }),
    h('p', { class: 'hint', text: 'Fix anything detected wrongly. Corrections are sent to the model instead of the detected values.' }),
    field('Page type', inputs.pageType),
    rows,
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-primary', text: 'Save corrections', on: { click: save } }),
      Object.keys(override).length ? h('button', { type: 'button', class: 'btn', text: 'Use detected values', on: { click: reset } }) : null),
    note ? h('p', { class: 'hint', role: 'status', text: note, style: 'margin-top:6px' }) : null);
}

const PRODUCTS = [
  { value: '', label: 'Detect automatically' },
  { value: 'core', label: 'Core Lightning (no CPQ or Revenue Cloud)' },
  { value: 'cpq', label: 'Salesforce CPQ' },
  { value: 'revenue-cloud', label: 'Revenue Cloud Advanced' },
];
const PRODUCT_NAMES = { cpq: 'CPQ', 'revenue-cloud': 'Revenue Cloud' };
const PRODUCT_PACKS = { cpq: 'the CPQ packs', 'revenue-cloud': 'the Revenue Cloud Advanced pack' };

/** SF-06 / SF-07 Product tag: detected from the recording, overridable here (saved at once). */
function productControl(r, override) {
  const detected = (generationContext({ ...r, contextOverride: null }) || {}).product || '';
  const sel = h('select', {
    on: { change: async (e) => {
      const next = { ...(r.contextOverride || {}) };
      if (e.target.value) next.product = e.target.value; else delete next.product;
      const res = await sendMessage({ type: 'rec:context', override: next });
      note = res.ok ? 'Product saved.' : res.error;
      announce(note);
    } },
  }, PRODUCTS.map((p) => h('option', { value: p.value, text: p.label, selected: (override.product || '') === p.value })));
  const effective = override.product === 'core' ? '' : override.product || detected;
  return h('div', { style: 'margin-top:12px' },
    field('Product', sel, `Detected: ${PRODUCT_NAMES[detected] || 'Core Lightning'}.`),
    effective && PRODUCT_PACKS[effective] ? h('p', { class: 'hint', text: `Consider selecting ${PRODUCT_PACKS[effective]} under Prompt packs.` }) : null);
}

function kv(k, v) {
  if (!v) return null;
  return [h('dt', { text: k }), h('dd', { text: String(v) })];
}

function renderSnapshot() {
  const r = state.recording;
  const snaps = r ? r.snapshots : [];
  if (!snaps.length) {
    setChildren(els.snapshot, h('h2', { text: 'Page snapshot' }), h('p', { class: 'hint', text: 'Captured automatically after each page load while recording.' }));
    return;
  }
  const s = snaps[snaps.length - 1];
  setChildren(els.snapshot,
    h('h2', { text: `Page snapshot (${snaps.length} page${snaps.length > 1 ? 's' : ''})` }),
    h('p', { class: 'hint', text: `Latest: ${s.title || s.url}. ${s.fields.length} fields, ${s.buttons.length} buttons, ${s.links.length} links. Taken in ${s.durationMs} ms.` }),
    s.fields.length ? h('details', {},
      h('summary', { text: 'Fields' }),
      h('table', { class: 'steps-table' },
        h('thead', {}, h('tr', {}, ['Label', 'API name', 'Req.', 'Value'].map((t) => h('th', { scope: 'col', text: t })))),
        h('tbody', {}, s.fields.map((f) => h('tr', {},
          h('td', { text: f.label }), h('td', { text: f.apiName || '-' }), h('td', { text: f.required ? 'Yes' : '' }),
          h('td', { text: `${f.value || ''}${f.readOnly ? ' (read-only)' : ''}` })))))) : null,
    s.buttons.length ? h('details', {}, h('summary', { text: 'Buttons' }), h('p', { text: s.buttons.join(', ') })) : null);
}

/** SF-09 prompt packs as toggle chips. */
function renderPacks() {
  const selected = new Set(state.settings.packs.selected || []);
  const key = JSON.stringify([[...selected], (state.settings.packs.custom || []).map((c) => c.id + c.name), Object.keys(state.settings.packs.overrides || {})]);
  if (key === packsKey) return;
  packsKey = key;
  const packs = effectivePacks(state.settings.packs.overrides, state.settings.packs.custom);
  setChildren(els.packs,
    h('h2', { text: 'Prompt packs' }),
    h('p', { class: 'hint', text: 'Each selected pack adds focus areas to the instructions sent to the model.' }),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Prompt packs' },
      packs.map((p) => h('button', {
        type: 'button', class: 'chip', 'aria-pressed': String(selected.has(p.id)), text: p.name, title: p.text.slice(0, 300),
        on: {
          click: () => {
            const next = new Set(selected);
            if (next.has(p.id)) next.delete(p.id); else next.add(p.id);
            packsKey = '';
            saveSettings({ packs: { selected: [...next] } }).then(() => {
              const btn = els.packs.querySelector(`[data-pack="${p.id}"]`);
              if (btn) btn.focus();
            });
          },
        },
        'data-pack': p.id,
      }))),
    selected.size === 0 ? message('info', 'No pack selected. Generation uses only the recording and context.') : null);
}

// ------------------------------------------------------------------ GEN-10 user story and acceptance criteria

let storyKey = '';
/** GEN-10 / owner decision 21 The story is stored with the recording; criteria are parsed live. */
function renderStory() {
  const r = state.recording;
  const key = JSON.stringify([r && r.id]);
  if (key === storyKey) return;
  storyKey = key;
  if (!r) {
    setChildren(els.story, h('h2', { text: 'User story and acceptance criteria' }), h('p', { class: 'hint', text: 'Record a flow first, or open one from the library. The story is saved with the recording.' }));
    return;
  }
  const list = h('ol', { class: 'criteria', 'aria-label': 'Parsed acceptance criteria' });
  const status = h('p', { class: 'hint', role: 'status' });
  const showCriteria = (text) => {
    const p = parseStory(text);
    setChildren(list, p.criteria.map((c) => h('li', {}, h('strong', { text: c.id + ' ' }), c.text)));
    status.textContent = p.criteria.length
      ? `${p.criteria.length} criteria found.${p.truncated ? ' Only the first 50 are used.' : ''}`
      : 'No criteria found yet. Start a line with "AC1:", "Given" or a number.';
  };
  const save = debounce((text) => sendMessage({ type: 'rec:story', story: { text } }), 400);
  const area = h('textarea', {
    rows: 7, maxlength: STORY_MAX, value: (r.story && r.story.text) || '',
    placeholder: 'As a sales rep, I want ... so that ...\nAC1: Given ..., when ..., then ...\nAC2: ...',
    on: { input: (e) => { showCriteria(e.target.value); save(e.target.value); } },
  });
  showCriteria(area.value);
  setChildren(els.story,
    h('h2', { text: 'User story and acceptance criteria' }),
    field('Story and criteria', area, 'Lines starting with "AC", "Given" or a number become criteria (AC-1, AC-2). Following lines (When, Then, And) continue them. Saved with the recording.'),
    status, list);
}

// ------------------------------------------------------------------ SF-10 running user

let userKey = '';
/** SF-10 / owner decision 21 Profile, permission sets and role, stored with the recording. */
function renderRunningUser() {
  const r = state.recording;
  const key = JSON.stringify([r && r.id]);
  if (key === userKey) return;
  userKey = key;
  if (!r) {
    setChildren(els.user, h('h2', { text: 'Running user' }), h('p', { class: 'hint', text: 'Record a flow first. The running user is saved with the recording.' }));
    return;
  }
  const u = r.runningUser || {};
  const inputs = {};
  const save = debounce(() => sendMessage({ type: 'rec:runningUser', user: { profile: inputs.profile.value, permissionSets: inputs.permissionSets.value, role: inputs.role.value } }), 400);
  for (const k of ['profile', 'permissionSets', 'role']) inputs[k] = h('input', { type: 'text', value: u[k] || '', maxlength: RUNNING_USER_MAX, on: { input: save } });
  setChildren(els.user,
    h('h2', { text: 'Running user' }),
    h('p', { class: 'hint', text: 'Who ran the recorded flow. Used for "userContext" and by the Permissions & Sharing coverage type.' }),
    field('Profile', inputs.profile, 'e.g. Sales User'),
    field('Permission sets', inputs.permissionSets, 'e.g. CPQ User, Discount Approver'),
    field('Role', inputs.role, 'e.g. Sales Manager EMEA'));
}

// ------------------------------------------------------------------ SF-08 field metadata

let metaKey = '';
let metaNote = { kind: '', text: '' };
const metaFilter = {};

/** SF-08 Import describe output, choose fields (owner decision 23), paste validation and price rules. */
function renderMetadata() {
  const r = state.recording;
  const key = JSON.stringify([r && r.id, r && r.org && r.org.host, state.metadata.map((m) => [m.key, m.importedAt, m.selected]),
    metaNote, r && r.snapshots.length, r && r.contextOverride, r && r.events.length]);
  if (key === metaKey) return;
  metaKey = key;
  if (!r) {
    setChildren(els.meta, h('h2', { text: 'Field metadata' }), h('p', { class: 'hint', text: 'Record a flow first, so the org host is known.' }));
    return;
  }
  const host = r.org.host;
  const paste = h('textarea', { rows: 4, placeholder: 'Paste the output of: sf sobject describe --sobject Opportunity --target-org <alias> --json' });
  const doImport = async (text) => {
    const res = await sendMessage({ type: 'meta:import', host, text });
    metaNote = res.ok ? { kind: 'ok', text: `Imported ${res.object.label} (${res.object.name}): ${res.fields} fields.` } : { kind: 'error', text: res.error };
    announce(metaNote.text);
    await refreshMetadata();
  };
  const file = h('input', { type: 'file', accept: '.json,application/json', on: { change: async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    if (f.size > METADATA_FILE_MAX) { metaNote = { kind: 'error', text: 'The file is larger than 5 MB. Describe one object at a time.' }; metaKey = ''; renderMetadata(); return; }
    await doImport(await f.text());
  } } });
  const objects = recordingObjects(r);
  setChildren(els.meta,
    h('h2', { text: 'Field metadata' }),
    h('p', { class: 'hint', text: `For ${host}. Sent for objects in this recording: fields seen in the recording, then fields required on create, then fields you select; at most 120 per object.` }),
    metaNote.text ? message(metaNote.kind, metaNote.text) : null,
    field('Describe output (JSON)', paste),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn', text: 'Import pasted JSON', on: { click: () => doImport(paste.value) } })),
    field('Or load a file', file),
    state.metadata.map((m) => metadataEntry(m, r, objects)));
}

function metadataEntry(m, r, objects) {
  const inRecording = [...objects].some((o) => o.toLowerCase() === m.object.name.toLowerCase());
  const seen = observedFields(r, m.object.name);
  const pick = selectFields(m.fields, { observedNames: seen.names, observedLabels: seen.labels, selected: m.selected || [] });
  const reason = new Map(pick.fields.map((x) => [x.field.name, x.reason]));
  const willSend = inRecording || (m.selected && m.selected.length);
  const filterInput = h('input', { type: 'search', value: metaFilter[m.key] || '', placeholder: 'Filter fields', on: { input: (e) => { metaFilter[m.key] = e.target.value; applyFilter(); } } });
  const rows = m.fields.map((f) => {
    const why = reason.get(f.name);
    const auto = why === 'observed' || (why === 'required' && isRequired(f));
    const box = h('input', {
      type: 'checkbox', checked: auto || (m.selected || []).includes(f.name), disabled: auto, 'data-field': f.name,
      'aria-label': `Send ${f.label} (${f.name})`,
      on: { change: (e) => toggleField(m, f.name, e.target.checked) },
    });
    return h('tr', { 'data-name': `${f.name} ${f.label}`.toLowerCase() },
      h('td', {}, box),
      h('td', { text: f.label }), h('td', { text: f.name }), h('td', { text: f.type }),
      h('td', { text: why ? (why === 'selected' ? 'selected' : why) : (m.selected || []).includes(f.name) ? 'over the cap' : '' }));
  });
  const tbody = h('tbody', {}, rows);
  function applyFilter() {
    const q = (metaFilter[m.key] || '').trim().toLowerCase();
    for (const tr of tbody.children) tr.hidden = !!q && !tr.getAttribute('data-name').includes(q);
  }
  applyFilter();
  const rulesArea = (prop, label) => {
    const area = h('textarea', { rows: 3, maxlength: RULES_TEXT_MAX, value: m[prop] || '' });
    const save = debounce(() => sendMessage({ type: 'meta:update', key: m.key, patch: { [prop]: area.value } }), 500);
    // The cached entry is updated in place (no rebuild while typing); the estimate uses it at once.
    area.addEventListener('input', () => { m[prop] = area.value; save(); });
    return field(label, area, 'Free text, sent with this object\'s metadata.');
  };
  return h('details', { class: 'meta-entry' },
    h('summary', { text: `${m.object.label} (${m.object.name}): ${willSend ? `${pick.fields.length} of ${m.fields.length} fields sent` : 'not in this recording, not sent'}` }),
    pick.dropped.length ? message('warning', `${pick.dropped.length} field(s) are over the 120 cap and not sent: ${pick.dropped.slice(0, 10).join(', ')}${pick.dropped.length > 10 ? ', ...' : ''}`) : null,
    rulesArea('validationRules', 'Validation rules'),
    rulesArea('priceRules', 'Price rules'),
    field('Filter', filterInput),
    h('table', { class: 'steps-table' },
      h('thead', {}, h('tr', {}, ['Send', 'Label', 'API name', 'Type', 'Why'].map((t) => h('th', { scope: 'col', text: t })))),
      tbody),
    h('button', { type: 'button', class: 'btn btn-small btn-danger', text: `Delete ${m.object.name} metadata`, on: { click: async () => {
      await sendMessage({ type: 'meta:delete', key: m.key });
      metaNote = { kind: 'ok', text: `Deleted the ${m.object.name} metadata.` };
      await refreshMetadata();
    } } }));
}

async function toggleField(m, name, on) {
  const sel = new Set(m.selected || []);
  if (on) sel.add(name); else sel.delete(name);
  const open = [...els.meta.querySelectorAll('details.meta-entry')].map((d) => d.open);
  await sendMessage({ type: 'meta:update', key: m.key, patch: { selected: [...sel] } });
  await refreshMetadata();
  // Keep the open sections and the focus where they were after the rebuild.
  els.meta.querySelectorAll('details.meta-entry').forEach((d, i) => { d.open = !!open[i]; });
  const box = els.meta.querySelector(`input[data-field="${CSS.escape(name)}"]`);
  if (box) box.focus();
}
