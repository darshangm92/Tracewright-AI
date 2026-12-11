// Record tab (section 5.2): Start/Stop, timer, assert mode, options, live step list, step editor (REC-07), library
// drawer (REC-08). REC-01..08, REC-11, SF-02. Phase 5: REC-09 screenshots (owner decisions 38 and 39: the optional
// <all_urls> permission is asked for only when Screenshots is turned on, after saying why), REC-10 capture errors,
// REC-12 "Follow new tab?". Release 7.1: UX-01 ready line (decision 58), UX-02 getting-started card (decisions 59 and
// 60), UX-05 "Recording options" disclosure (decision 63), UX-06 empty state with the library (decision 64).
import { MAX_EVENTS_FOR_GENERATION } from '../../shared/constants.js';
import { readyLine } from '../../shared/onboarding.js';
import { optionChips, optionsOpen } from '../../shared/workflow.js';
import { onboardingCard, cardKey } from '../lib/onboarding.js';
import { describeEvent, locatorText, placeText, tabNumber } from '../../shared/steps.js';
import { refreshShots, shotMeta, shotUrl, skipText } from '../lib/shots.js';
import { splitLoginSteps } from '../../shared/automation.js';
import { canEditValue, stepValue, STEP_COMMENT_MAX, NOTE_MAX, STEP_VALUE_MAX } from '../../shared/step-edit.js';
import { mountLibrary, updateLibrary, ensureEntries, recentEntries, onEntries, openDrawer, openEntry, importFile, onOpened } from './library.js';
import { h, setChildren, field, checkbox, message, emptyState, confirmDialog, formatDuration, announce } from '../lib/ui.js';
import { state, sendMessage, orgInfo, saveSettings, effectiveSfConfig, savePanel } from '../lib/store.js';

export const id = 'record';
export const label = 'Record';

const els = {};
let timer = null;
let lastError = '';
let busy = false;
let assertShortcut = null; // REC-05: the key bound to "toggle-assert" (users can rebind it)

export function mount(container) {
  // UX-02 the getting-started card; UX-01 the status band is hidden when it has nothing to say.
  els.card = h('div', { hidden: true });
  els.status = h('div', { class: 'section', id: 'rec-status', tabindex: '-1', hidden: true });
  els.controls = h('div', { class: 'rec-controls' });
  els.timer = h('span', { class: 'timer', 'aria-label': 'Recording time', text: '00:00' });
  els.error = h('div', { 'aria-live': 'polite' });
  els.assert = h('div', { hidden: true });
  // UX-05 Recording options as a disclosure; a user's open or close is remembered (programmatic changes are not).
  els.options = h('details', { class: 'section rec-options', id: 'rec-options' });
  els.options.addEventListener('toggle', () => {
    if (els.options.open === optionsIntended) return;
    optionsIntended = els.options.open;
    savePanel({ recOptionsOpen: els.options.open });
  });
  els.warnings = h('div');
  els.steps = h('ol', { class: 'steps', 'aria-label': 'Recorded steps' });
  els.stepsHeader = h('div', { class: 'row spread' });
  els.editMsg = h('div', { 'aria-live': 'polite' });
  setChildren(container,
    els.card,
    els.status,
    h('div', { class: 'section' }, els.controls, els.error, els.assert),
    els.options,
    h('div', { class: 'section' }, els.stepsHeader, els.editMsg, els.warnings, els.steps));
  mountLibrary(container);
  // UX-06 the empty state lists the latest saved recordings; decision 64: focus goes to the opened recording.
  onEntries(() => { stepsKey = ''; renderSteps(); });
  onOpened(focusSteps);
  render();
  loadShortcut();
  scheduleShots();
}

/** UX-06 / owner decision 64 Focus the heading of the opened recording's steps (kept across re-renders). */
function focusSteps() {
  stepsKey = '';
  renderSteps();
  const t = document.getElementById('steps-title');
  if (t) t.focus();
}

/** REC-05 Read the current Alt+Shift+A binding (it can be changed in chrome://extensions/shortcuts). */
async function loadShortcut() {
  try {
    const cmds = await chrome.commands.getAll();
    const c = cmds.find((x) => x.name === 'toggle-assert');
    assertShortcut = c ? c.shortcut || '' : '';
  } catch {
    assertShortcut = '';
  }
  optionsKey = '';
  renderOptions();
}

