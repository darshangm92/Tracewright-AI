// Recording state, event store and snapshot collection (REC-01, REC-02, REC-05, REC-06, REC-07, REC-08, REC-11, SF-02,
// SF-04, SF-10, GEN-10), REC-09 screenshots and REC-10 errors (options per recording), REC-12 multi-tab.
import { STORAGE_KEYS, MAX_EVENTS, CONTENT_FILES, AUTO_EVENT_TYPES } from '../shared/constants.js';
import { startErrorCapture, stopErrorCapture, addErrorTab, restoreErrorCapture } from './net-errors.js';
import { scheduleCapture, setScreenshotHooks, prune as pruneShots } from './screenshots.js';
import { sfUrl } from '../shared/dual.js';
import { normalizeEvent, mergeTarget, targetKey, foldEvent } from './events.js';
import { applyStepEdit } from '../shared/step-edit.js';
import { portableRecording, normalizeStory, normalizeRunningUser } from '../shared/recording-io.js';
import { serial, getLocal, setLocal, getSettings, effectiveSfConfig } from './store.js';
import { recordingStopped } from './onboarding.js';

const KEY = STORAGE_KEYS.recording;
const UNDO_KEY = STORAGE_KEYS.recordingUndo;
const MAX_SNAPSHOTS = 20;

export { CONTENT_FILES };

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

export async function getRecording() {
  return (await getLocal(KEY)) || null;
}

/** Content script configuration sent with every state change. */
async function contentConfig(rec) {
  const settings = await getSettings();
  const cfg = effectiveSfConfig(settings);
  return {
    recording: !!(rec && rec.active),
    recordingId: rec ? rec.id : '',
    sfConfig: cfg,
    sensitiveFieldPattern: settings.masking.sensitiveFieldPattern,
    maskAllTyped: rec ? !!rec.options.maskAllTyped : false,
    assertMode: !!(rec && rec.active && rec.assertMode),
    captureErrors: !!(rec && rec.active && rec.options.captureErrors),
  };
}

/** REC-12 The recorded tabs: index 0 is where recording started; followed tabs get 1, 2... (closed ones stay listed). */
export function recordedTabs(r) {
  if (!r) return [];
  return r.tabs && r.tabs.length ? r.tabs : (r.tabId != null ? [{ tabId: r.tabId, index: 0, closed: false }] : []);
}

/** REC-12 Index of an open recorded tab, or -1. */
export function tabIndexOf(r, tabId) {
  const t = recordedTabs(r).find((x) => x.tabId === tabId && !x.closed);
  return t ? t.index : -1;
}

function openTabIds(r) {
  return recordedTabs(r).filter((t) => !t.closed).map((t) => t.tabId);
}

/** The tab where the user works now (snapshots, screenshots). */
function activeTabId(r) {
  const t = recordedTabs(r).find((x) => x.index === (r.activeTab || 0) && !x.closed);
  return t ? t.tabId : r.tabId;
}

/** Broadcast recording state to every frame of every recorded tab. */
async function broadcast(rec) {
  if (!rec) return;
  const msg = { type: 'sw:state', ...(await contentConfig(rec)) };
  for (const tabId of openTabIds(rec)) {
    try { await chrome.tabs.sendMessage(tabId, msg); } catch { /* tab without content script */ }
  }
}

/** Make sure the content script runs in the tab (tabs opened before install). */
async function ensureContentScript(tabId) {
  try {
    const pong = await chrome.tabs.sendMessage(tabId, { type: 'sw:ping' }, { frameId: 0 });
    if (pong && pong.ok) return true;
  } catch { /* not injected */ }
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: CONTENT_FILES });
    return true;
  } catch {
    return false;
  }
}

/**
 * SF-02 Start recording in a tab. Refused on Production orgs unless the host is allowlisted. REC-09 / REC-10 options
 * come from Settings (`capture`); screenshots need the optional <all_urls> permission (owner decision 38).
 * @param {number} tabId
 * @param {{maskAllTyped?:boolean, screenshots?:boolean, captureErrors?:boolean}} options
 */
