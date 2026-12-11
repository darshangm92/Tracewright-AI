// REC-09 Screenshots (off by default; owner decisions 38 and 39). After each recorded user step: wait 400 ms, then
// chrome.tabs.captureVisibleTab (JPEG, quality 60), at most 2 captures per second. Masked fields are blacked out
// before anything is stored. Stored in IndexedDB keyed by the step's event id; never sent to Groq (decision 39).
import { idbPut, idbGetAll, idbDelete, idbClear, STORES } from './idb.js';
import { deviceRects, pruneShots, SHOT_DELAY_MS, SHOT_MIN_GAP_MS, SHOT_QUALITY } from '../shared/screenshots.js';

/** @type {{recordingId:string, eventId:string, tabId:number, windowId:number, due:number}|null} */
let pending = null;
let timer = null;
let lastAt = 0;
let hooks = null;

/**
 * Wiring from the recorder: whether capture is still wanted for a recording, what to do when the permission is gone,
 * and the retention caps.
 * @param {{stillOn:(recordingId:string)=>Promise<boolean>, permissionLost:()=>Promise<void>, caps:()=>Promise<{maxBytes:number, maxAgeMs:number}>}} h
 */
export function setScreenshotHooks(h) { hooks = h; }

async function meta(m) {
  await idbPut(STORES.shotMeta, { size: 0, width: 0, height: 0, masked: 0, ...m, id: m.eventId, capturedAt: Date.now() });
}

/**
 * REC-09 Schedule a capture for a step. One capture waits at a time: a newer step replaces it, and the replaced step
 * is marked "no screenshot (rate)".
 */
export function scheduleCapture(job) {
  if (pending && pending.eventId !== job.eventId) meta({ recordingId: pending.recordingId, eventId: pending.eventId, status: 'skipped', reason: 'rate' }).catch(() => {});
  pending = { ...job, due: Date.now() + SHOT_DELAY_MS };
  arm();
}

function arm() {
  if (timer || !pending) return;
  const at = Math.max(pending.due, lastAt + SHOT_MIN_GAP_MS);
  timer = setTimeout(() => {
    timer = null;
    const job = pending;
    pending = null;
    if (job) capture(job).catch(() => {}).finally(arm);
  }, Math.max(0, at - Date.now()));
}

/** The masked-field rectangles of every frame, with whole-frame rectangles for child frames that hold one. */
async function maskRects(tabId) {
  const frames = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => (globalThis.TW && globalThis.TW.screen ? globalThis.TW.screen.maskedRects() : null),
  });
  const top = frames.find((f) => f.frameId === 0);
  const t = top && top.result;
  if (!t) return { ok: false, reason: 'error' };
  const rects = t.rects.slice();
  for (const f of frames) {
    if (f.frameId === 0 || !f.result || !f.result.rects.length) continue;
    const sel = f.result.framePath && f.result.framePath[0] && !f.result.framePath[0].unresolved ? f.result.framePath[0].selector : '';
    if (!sel) return { ok: false, reason: 'maskedFrame' };
    const [r] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: (s) => globalThis.TW.screen.frameRect(s), args: [sel] });
    if (!r || !r.result) return { ok: false, reason: 'maskedFrame' };
    rects.push(r.result);
  }
  return { ok: true, rects, viewport: t.viewport };
}

/** REC-09 One capture: checks, rectangles, capture, blackout, store, prune. */
async function capture(job) {
  if (!hooks || !(await hooks.stillOn(job.recordingId))) return;
  const base = { recordingId: job.recordingId, eventId: job.eventId };
  // Owner decision 38: never capture once the permission is gone; the recording goes on without screenshots.
  if (!(await chrome.permissions.contains({ origins: ['<all_urls>'] }))) {
    await meta({ ...base, status: 'skipped', reason: 'permission' });
    await hooks.permissionLost();
    return;
  }
  let tab;
  try { tab = await chrome.tabs.get(job.tabId); } catch { return; }
  if (!tab.active) { await meta({ ...base, status: 'skipped', reason: 'hidden' }); return; }
  let mr;
  try { mr = await maskRects(job.tabId); } catch { mr = { ok: false, reason: 'error' }; }
  if (!mr.ok) { await meta({ ...base, status: 'skipped', reason: mr.reason }); return; }
  let dataUrl;
  lastAt = Date.now();
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: SHOT_QUALITY });
  } catch {
    await meta({ ...base, status: 'skipped', reason: 'error' });
    return;
  }
  let blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const size = { w: bmp.width, h: bmp.height };
  const boxes = deviceRects(mr.rects, mr.viewport, size);
  if (boxes.length) {
    const canvas = new OffscreenCanvas(size.w, size.h);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    ctx.fillStyle = '#000';
    for (const b of boxes) ctx.fillRect(b.x, b.y, b.w, b.h);
    blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: SHOT_QUALITY / 100 });
  }
  bmp.close();
  await idbPut(STORES.shots, { id: job.eventId, blob });
  await meta({ ...base, status: 'ok', size: blob.size, width: size.w, height: size.h, masked: boxes.length });
  await prune();
}

/** REC-09 / SEC-08 Apply the size and age caps (metadata only). */
export async function prune() {
  if (!hooks) return;
  const caps = await hooks.caps();
  const metas = await idbGetAll(STORES.shotMeta);
  const okOnly = metas.filter((m) => m.status === 'ok');
  const drop = new Set(pruneShots(okOnly, { ...caps, now: Date.now() }));
  // Skip records ("no screenshot") follow the age cap only.
  for (const m of metas) if (m.status !== 'ok' && caps.maxAgeMs > 0 && Date.now() - m.capturedAt > caps.maxAgeMs) drop.add(m.id);
  for (const id of drop) {
    await idbDelete(STORES.shots, id);
    await idbDelete(STORES.shotMeta, id);
  }
}

/** SEC-08 Settings > "Delete all screenshots". */
export async function deleteAllShots() {
  await idbClear(STORES.shots);
  await idbClear(STORES.shotMeta);
}