export function update(changed) {
  if (changed.has('recording') || changed.has('tab') || changed.has('settings')) render();
  else if (changed.has('milestones') || changed.has('keyStatus') || changed.has('localModelCache') || changed.has('modelCache') || changed.has('panel')) { renderCard(); renderOptions(); }
  if (changed.has('recording')) scheduleShots();
  updateLibrary(changed);
}

// REC-09 screenshot metadata follows the recording (debounced; captures land 400 ms or more after a step).
let shotsTimer = null;
function scheduleShots() {
  clearTimeout(shotsTimer);
  shotsTimer = setTimeout(async () => {
    const r = recording();
    if (await refreshShots(r ? r.events.map((e) => e.id) : [])) { stepsKey = ''; renderSteps(); }
  }, 700);
}

function recording() { return state.recording; }
function active() { return !!(state.recording && state.recording.active); }

function render() {
  renderCard();
  renderStatus();
  renderControls();
  renderOptions();
  renderSteps();
  if (active() && !timer) timer = setInterval(tick, 1000);
  if (!active() && timer) { clearInterval(timer); timer = null; }
  tick();
}

function tick() {
  const r = recording();
  if (!r) { els.timer.textContent = '00:00'; return; }
  const end = r.active ? Date.now() : (r.stoppedAt || Date.now());
  els.timer.textContent = formatDuration(end - r.startedAt);
}

function renderStatus() {
  const { org, guard } = orgInfo();
  const r = recording();
  const parts = [];
  if (active()) {
    parts.push(h('p', {}, h('strong', { text: 'Recording. ' }), 'Use the page as a tester would. Steps appear below as you go.'));
    const tabs = (r.tabs && r.tabs.length ? r.tabs : [{ tabId: r.tabId, closed: false }]).filter((t) => !t.closed).map((t) => t.tabId);
    if (!tabs.includes(state.tab.id) && !(r.pendingTab && r.pendingTab.tabId === state.tab.id)) parts.push(message('info', 'The recorded tab is not the active tab. Switch back to it to continue the journey.'));
    // REC-12 a recorded tab opened another tab.
    if (r.pendingTab) parts.push(followPrompt(r.pendingTab));
    // REC-09 / owner decision 38: a non-blocking status when screenshots are paused.
    if (r.screenshotStatus) parts.push(message('warning', r.screenshotStatus));
    if (r.options && r.options.captureErrors) parts.push(h('p', { class: 'hint', text: 'Capturing console and network errors from the recorded tabs.' }));
  } else if (!state.tab.url || !/^https?:/.test(state.tab.url)) {
    parts.push(message('info', 'Open a Salesforce page in this tab, then click Start recording.'));
  } else if (guard.blocked) {
    parts.push(message('error', `This is a Production org (${org.host}). Recording is blocked. To allow it, add the exact host to the production allowlist in Settings.`));
  } else {
    // UX-01 / owner decision 58: one compact ready line where recording can start; never on other sites.
    const ready = readyLine({ url: state.tab.url, org, guard, active: false });
    if (ready) parts.push(h('p', { class: 'ready-line', id: 'ready-line', text: ready.text }), h('p', { class: 'hint', text: ready.hint }));
    else if (!org.isSalesforce) parts.push(message('info', 'This page is not on a Salesforce host. Local test pages are recorded; other sites need "Record on any site" in Settings.'));
  }
  setChildren(els.status, parts);
  // UX-01: nothing to say, nothing shown (no empty bordered band).
  els.status.hidden = !parts.length;
}

// ------------------------------------------------------------ UX-02 getting started

let cardRendered = '';
function renderCard() {
  const k = cardKey();
  if (k === cardRendered) return;
  cardRendered = k;
  const card = onboardingCard({
    focusStatus: () => { render(); els.status.focus(); },
    focusStart: () => { const b = document.getElementById('rec-start'); if (b && !b.disabled) b.focus(); else els.status.focus(); },
    afterDismiss: () => { const b = document.getElementById('rec-start'); if (b && !b.disabled) b.focus(); else els.status.focus(); },
  });
  setChildren(els.card, card);
  els.card.hidden = !card;
}