export async function startRecording(tabId, options = {}) {
  const tab = await chrome.tabs.get(tabId);
  const settings = await getSettings();
  const cfg = effectiveSfConfig(settings);
  const org = sfUrl.detectOrg(tab.url || '', cfg);
  const guard = sfUrl.guardFor(org, settings.productionAllowlist);
  if (guard.blocked) {
    return { ok: false, error: 'This is a Production org. Recording is blocked. To allow it, add the exact host to the production allowlist in Settings.' };
  }
  if (!/^https?:/.test(tab.url || '')) {
    return { ok: false, error: 'This page cannot be recorded. Open a Salesforce page in this tab and try again.' };
  }
  const injected = await ensureContentScript(tabId);
  if (!injected) {
    return { ok: false, error: 'Tracewright cannot access this page. Salesforce pages work by default; for other sites, allow "Record on any site" in Settings.' };
  }
  const wantShots = !!(options.screenshots ?? settings.capture.screenshots);
  const shotsGranted = wantShots && await chrome.permissions.contains({ origins: ['<all_urls>'] });
  const rec = await serial(async () => {
    const r = {
      id: uid(),
      active: true,
      tabId,
      windowId: tab.windowId,
      startedAt: Date.now(),
      stoppedAt: null,
      org: { host: org.host, orgType: org.orgType, overridden: guard.overridden },
      lang: '',
      options: {
        maskAllTyped: !!(options.maskAllTyped ?? settings.masking.maskAllTyped),
        screenshots: wantShots ? (shotsGranted ? 'on' : 'paused') : 'off',
        captureErrors: !!(options.captureErrors ?? settings.capture.errors),
      },
      screenshotStatus: wantShots && !shotsGranted ? PAUSED_TEXT : '',
      // REC-12
      tabs: [{ tabId, index: 0, closed: false }],
      activeTab: 0,
      pendingTab: null,
      assertMode: false,
      events: [],
      snapshots: [],
      warnings: [],
      dropped: 0,
      contextOverride: null,
      // REC-08 library fields; owner decision 21: the story and running user belong to the recording.
      name: '',
      tags: [],
      libraryId: null,
      savedAt: null,
      changedAt: Date.now(),
      undoLabel: '',
      story: { text: '' },
      runningUser: normalizeRunningUser(null),
    };
    r.events.push(navigateEvent(tab.url, null));
    await setLocal(KEY, r);
    await chrome.storage.local.remove(UNDO_KEY);
    return r;
  });
  if (rec.options.captureErrors) {
    try { await startErrorCapture([tabId], addSystemEvent); } catch { /* the recording works without error capture */ }
  }
  await broadcast(rec);
  requestSnapshot(400);
  return { ok: true, recording: rec };
}

const PAUSED_TEXT = 'Screenshots are paused: Tracewright does not have access to all sites. Recording goes on without screenshots. Turn Screenshots on again to allow it.';

/** REC-09 / owner decision 38: the permission is gone; never capture again without the user turning it back on. */
export async function screenshotPermissionLost() {
  await serial(async () => {
    const r = await getRecording();
    if (r && r.active && r.options.screenshots === 'on') {
      r.options.screenshots = 'paused';
      r.screenshotStatus = PAUSED_TEXT;
      await setLocal(KEY, r);
    }
    const settings = await getLocal(STORAGE_KEYS.settings);
    if (settings && settings.capture && settings.capture.screenshots) {
      await setLocal(STORAGE_KEYS.settings, { ...settings, capture: { ...settings.capture, screenshots: false, grantedForScreenshots: false } });
    }
  });
}

/**
 * REC-09 Turn screenshots on or off for the running recording (the panel asked for the permission first). Turning
 * them on is the user's explicit choice, so a paused recording resumes only here.
 */
