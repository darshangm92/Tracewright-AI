// REC-10 Errors during the session (off by default): the page-world console script and network errors of the recorded
// tabs. Started at Start when "Capture errors" is on, stopped at Stop. Listeners are added while recording only, so
// normal browsing never wakes the worker; a worker restart during a recording restores them (`restoreErrorCapture`).
// Limitation (Phase 5 report): a failing request that arrives while the worker sleeps, with no other event to wake it,
// can be missed.

const SCRIPT_ID = 'tw-errors-main';
const MAIN_FILE = 'content/errors-main.js';
/** net::ERR_ABORTED is a request the page or a navigation cancelled itself, not an error. */
const IGNORED_ERRORS = /net::ERR_ABORTED/;
const REPEAT_MS = 2000;

let tabs = new Set();
let report = null;
let listening = false;
const recent = new Map();

/** REC-10 The URL without its query and fragment (session ids and record filters stay out). */
export function urlWithoutQuery(url) {
  try { const u = new URL(url); return u.origin + u.pathname; } catch { return String(url || '').split(/[?#]/)[0]; }
}

/**
 * REC-10 A network event to a `netError` step, or null when it is not one: status 400 or more, or a network error
 * other than a cancelled request. Repeats of the same request and result within 2 s are dropped (`seen` map).
 * Pure apart from the map; unit-tested.
 * @param {{method?:string, url:string, statusCode?:number, error?:string, type?:string, timeStamp?:number}} d
 * @param {Map<string, number>} seen
 */
export function netErrorEvent(d, seen) {
  const status = Number(d.statusCode) || 0;
  const error = d.error ? String(d.error) : '';
  if (error ? IGNORED_ERRORS.test(error) : status < 400) return null;
  if (!/^https?:/.test(d.url || '')) return null;
  const url = urlWithoutQuery(d.url);
  const key = `${d.method || 'GET'} ${url} ${status} ${error}`;
  const at = d.timeStamp || Date.now();
  if (seen) {
    if (seen.has(key) && at - seen.get(key) < REPEAT_MS) return null;
    seen.set(key, at);
    if (seen.size > 200) seen.delete(seen.keys().next().value);
  }
  return { type: 'netError', auto: true, method: String(d.method || 'GET'), urlWithoutQuery: url, status, error, resourceType: String(d.type || ''), ts: Math.round(at) };
}

function onCompleted(d) {
  if (!tabs.has(d.tabId) || !report) return;
  const e = netErrorEvent(d, recent);
  if (e) report(e, d.tabId);
}

function listen() {
  if (listening) return;
  chrome.webRequest.onCompleted.addListener(onCompleted, { urls: ['<all_urls>'] });
  chrome.webRequest.onErrorOccurred.addListener(onCompleted, { urls: ['<all_urls>'] });
  listening = true;
}

function unlisten() {
  if (!listening) return;
  chrome.webRequest.onCompleted.removeListener(onCompleted);
  chrome.webRequest.onErrorOccurred.removeListener(onCompleted);
  listening = false;
}

async function matches() {
  const granted = await chrome.permissions.contains({ origins: ['<all_urls>'] });
  if (granted) return ['<all_urls>'];
  const cs = (chrome.runtime.getManifest().content_scripts || [])[0];
  return cs ? cs.matches.slice() : [];
}

/**
 * REC-10 Start capturing for these tabs: register the page-world script for the next page loads, inject it into the
 * pages already open, and listen to their network errors.
 * @param {number[]} tabIds
 * @param {(event:object, tabId:number)=>void} onEvent
 */
export async function startErrorCapture(tabIds, onEvent) {
  tabs = new Set(tabIds);
  report = onEvent;
  listen();
  try { await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] }); } catch { /* not registered */ }
  await chrome.scripting.registerContentScripts([{
    id: SCRIPT_ID, matches: await matches(), js: [MAIN_FILE], world: 'MAIN', runAt: 'document_start', allFrames: true, persistAcrossSessions: false,
  }]);
  for (const tabId of tabIds) await injectInto(tabId);
}

/** REC-10 / REC-12 A followed tab joins the capture. */
export async function addErrorTab(tabId) {
  if (!report) return;
  tabs.add(tabId);
  await injectInto(tabId);
}

async function injectInto(tabId) {
  try { await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: [MAIN_FILE], world: 'MAIN' }); } catch { /* page not scriptable */ }
}

export async function stopErrorCapture() {
  tabs = new Set();
  report = null;
  recent.clear();
  unlisten();
  try { await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] }); } catch { /* not registered */ }
}

/** After a worker restart: listen again for an active recording with "Capture errors" on. */
export function restoreErrorCapture(tabIds, onEvent) {
  tabs = new Set(tabIds);
  report = onEvent;
  listen();
}