let controlsKey = '';
function renderControls() {
  const { guard } = orgInfo();
  const canStart = !active() && !!state.tab.id && /^https?:/.test(state.tab.url) && !guard.blocked && !busy;
  const r0 = recording();
  // Rebuild only when something visible changes, so keyboard focus is not lost on every recorded event.
  const key = JSON.stringify([active(), canStart, !!(r0 && r0.events.length), lastError]);
  if (key === controlsKey) return;
  controlsKey = key;
  const btns = [];
  if (active()) {
    btns.push(h('button', { type: 'button', class: 'btn btn-primary', id: 'rec-stop', text: 'Stop recording', on: { click: stop } }));
  } else {
    btns.push(h('button', {
      type: 'button', class: 'btn btn-record', id: 'rec-start', text: 'Start recording', disabled: !canStart,
      'aria-describedby': 'rec-status', on: { click: start },
    }));
  }
  btns.push(els.timer);
  const r = recording();
  if (r && !active() && r.events.length) {
    btns.push(h('button', { type: 'button', class: 'btn btn-small btn-danger', text: 'Clear recording', on: { click: clear } }));
  }
  setChildren(els.controls, btns);
  setChildren(els.error, lastError ? message('error', lastError) : null);
}

/** REC-12 "Follow new tab?" for a tab opened by a recorded tab. */
function followPrompt(p) {
  const answer = async (follow) => {
    const res = await sendMessage({ type: 'rec:followTab', tabId: p.tabId, follow });
    announce(res.ok ? (follow ? 'Following the new tab. Its steps are recorded as the next tab.' : 'The new tab is not recorded.') : res.error || 'That did not work.');
  };
  return h('div', { class: 'msg msg-info', role: 'group', 'aria-label': 'Follow new tab?' },
    h('p', {}, h('strong', { text: 'Follow new tab? ' }), `Tab ${tabNumber(p.opener)} opened a new tab. Record its steps too?`),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-small btn-primary', text: 'Follow new tab', on: { click: () => answer(true) } }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Do not record it', on: { click: () => answer(false) } })));
}

// ------------------------------------------------------------ REC-09 screenshots permission (owner decision 38)

let shotAsk = false;
let shotMsg = '';

async function setShots(on) {
  const capture = state.settings.capture;
  if (on) {
    if (await chrome.permissions.contains({ origins: ['<all_urls>'] })) {
      await saveSettings({ capture: { screenshots: true } });
      if (active()) await sendMessage({ type: 'rec:screenshots', on: true });
      shotMsg = 'Screenshots on.';
    } else {
      shotAsk = true; // explain first; Chrome's prompt comes from the next click
      shotMsg = '';
    }
  } else {
    shotAsk = false;
    await saveSettings({ capture: { screenshots: false, grantedForScreenshots: false } });
    if (active()) await sendMessage({ type: 'rec:screenshots', on: false });
    // Remove the permission again when it was granted for screenshots (not when "Record on any site" needs it).
    if (capture.grantedForScreenshots) {
      try { await chrome.permissions.remove({ origins: ['<all_urls>'] }); } catch { /* Chrome refused: kept */ }
      await sendMessage({ type: 'perm:sync' });
    }
    shotMsg = 'Screenshots off.';
  }
  announce(shotMsg || 'Screenshots need access to all sites. Read why, then allow it or cancel.');
  optionsKey = '';
  renderOptions();
}

/** The click that shows Chrome's permission prompt (a user gesture, as Chrome requires). */
async function allowShots() {
  let ok = false;
  try { ok = await chrome.permissions.request({ origins: ['<all_urls>'] }); } catch { ok = false; }
  shotAsk = false;
  if (ok) {
    await saveSettings({ capture: { screenshots: true, grantedForScreenshots: true } });
    await sendMessage({ type: 'perm:sync' });
    if (active()) await sendMessage({ type: 'rec:screenshots', on: true });
    shotMsg = 'Screenshots on. Access to all sites is granted.';
  } else {
    shotMsg = 'Screenshots stay off: access to all sites was not granted.';
  }
  announce(shotMsg);
  optionsKey = '';
  renderOptions();
}