export async function setScreenshots(on) {
  const granted = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  return serial(async () => {
    const r = await getRecording();
    if (!r || !r.active) return { ok: true };
    if (on && !granted) {
      r.options.screenshots = 'paused';
      r.screenshotStatus = PAUSED_TEXT;
    } else {
      r.options.screenshots = on ? 'on' : 'off';
      r.screenshotStatus = '';
    }
    await setLocal(KEY, r);
    return { ok: true, screenshots: r.options.screenshots };
  });
}

setScreenshotHooks({
  stillOn: async (recordingId) => {
    const r = await getRecording();
    return !!(r && r.active && r.id === recordingId && r.options.screenshots === 'on');
  },
  permissionLost: screenshotPermissionLost,
  caps: async () => {
    const s = await getSettings();
    return { maxBytes: Math.max(1, Number(s.capture.screenshotMaxMb) || 200) * 1024 * 1024, maxAgeMs: Math.max(0, Number(s.capture.screenshotMaxDays) || 0) * 86400000 };
  },
});

/** REC-10 A network error (or another event the worker observes) for a recorded tab. */
export async function addSystemEvent(event, tabId) {
  return serial(async () => {
    const r = await getRecording();
    if (!r || !r.active) return;
    const idx = tabIndexOf(r, tabId);
    if (idx < 0) return;
    const valid = normalizeEvent(event);
    if (!valid) return;
    const e = { ...valid, id: uid(), url: valid.url || '', frame: { isTop: true, frameId: 0 }, framePath: [], target: null };
    if (recordedTabs(r).length > 1) e.tab = idx;
    r.events.push(e);
    enforceCap(r);
    r.changedAt = Date.now();
    await setLocal(KEY, r);
  });
}

/** After a worker restart in the middle of a recording: listen for errors again, prune old screenshots. */
export async function restoreAfterRestart() {
  const r = await getRecording();
  if (r && r.active && r.options && r.options.captureErrors) restoreErrorCapture(openTabIds(r), addSystemEvent);
  pruneShots().catch(() => {});
}

export async function stopRecording() {
  const current = await getRecording();
  if (!current || !current.active) return { ok: true };
  await takeSnapshot();
  await stopErrorCapture().catch(() => {});
  const rec = await serial(async () => {
    const r = await getRecording();
    if (!r) return null;
    r.active = false;
    r.assertMode = false;
    r.stoppedAt = Date.now();
    r.pendingTab = null;
    await setLocal(KEY, r);
    return r;
  });
  // The tabs still get the "not recording" state (badge off, error capture off).
  if (rec) await broadcastStopped(rec);
  // UX-02 / owner decision 60: the durable "recorded a flow" milestone.
  await recordingStopped(rec).catch(() => {});
  return { ok: true };
}

async function broadcastStopped(rec) {
  const msg = { type: 'sw:state', ...(await contentConfig(null)) };
  for (const tabId of openTabIds(rec)) {
    try { await chrome.tabs.sendMessage(tabId, msg); } catch { /* gone */ }
  }
}

/**
 * REC-05 Turn assert mode on or off (Record tab toggle, or the Alt+Shift+A command). Only while recording.
 * @param {boolean|'toggle'} on
 */
export async function setAssertMode(on) {
  const rec = await serial(async () => {
    const r = await getRecording();
    if (!r || !r.active) return null;
    r.assertMode = on === 'toggle' ? !r.assertMode : !!on;
    await setLocal(KEY, r);
    return r;
  });
  if (!rec) return { ok: false, error: 'Start recording first. Assert mode works while recording.' };
  await broadcast(rec);
  return { ok: true, assertMode: rec.assertMode };
}

export async function clearRecording() {
  const r = await getRecording();
  if (r && r.active) await stopRecording();
  await chrome.storage.local.remove([KEY, UNDO_KEY]);
  return { ok: true };
}

function navigateEvent(url, fromUrl, tab) {
  const e = { id: uid(), type: 'navigate', ts: Date.now(), url, fromUrl: fromUrl || '', frame: { isTop: true, frameId: 0 }, framePath: [], target: null };
  if (tab) e.tab = tab;
  return e;
}

