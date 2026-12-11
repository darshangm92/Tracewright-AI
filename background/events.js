// Pure rules for recorded events, used by the recorder (REC-01, REC-05, REC-06, REC-13, REC-14). No chrome.* access:
// unit-tested.
import { observe, assertUi } from '../shared/dual.js';
import { EVENT_TYPES, AUTO_EVENT_TYPES } from '../shared/constants.js';

/** Identity of a target for REC-01 change merging. */
export function targetKey(e) {
  const top = e.target && e.target.candidates && e.target.candidates[0];
  return JSON.stringify([
    e.frame && e.frame.frameId,
    (e.framePath || []).map((f) => f.selector),
    ((e.target && e.target.shadowPath) || []).map((s) => s.host),
    top ? [top.strategy, top.value, top.name || ''] : (e.target && e.target.tag),
  ]);
}

/**
 * REC-05 / REC-06 Check `assert` and `observe` events from a content script; other types pass unchanged.
 * Returns null for an event that must not be stored.
 */
export function normalizeEvent(event) {
  if (!event || typeof event !== 'object') return null;
  if (event.type === 'assert') return assertUi.normalizeAssert(event);
  if (event.type === 'observe') return observe.normalizeObservation(event);
  if (!EVENT_TYPES.includes(event.type)) return null;
  const clip = (v, n = 500) => String(v == null ? '' : v).slice(0, n);
  switch (event.type) {
    case 'pickDate': return { ...event, value: clip(event.value) };
    case 'gridEdit': {
      const out = { ...event };
      for (const k of ['rowKey', 'rowLabel', 'column', 'columnField', 'rowKeyColumn', 'gridName']) out[k] = clip(event[k], 200);
      out.oldValue = clip(event.oldValue);
      out.newValue = clip(event.newValue);
      return out;
    }
    case 'upload': {
      const files = Array.isArray(event.files) ? event.files.slice(0, 20).map((f) => ({ name: clip(f && f.name, 200), size: Number(f && f.size) || 0 })) : [];
      return { ...event, files };
    }
    case 'hover': return { ...event, popup: ['menu', 'tooltip', 'dialog'].includes(event.popup) ? event.popup : '' };
    case 'drag': return event.dropTarget && typeof event.dropTarget === 'object' ? event : null;
    case 'note': return null; // notes come from the step editor only, never from a page
    // REC-10: an error report from the page world (kind and text only, cut to 300) or from the worker.
    case 'consoleError': return { ...event, kind: ['console', 'error', 'rejection'].includes(event.kind) ? event.kind : 'console', message: clip(event.message, 300), auto: true, target: null };
    case 'netError': return { type: 'netError', ts: event.ts, url: '', auto: true, method: clip(event.method, 10), urlWithoutQuery: clip(event.urlWithoutQuery, 500), status: Number(event.status) || 0, error: clip(event.error, 200), resourceType: clip(event.resourceType, 30) };
    default: return event;
  }
}

/** Index of the last user event before `from` (observations skipped), or -1. */
function lastUserIndex(events, from) {
  for (let i = from; i >= 0; i--) if (!AUTO_EVENT_TYPES.includes(events[i].type)) return i;
  return -1;
}

/**
 * REC-13 Fold a new event into the list (mutates `events`):
 * - `dblclick` replaces the clicks on the same target recorded just before it (at most two, within 600 ms);
 * - `pickDate` replaces the clicks inside the date picker (`inDatePicker`) recorded just before it in the same frame
 *   (at most `pickerClicks`). If no value change followed, those clicks were already kept (plan assumption 7).
 *   With `foldOpener` (owner decision 28) the click that opened the picker, just before those, is folded too.
 * Anything else is appended.
 * @param {object[]} events
 * @param {any} e
 */
export function foldEvent(events, e) {
  if (e.type === 'dblclick') {
    const key = targetKey(e);
    for (let n = 0; n < 2; n++) {
      const i = lastUserIndex(events, events.length - 1);
      const prev = i >= 0 ? events[i] : null;
      if (!prev || prev.type !== 'click' || targetKey(prev) !== key || (e.ts || 0) - (prev.ts || 0) > 600) break;
      events.splice(i, 1);
    }
  }
  if (e.type === 'pickDate' && e.pickerClicks > 0) {
    const frame = e.frame && e.frame.frameId;
    let left = e.pickerClicks;
    for (let i = events.length - 1; i >= 0 && left > 0; i--) {
      const p = events[i];
      if (AUTO_EVENT_TYPES.includes(p.type)) continue;
      if (p.type !== 'click' || !p.inDatePicker || (p.frame && p.frame.frameId) !== frame) break;
      events.splice(i, 1);
      left--;
    }
    if (left === 0 && e.foldOpener) {
      const i = lastUserIndex(events, events.length - 1);
      const p = i >= 0 ? events[i] : null;
      if (p && p.type === 'click' && !p.inDatePicker && (p.frame && p.frame.frameId) === frame) events.splice(i, 1);
    }
  }
  events.push(e);
}

/**
 * REC-01 The event a new change may merge into: the last user event. REC-06 observations (a toast between two edits
 * of the same field) are skipped, so they never count as the "last change".
 */
export function mergeTarget(events) {
  for (let i = events.length - 1; i >= 0; i--) if (!AUTO_EVENT_TYPES.includes(events[i].type)) return events[i];
  return null;
}