function shotsExplain() {
  return h('div', { class: 'msg msg-info', role: 'group', 'aria-label': 'Why screenshots need access to all sites' },
    h('p', { text: 'Chrome lets an extension capture the visible tab only with access to all sites. Tracewright uses it to take a screenshot after each recorded step; the same access also lets it record on sites other than Salesforce.' }),
    h('p', { text: 'Screenshots stay on this computer. They are never sent to Groq. Masked fields are blacked out, but other names, emails and amounts on the page stay visible.' }),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-small btn-primary', id: 'shots-allow', text: 'Allow access to all sites', on: { click: allowShots } }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Cancel', on: { click: () => { shotAsk = false; shotMsg = 'Screenshots stay off.'; announce(shotMsg); optionsKey = ''; renderOptions(); } } })));
}

let optionsKey = '';
let optionsIntended = null; // UX-05 the open state the panel set (a toggle to another state is the user's)

/** UX-05 A recording was made before (milestone, an existing user, or a current recording with steps). */
function recordedBefore() {
  const m = state.milestones;
  const r = recording();
  return !!((m && (m.existingUser || (m.done && m.done.recorded))) || (r && r.events.length));
}

function renderOptions() {
  const masking = state.settings.masking;
  const capture = state.settings.capture;
  const assertOn = !!(active() && recording().assertMode);
  // UX-05 open or closed without rebuilding (a rebuild would take focus from the summary).
  const open = optionsOpen(state.panel && state.panel.recOptionsOpen, recordedBefore());
  if (open !== optionsIntended) { optionsIntended = open; els.options.open = open; }
  const key = JSON.stringify([masking.maskAllTyped, active(), assertOn, assertShortcut, capture.screenshots, capture.errors, shotAsk, shotMsg]);
  if (key === optionsKey) return;
  optionsKey = key;
  const keyHint = assertShortcut ? `Shortcut: ${assertShortcut}.` : 'No shortcut is set. You can set one in chrome://extensions/shortcuts.';
  // REC-05 assert mode stays in view while recording (outside the options disclosure).
  setChildren(els.assert, active() ? h('div', { class: 'assert-mode' },
    checkbox('Assert mode', assertOn, setAssertMode, { id: 'assert-mode' }),
    h('p', { class: 'hint', text: `While on, hold Alt and click an element in the page to add a check (visible, text, value, state, count or URL). ${keyHint}` })) : null);
  els.assert.hidden = !active();
  // UX-05 the summary shows the current values; the help text inside is unchanged in meaning.
  const chips = optionChips(state.settings);
  // data-keep: focus stays on the control the user just changed when the options are rebuilt.
  setChildren(els.options,
    // The summary's name comes from its text (heading and chips); no aria-label, which would also match "Screenshots".
    h('summary', { 'data-keep': 'opt-summary' },
      h('h2', { text: 'Recording options' }),
      chips.map((c) => h('span', { class: 'chip', text: c }))),
    checkbox('Mask all typed values', masking.maskAllTyped, (v) => saveSettings({ masking: { maskAllTyped: v } }), { disabled: active(), 'data-keep': 'opt-mask' }),
    h('p', { class: 'hint', text: 'Password fields and fields named like pass, token, card or SSN are always masked. The option applies from the next recording.' }),
    checkbox('Screenshots', !!capture.screenshots || shotAsk, setShots, { id: 'opt-screenshots', 'data-keep': 'opt-shots' }),
    h('p', { class: 'hint', text: 'A screenshot after each step, kept on this computer only and never sent to Groq. Masked fields are blacked out.' }),
    shotAsk ? shotsExplain() : null,
    shotMsg ? h('p', { class: 'hint', role: 'status', text: shotMsg }) : null,
    checkbox('Capture errors', !!capture.errors, (v) => saveSettings({ capture: { errors: v } }), { disabled: active(), id: 'opt-errors', 'data-keep': 'opt-errors' }),
    h('p', { class: 'hint', text: 'Console errors and failed network requests of the recorded tabs become steps (masked before sending). Applies from the next recording.' }));
}