function tabEvent(type, tab, extra) {
  return { id: uid(), type, ts: Date.now(), url: '', frame: { isTop: true, frameId: 0 }, framePath: [], target: null, tab, ...extra };
}

/** REC-11 cap: keep the newest MAX_EVENTS, record a warning once. */
function enforceCap(r) {
  if (r.events.length <= MAX_EVENTS) return;
  const over = r.events.length - MAX_EVENTS;
  r.events.splice(0, over);
  r.dropped += over;
  const msg = `The ${MAX_EVENTS}-step limit was reached. The oldest steps are being dropped.`;
  if (!r.warnings.includes(msg)) r.warnings.push(msg);
}

/** REC-04 warn once when text-based locators are recorded in a non-English UI. */
function langWarning(r, event) {
  const lang = (event.lang || r.lang || '').toLowerCase();
  if (!lang || lang.startsWith('en')) return;
  const top = event.target && event.target.candidates && event.target.candidates[0];
  if (!top || !['role', 'label', 'placeholder', 'title', 'text'].includes(top.strategy)) return;
  const msg = `The page language is "${lang}". Text-based locators were recorded and only work in that language.`;
  if (!r.warnings.includes(msg)) r.warnings.push(msg);
  event.langWarning = true;
}

/**
 * REC-01 Add an event from a content script. Repeated edits to the same field merge into the final value.
 * @param {any} event
 * @param {chrome.runtime.MessageSender} sender
 */
export async function addEvent(event, sender) {
  return serial(async () => {
    const r = await getRecording();
    if (!r || !r.active || !sender.tab) return { ok: false };
    const idx = tabIndexOf(r, sender.tab.id);
    if (idx < 0) return { ok: false };
    const valid = normalizeEvent(event);
    if (!valid || ['switchTab', 'closeTab', 'netError'].includes(valid.type)) return { ok: false };
    const e = { ...valid, id: uid(), frame: { ...(valid.frame || {}), frameId: sender.frameId ?? 0 } };
    if (recordedTabs(r).length > 1) e.tab = idx;
    if (!e.ts) e.ts = Date.now();
    langWarning(r, e);
    const last = mergeTarget(r.events);
    if (e.type === 'change' && last && last.type === 'change' && targetKey(last) === targetKey(e)) {
      last.value = e.value;
      last.masked = e.masked;
      last.ts = e.ts;
      last.url = e.url;
    } else {
      foldEvent(r.events, e);
    }
    enforceCap(r);
    r.changedAt = Date.now();
    await setLocal(KEY, r);
    // REC-09 a screenshot after each user step (the merged change keeps its id, so its screenshot shows the final value).
    const stored = e.type === 'change' && r.events[r.events.length - 1] !== e ? mergeTarget(r.events) : e;
    if (r.options.screenshots === 'on' && !AUTO_EVENT_TYPES.includes(e.type) && stored) {
      scheduleCapture({ recordingId: r.id, eventId: stored.id, tabId: sender.tab.id, windowId: sender.tab.windowId });
    }
    return { ok: true };
  });
}

/** REC-01 navigate events for full loads and SPA URL changes in the recorded tabs. */
export async function onTabUpdated(tabId, changeInfo) {
  const r0 = await getRecording();
  if (!r0 || !r0.active || tabIndexOf(r0, tabId) < 0) return;
  if (changeInfo.url) {
    await serial(async () => {
      const r = await getRecording();
      if (!r || !r.active) return;
      const idx = tabIndexOf(r, tabId);
      if (idx < 0) return;
      const sameTab = (e) => (e.tab || 0) === idx;
      const lastNav = [...r.events].reverse().find((e) => e.type === 'navigate' && sameTab(e));
      if (lastNav && lastNav.url === changeInfo.url) return;
      r.events.push(navigateEvent(changeInfo.url, lastNav ? lastNav.url : '', recordedTabs(r).length > 1 ? idx : 0));
      enforceCap(r);
      r.changedAt = Date.now();
      await setLocal(KEY, r);
    });
    requestSnapshot(1500);
  }
  if (changeInfo.status === 'complete') {
    await broadcast(r0);
    requestSnapshot(800);
  }
}

export async function onTabRemoved(tabId) {
  const r = await getRecording();
  if (r && r.active && r.tabId === tabId) {
    await stopErrorCapture().catch(() => {});
    await serial(async () => {
      const cur = await getRecording();
      if (!cur) return;
      cur.active = false;
      cur.assertMode = false;
      cur.stoppedAt = Date.now();
      cur.pendingTab = null;
      cur.warnings.push('Recording stopped because the tab was closed.');
      await setLocal(KEY, cur);
    });
    return;
  }
  // REC-12 a followed tab was closed: a "Close tab" step; an unanswered "Follow new tab?" goes away.
  await serial(async () => {
    const cur = await getRecording();
    if (!cur || !cur.active) return;
    if (cur.pendingTab && cur.pendingTab.tabId === tabId) { cur.pendingTab = null; await setLocal(KEY, cur); return; }
    const t = recordedTabs(cur).find((x) => x.tabId === tabId && !x.closed);
    if (!t) return;
    t.closed = true;
    cur.events.push(tabEvent('closeTab', t.index));
    if (cur.activeTab === t.index) cur.activeTab = 0;
    enforceCap(cur);
    cur.changedAt = Date.now();
    await setLocal(KEY, cur);
  });
}

/** REC-12 A tab opened by a recorded tab: the panel asks "Follow new tab?". */
export async function onTabCreated(tab) {
  if (!tab || tab.openerTabId == null) return;
  await serial(async () => {
    const r = await getRecording();
    if (!r || !r.active || tabIndexOf(r, tab.openerTabId) < 0 || tabIndexOf(r, tab.id) >= 0) return;
    r.pendingTab = { tabId: tab.id, opener: tabIndexOf(r, tab.openerTabId), at: Date.now() };
    await setLocal(KEY, r);
  });
}

/**
 * REC-12 The user's answer to "Follow new tab?". Yes: the tab is recorded as the next index and a "Switch to tab"
 * step marks the move (`opened: true`). No: nothing from it is recorded.
 */
export async function followTab(tabId, follow) {
  const r0 = await getRecording();
  if (!r0 || !r0.active || !r0.pendingTab || r0.pendingTab.tabId !== tabId) return { ok: false, error: 'That tab is no longer waiting.' };
  if (!follow) {
    await serial(async () => { const r = await getRecording(); if (r) { r.pendingTab = null; await setLocal(KEY, r); } });
    return { ok: true };
  }
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return { ok: false, error: 'The new tab was closed.' }; }
  const injected = await ensureContentScript(tabId);
  const rec = await serial(async () => {
    const r = await getRecording();
    if (!r || !r.active) return null;
    if (!r.tabs || !r.tabs.length) r.tabs = recordedTabs(r).map((t) => ({ ...t }));
    const index = r.tabs.length;
    r.tabs.push({ tabId, index, closed: false });
    const opener = r.pendingTab ? r.pendingTab.opener : (r.activeTab || 0);
    r.pendingTab = null;
    // Steps of tab 0 recorded so far get their index now that there is more than one tab.
    for (const e of r.events) if (e.tab == null) e.tab = 0;
    r.events.push(tabEvent('switchTab', index, { opened: true, from: opener }));
    if (tab.url && /^https?:/.test(tab.url)) r.events.push(navigateEvent(tab.url, '', index));
    r.activeTab = index;
    enforceCap(r);
    r.changedAt = Date.now();
    await setLocal(KEY, r);
    return r;
  });
  if (!rec) return { ok: false, error: 'Recording stopped.' };
  if (rec.options.captureErrors) await addErrorTab(tabId).catch(() => {});
  await broadcast(rec);
  return { ok: true, injected };
}