let stepsKey = '';
let openStep = null; // REC-07: id of the step whose editor is open
let editError = '';
let dragId = null;

function editable() {
  const r = recording();
  return !!r && !r.active;
}

function renderSteps() {
  const r = recording();
  const events = r ? r.events : [];
  const key = JSON.stringify([r && r.id, events.length, r && r.changedAt, r && r.active, r && r.undoLabel, r && r.dropped,
    r && r.warnings.length, openStep, editError, state.settings.sfConfigOverrides, events.length ? null : [recentEntries(3), emptyMsg]]);
  if (key === stepsKey) return;
  stepsKey = key;
  const canEdit = editable();
  setChildren(els.stepsHeader,
    // Owner decision 64: focus lands here after a recording is opened or imported (data-keep keeps it on rebuilds).
    h('h2', { id: 'steps-title', tabindex: '-1', 'data-keep': 'steps-title', text: `Steps (${events.length})` }),
    r && r.dropped ? h('span', { class: 'hint', text: `${r.dropped} oldest dropped` }) : null,
    canEdit && r.undoLabel ? h('button', { type: 'button', class: 'btn btn-small', id: 'step-undo', text: 'Undo', title: `Undo: ${r.undoLabel}`, 'aria-label': `Undo: ${r.undoLabel}`, on: { click: () => edit({ kind: 'undo' }) } }) : null,
    canEdit && events.length ? h('button', { type: 'button', class: 'btn btn-small', text: 'Add note at top', on: { click: () => addNote('') } }) : null);
  setChildren(els.editMsg,
    editError ? message('error', editError) : null,
    canEdit && events.length ? h('p', { class: 'hint', text: 'Edit steps before generating: open a step with Edit, drag it to reorder, or press Alt+Up and Alt+Down on its Edit button.' }) : null);
  setChildren(els.warnings, r && r.warnings.length ? message('warning', 'Warnings', r.warnings) : null);
  if (!events.length) {
    setChildren(els.steps, h('li', {}, emptyState('No steps yet', 'Click Start recording, then work through the flow in the page.', emptyActions())));
    if (!active()) ensureEntries();
    return;
  }
  emptyMsg = null; // an import error belongs to the empty state only
  const items = [];
  let n = 0;
  // Owner decision 17: login steps are never sent, and do not count toward the 300-step limit.
  const login = new Set(splitLoginSteps(events, effectiveSfConfig().login).removed);
  events.forEach((e, i) => {
    const isLogin = login.has(e);
    const counted = !e.ignored && !isLogin;
    if (counted) n++;
    const excluded = counted && n > MAX_EVENTS_FOR_GENERATION;
    const top = e.target && e.target.candidates && e.target.candidates[0];
    const tags = [];
    if (e.type === 'navigate') tags.push(h('span', { class: 'tag tag-nav', text: 'page' }));
    if (e.type === 'assert') tags.push(h('span', { class: 'tag tag-check', text: 'check' }));
    if (e.type === 'note') tags.push(h('span', { class: 'tag tag-check', text: 'note' }));
    if (e.auto) tags.push(h('span', { class: 'tag tag-auto', text: 'auto', title: 'Observed automatically' }));
    if (e.masked) tags.push(h('span', { class: 'tag', text: 'masked' }));
    if (e.edited) tags.push(h('span', { class: 'tag', text: 'edited' }));
    if (e.ignored) tags.push(h('span', { class: 'tag tag-auto', text: 'ignored, not sent' }));
    if (top && top.fragile) tags.push(h('span', { class: 'tag tag-warn', text: 'fragile locator' }));
    if (top && top.matchCount !== 1) tags.push(h('span', { class: 'tag tag-warn', text: `${top.matchCount} matches` }));
    if (e.langWarning) tags.push(h('span', { class: 'tag tag-warn', text: 'text locator, non-English UI' }));
    if (e.type === 'consoleError' || e.type === 'netError') tags.push(h('span', { class: 'tag tag-warn', text: 'error' }));
    if (e.tab != null && r.tabs && r.tabs.length > 1 && e.type !== 'switchTab' && e.type !== 'closeTab') tags.push(h('span', { class: 'tag', text: `tab ${tabNumber(e.tab)}` }));
    if (e.type === 'switchTab' || e.type === 'closeTab') tags.push(h('span', { class: 'tag tag-nav', text: 'tab' }));
    if (excluded) tags.push(h('span', { class: 'tag tag-warn', text: 'not sent (300-step limit)' }));
    if (isLogin) tags.push(h('span', { class: 'tag tag-auto', text: 'login, not sent', title: 'Login steps are replaced by the configured login method' }));
    const place = placeText(e);
    const open = canEdit && openStep === e.id;
    const li = h('li', {
      class: `step${excluded || isLogin || e.ignored ? ' excluded' : ''}${e.auto ? ' step-auto' : ''}`,
      'data-step-id': e.id,
      draggable: canEdit ? 'true' : null,
    },
      h('div', { class: 'step-head' },
        canEdit ? h('span', { class: 'drag-handle', 'aria-hidden': 'true', title: 'Drag to reorder', text: '⠇' }) : null,
        h('span', { class: 'step-num', text: String(i + 1) }),
        h('span', { class: 'step-desc', text: describeEvent(e) }), tags,
        canEdit ? h('button', {
          type: 'button', class: 'btn btn-small step-edit-btn', text: open ? 'Close' : 'Edit',
          'aria-expanded': String(open), 'aria-label': `${open ? 'Close editor for' : 'Edit'} step ${i + 1}`,
          on: { click: () => toggleEditor(e.id), keydown: (ev) => moveByKey(ev, e.id, i) },
        }) : null),
      top ? h('div', { class: 'step-loc', text: locatorText(top) }) : null,
      place ? h('div', { class: 'step-meta', text: place }) : null,
      e.comment ? h('div', { class: 'step-meta step-comment', text: `Comment: ${e.comment}` }) : null,
      shotView(e, i),
      open ? stepEditor(e, i, events.length) : null);
    if (canEdit) wireDrag(li, e.id);
    items.push(li);
  });
  setChildren(els.steps, items);
}