/** REC-12 Moving between recorded tabs records "Switch to tab n". */
export async function onTabActivated(info) {
  await serial(async () => {
    const r = await getRecording();
    if (!r || !r.active || recordedTabs(r).length < 2) return;
    const idx = tabIndexOf(r, info.tabId);
    if (idx < 0 || idx === (r.activeTab || 0)) return;
    r.events.push(tabEvent('switchTab', idx, { from: r.activeTab || 0 }));
    r.activeTab = idx;
    enforceCap(r);
    r.changedAt = Date.now();
    await setLocal(KEY, r);
  });
}

/** Content script hello: tell the frame whether it is being recorded. */
export async function hello(sender) {
  const r = await getRecording();
  const inTab = !!(r && r.active && sender.tab && tabIndexOf(r, sender.tab.id) >= 0);
  return contentConfig(inTab ? r : null);
}

let snapshotTimer = null;
/** Debounced snapshot request (the SW may be stopped; a missed snapshot is retaken on the next navigation). */
export function requestSnapshot(delayMs) {
  if (snapshotTimer) clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => { snapshotTimer = null; takeSnapshot().catch(() => {}); }, delayMs);
}

/** SF-04 / SF-05 Ask the top frame for a snapshot and store it (one per URL, newest last). */
export async function takeSnapshot() {
  const r0 = await getRecording();
  if (!r0 || r0.tabId == null) return { ok: false, error: 'No recording.' };
  let snap;
  try {
    snap = await chrome.tabs.sendMessage(activeTabId(r0), { type: 'sw:snapshot' }, { frameId: 0 });
  } catch {
    return { ok: false, error: 'The page did not answer. Reload the tab and try again.' };
  }
  if (!snap || !snap.context) return { ok: false, error: 'The page did not return a snapshot.' };
  await serial(async () => {
    const r = await getRecording();
    if (!r || r.id !== r0.id) return;
    snap.takenAt = Date.now();
    snap.context.orgType = r.org.orgType;
    r.snapshots = r.snapshots.filter((s) => s.url !== snap.url);
    r.snapshots.push(snap);
    if (r.snapshots.length > MAX_SNAPSHOTS) r.snapshots.splice(0, r.snapshots.length - MAX_SNAPSHOTS);
    if (snap.context.lang) r.lang = snap.context.lang;
    await setLocal(KEY, r);
  });
  return { ok: true };
}

/** SF-04 The user corrects the detected context on the Context tab. */
export async function setContextOverride(override) {
  return serial(async () => {
    const r = await getRecording();
    if (!r) return { ok: false, error: 'Record a flow first.' };
    r.contextOverride = override && Object.keys(override).length ? override : null;
    r.changedAt = Date.now();
    await setLocal(KEY, r);
    return { ok: true };
  });
}

/** Current state to every recorded frame (after settings change). */
export async function rebroadcast() {
  const r = await getRecording();
  if (r && r.active) await broadcast(r);
}

/**
 * REC-07 Apply a step editor operation (see `applyStepEdit`), or `{kind:'undo'}` to restore the state before the last
 * edit (one level). Only when recording is stopped (plan assumption 1).
 */
export async function editSteps(op) {
  return serial(async () => {
    const r = await getRecording();
    if (!r) return { ok: false, error: 'Record a flow first.' };
    if (r.active) return { ok: false, error: 'Stop recording first. Steps can be edited when the recording is stopped.' };
    if (op && op.kind === 'undo') {
      const undo = await getLocal(UNDO_KEY);
      if (!undo || undo.recordingId !== r.id) return { ok: false, error: 'There is nothing to undo.' };
      r.events = undo.events;
      r.undoLabel = '';
      r.changedAt = Date.now();
      await setLocal(KEY, r);
      await chrome.storage.local.remove(UNDO_KEY);
      return { ok: true, label: `Undid: ${undo.label}` };
    }
    const res = applyStepEdit(r.events, op && op.kind === 'note' ? { ...op, id: uid() } : op);
    if (!res.ok) return res;
    await setLocal(UNDO_KEY, { recordingId: r.id, events: r.events, label: res.label });
    r.events = res.events;
    r.undoLabel = res.label;
    r.changedAt = Date.now();
    await setLocal(KEY, r);
    return { ok: true, label: res.label };
  });
}

/** GEN-10 / owner decision 21 The user story and acceptance criteria, stored with the recording. */
export async function setStory(story) {
  return serial(async () => {
    const r = await getRecording();
    if (!r) return { ok: false, error: 'Record a flow first, or open one from the library.' };
    r.story = normalizeStory(story);
    r.changedAt = Date.now();
    await setLocal(KEY, r);
    return { ok: true };
  });
}

/** SF-10 / owner decision 21 The running user (profile, permission sets, role), stored with the recording. */
export async function setRunningUser(user) {
  return serial(async () => {
    const r = await getRecording();
    if (!r) return { ok: false, error: 'Record a flow first, or open one from the library.' };
    r.runningUser = normalizeRunningUser(user);
    r.changedAt = Date.now();
    await setLocal(KEY, r);
    return { ok: true };
  });
}

/** REC-08 / owner decision 21 Make a saved recording the current one. Not while recording. */
export async function openRecording(saved) {
  const cur = await getRecording();
  if (cur && cur.active) return { ok: false, error: 'Stop recording first, then open a saved recording.' };
  const p = portableRecording(saved);
  const now = Date.now();
  const r = {
    ...p,
    active: false,
    tabId: null,
    windowId: null,
    options: { maskAllTyped: false },
    assertMode: false,
    libraryId: p.id,
    savedAt: now,
    changedAt: now,
    undoLabel: '',
  };
  await serial(async () => {
    await setLocal(KEY, r);
    await chrome.storage.local.remove(UNDO_KEY);
  });
  return { ok: true, name: r.name };
}

/** REC-08 Record that the current recording was saved to the library. */
export async function markSaved({ libraryId, name, tags, savedAt, keepChanged }) {
  return serial(async () => {
    const r = await getRecording();
    if (!r) return;
    r.libraryId = libraryId;
    r.name = name;
    r.tags = tags || [];
    if (!keepChanged) { r.savedAt = savedAt; r.changedAt = savedAt; }
    await setLocal(KEY, r);
  });
}

/**
 * SF-06 Latest Quote Line Editor snapshot from the line editor frame: columns and lines (capped in the content
 * script). Its arrival also tags the recording as CPQ (`detectedProduct`), which the Context tab can override.
 */
export async function setLineSnapshot(snapshot, sender) {
  return serial(async () => {
    const r = await getRecording();
    if (!r || !r.active || !sender.tab || sender.tab.id !== r.tabId) return { ok: false };
    if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.lines) || !Array.isArray(snapshot.columns)) return { ok: false };
    const clip = (v) => String(v == null ? '' : v).slice(0, 120);
    r.lineSnapshot = {
      name: clip(snapshot.name),
      url: clip(snapshot.url),
      product: snapshot.product === 'cpq' ? 'cpq' : '',
      takenAt: Date.now(),
      truncated: !!snapshot.truncated,
      columns: snapshot.columns.slice(0, 40).map((c) => ({ header: clip(c.header), field: clip(c.field), quantity: !!c.quantity, price: !!c.price })),
      lines: snapshot.lines.slice(0, 50).map((l) => ({
        rowKey: clip(l.rowKey), rowLabel: clip(l.rowLabel), quantity: clip(l.quantity),
        prices: Object.fromEntries(Object.entries(l.prices || {}).slice(0, 20).map(([k, v]) => [clip(k), clip(v)])),
      })),
    };
    if (r.lineSnapshot.product) r.detectedProduct = r.lineSnapshot.product;
    await setLocal(KEY, r);
    return { ok: true };
  });
}