// ------------------------------------------------------------ UX-06 empty state (owner decision 64)

let emptyMsg = null; // [kind, text] after an import from the empty state

/** UX-06 Open a saved recording, import one, and the three most recently saved ones. */
function emptyActions() {
  if (active()) return null;
  const file = h('input', { type: 'file', id: 'empty-import-file', accept: '.json,application/json', hidden: true, on: { change: async (ev) => {
    const f = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!f) return;
    const res = await importFile(f, () => document.getElementById('empty-import'));
    emptyMsg = res.ok || res.cancelled ? null : ['error', res.error || 'The recording could not be imported.'];
    stepsKey = '';
    renderSteps();
    if (!res.ok) { const b = document.getElementById('empty-import'); if (b) b.focus(); }
  } } });
  const recent = recentEntries(3);
  return h('div', {},
    emptyMsg ? message(emptyMsg[0], emptyMsg[1]) : null,
    h('div', { class: 'empty-actions' },
      h('button', { type: 'button', class: 'btn btn-small', text: 'Open a saved recording', on: { click: () => openDrawer() } }),
      h('button', { type: 'button', class: 'btn btn-small', id: 'empty-import', text: 'Import recording (.json)', on: { click: () => file.click() } }),
      file),
    recent.length ? h('div', {},
      h('h3', { class: 'visually-hidden', text: 'Recently saved recordings' }),
      h('ul', { class: 'recent', 'aria-label': 'Recently saved recordings' }, recent.map((e) => h('li', {},
        h('span', { class: 'recent-name' }, h('strong', { text: e.name }), h('br'), h('span', { class: 'hint', text: `${e.steps} steps · ${new Date(e.savedAt).toLocaleString()}` })),
        h('button', { type: 'button', class: 'btn btn-small btn-primary', text: 'Open', 'aria-label': `Open ${e.name}`, on: { click: () => openEntry(e) } }))))) : null);
}

/** REC-09 Thumbnail (a button that opens the full image), or why there is none. */
function shotView(e, i) {
  const m = shotMeta(e.id);
  if (!m) return null;
  if (m.status !== 'ok') return h('div', { class: 'step-meta', text: skipText(m) });
  const img = h('img', { class: 'shot-thumb', alt: `Screenshot after step ${i + 1}`, width: '120', loading: 'lazy' });
  shotUrl(e.id).then((u) => { if (u) img.src = u; });
  return h('button', { type: 'button', class: 'shot-btn', 'aria-label': `Open the screenshot after step ${i + 1}`, on: { click: () => openShot(e.id, i) } }, img);
}

async function openShot(eventId, i) {
  const url = await shotUrl(eventId);
  if (!url) return;
  const dlg = h('dialog', { class: 'shot-dialog', 'aria-label': `Screenshot after step ${i + 1}` },
    h('div', { class: 'row spread' }, h('h2', { text: `Screenshot after step ${i + 1}` }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Close', on: { click: () => { dlg.close(); dlg.remove(); } } })),
    h('img', { src: url, alt: `Screenshot after step ${i + 1}`, class: 'shot-full' }));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.appendChild(dlg);
  dlg.showModal();
}

/** REC-07 Inline editor for one step: value, comment, ignore, move, note after, delete. */
function stepEditor(e, i, total) {
  const parts = [];
  if (canEditValue(e)) {
    const isNote = e.type === 'note';
    const input = h(isNote ? 'textarea' : 'input', { type: isNote ? null : 'text', value: stepValue(e), maxlength: isNote ? NOTE_MAX : STEP_VALUE_MAX, rows: isNote ? 2 : null });
    parts.push(field(isNote ? 'Note' : 'Value', input),
      h('button', { type: 'button', class: 'btn btn-small', text: isNote ? 'Save note' : 'Save value', on: { click: () => edit({ kind: 'value', id: e.id, value: input.value }) } }));
  } else if (e.masked) {
    parts.push(h('p', { class: 'hint', text: 'This value was masked when it was recorded, so it cannot be edited. Add a comment instead.' }));
  }
  const comment = h('textarea', { rows: 2, maxlength: STEP_COMMENT_MAX, value: e.comment || '', placeholder: 'e.g. this should fail when discount > 50%' });
  parts.push(field('Comment for the generator', comment),
    h('button', { type: 'button', class: 'btn btn-small', text: 'Save comment', on: { click: () => edit({ kind: 'comment', id: e.id, text: comment.value }) } }));
  parts.push(h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: !!e.ignored, on: { change: (ev) => edit({ kind: 'ignore', id: e.id, ignored: ev.target.checked }) } }),
    'Ignore for generation'));
  const note = h('textarea', { rows: 2, maxlength: NOTE_MAX, placeholder: 'A manual step or an observation the recording cannot show' });
  parts.push(field('New note after this step', note),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-small', text: 'Add note', on: { click: () => addNote(e.id, note.value) } }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Move up', disabled: i === 0, on: { click: () => edit({ kind: 'move', id: e.id, to: i - 1 }, e.id) } }),
      h('button', { type: 'button', class: 'btn btn-small', text: 'Move down', disabled: i === total - 1, on: { click: () => edit({ kind: 'move', id: e.id, to: i + 1 }, e.id) } }),
      h('button', { type: 'button', class: 'btn btn-small btn-danger', text: 'Delete step', on: { click: () => edit({ kind: 'delete', id: e.id }) } })));
  return h('div', { class: 'step-editor', role: 'group', 'aria-label': `Edit step ${i + 1}` }, parts);
}

function toggleEditor(id) {
  openStep = openStep === id ? null : id;
  editError = '';
  stepsKey = '';
  renderSteps();
  focusStep(id);
}

function focusStep(id) {
  const btn = els.steps.querySelector(`li[data-step-id="${CSS.escape(id)}"] .step-edit-btn`);
  if (btn) btn.focus();
}

/** REC-07 Keyboard reorder: Alt+ArrowUp / Alt+ArrowDown on a step's Edit button. */
function moveByKey(ev, id, i) {
  if (!ev.altKey || (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown')) return;
  ev.preventDefault();
  const to = ev.key === 'ArrowUp' ? i - 1 : i + 1;
  if (to < 0 || to >= recording().events.length) return;
  edit({ kind: 'move', id, to }, id);
}

/** REC-07 Drag to reorder (mouse). */
function wireDrag(li, id) {
  li.addEventListener('dragstart', (ev) => {
    dragId = id;
    ev.dataTransfer.effectAllowed = 'move';
    ev.dataTransfer.setData('text/plain', id);
    li.classList.add('dragging');
  });
  li.addEventListener('dragend', () => { dragId = null; li.classList.remove('dragging'); });
  li.addEventListener('dragover', (ev) => { if (dragId && dragId !== id) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; } });
  li.addEventListener('drop', (ev) => {
    ev.preventDefault();
    const from = dragId;
    dragId = null;
    if (!from || from === id) return;
    const to = recording().events.findIndex((x) => x.id === id);
    if (to >= 0) edit({ kind: 'move', id: from, to }, from);
  });
}

/** REC-07 Insert a note step; "Add note at top" inserts "New note" and opens it for editing. */
async function addNote(afterId, text = 'New note') {
  const res = await edit({ kind: 'note', afterId, text });
  if (res && res.ok) {
    const r = recording();
    const idx = afterId ? r.events.findIndex((x) => x.id === afterId) + 1 : 0;
    const added = r.events[idx];
    if (added && added.type === 'note') { openStep = added.id; stepsKey = ''; renderSteps(); focusStep(added.id); }
  }
}

/** REC-07 Send an edit to the worker; refocus the step that moved. */
async function edit(op, focusId) {
  const before = recording() && recording().changedAt;
  const res = await sendMessage({ type: 'rec:edit', op });
  editError = res.ok ? '' : res.error || 'The step could not be changed.';
  if (res.ok) {
    announce(res.label || 'Step changed.');
    if (op.kind === 'delete' && openStep === op.id) openStep = null;
    // Wait for the storage change to reach the panel, so the list is rebuilt once and focus stays put.
    for (let t = 0; t < 40 && recording() && recording().changedAt === before; t++) await new Promise((r) => setTimeout(r, 25));
  }
  stepsKey = '';
  renderSteps();
  if (focusId) focusStep(focusId);
  else if (op.kind === 'undo') { const u = document.getElementById('step-undo'); (u || els.stepsHeader).focus && (u || els.stepsHeader).focus(); }
  return res;
}

/** REC-05 Assert mode toggle (the worker broadcasts it to every frame of the recorded tab). */
async function setAssertMode(on) {
  const res = await sendMessage({ type: 'rec:assertMode', on });
  lastError = res.ok ? '' : res.error || 'Assert mode could not change.';
  if (res.ok) announce(on ? 'Assert mode on. Alt+click an element to add a check.' : 'Assert mode off.');
  renderControls();
}

async function start() {
  const r = recording();
  if (r && r.events.length > 1) {
    const ok = await confirmDialog('Start a new recording?', `The current recording (${r.events.length} steps) and its context will be replaced.`, 'Start new recording');
    if (!ok) return;
  }
  busy = true;
  lastError = '';
  renderControls();
  const capture = state.settings.capture;
  const res = await sendMessage({ type: 'rec:start', tabId: state.tab.id, options: { maskAllTyped: state.settings.masking.maskAllTyped, screenshots: !!capture.screenshots, captureErrors: !!capture.errors } });
  busy = false;
  lastError = res.ok ? '' : res.error || 'Recording could not start.';
  if (res.ok) announce('Recording started.');
  render();
  const stopBtn = document.getElementById('rec-stop');
  if (stopBtn) stopBtn.focus();
}

async function stop() {
  const res = await sendMessage({ type: 'rec:stop' });
  lastError = res.ok ? '' : res.error || 'Recording could not stop.';
  announce('Recording stopped.');
  render();
  const startBtn = document.getElementById('rec-start');
  if (startBtn) startBtn.focus();
}

async function clear() {
  const ok = await confirmDialog('Clear the recording?', 'All recorded steps and the captured context will be deleted.', 'Clear', true);
  if (!ok) return;
  await sendMessage({ type: 'rec:clear' });
  announce('Recording cleared.');
}
