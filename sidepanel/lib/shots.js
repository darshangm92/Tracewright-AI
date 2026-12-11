// REC-09 Screenshots in the panel: read straight from IndexedDB (the panel shares the extension origin; Blobs cannot
// cross runtime messages). Object URLs are cached per step and revoked when the step's screenshot goes away.
// Owner decision 39: screenshots are local only; nothing here sends them anywhere.
import { idbGet, idbGetAll, STORES } from '../../background/idb.js';
import { SKIP_TEXT } from '../../shared/screenshots.js';

/** @type {Map<string, any>} event id -> metadata (status ok or skipped) */
let index = new Map();
const urls = new Map();

/** Reload the metadata for these event ids. Returns true when anything changed. */
export async function refreshShots(eventIds) {
  let metas = [];
  try { metas = await idbGetAll(STORES.shotMeta); } catch { metas = []; }
  const want = new Set(eventIds);
  const next = new Map(metas.filter((m) => want.has(m.id)).map((m) => [m.id, m]));
  const before = JSON.stringify([...index.entries()].map(([k, v]) => [k, v.status, v.capturedAt]));
  const after = JSON.stringify([...next.entries()].map(([k, v]) => [k, v.status, v.capturedAt]));
  for (const [id, u] of urls) {
    const m = next.get(id);
    if (!m || m.status !== 'ok' || m.capturedAt !== u.capturedAt) { URL.revokeObjectURL(u.url); urls.delete(id); }
  }
  index = next;
  return before !== after;
}

/** Metadata for one step, or null. */
export function shotMeta(eventId) {
  return index.get(eventId) || null;
}

/** Text for a step without a screenshot. */
export function skipText(meta) {
  return meta && meta.status !== 'ok' ? SKIP_TEXT[meta.reason] || SKIP_TEXT.error : '';
}

/** An object URL for a step's screenshot (created once). */
export async function shotUrl(eventId) {
  const m = index.get(eventId);
  if (!m || m.status !== 'ok') return '';
  const cached = urls.get(eventId);
  if (cached && cached.capturedAt === m.capturedAt) return cached.url;
  const rec = await idbGet(STORES.shots, eventId);
  if (!rec || !rec.blob) return '';
  const url = URL.createObjectURL(rec.blob);
  urls.set(eventId, { url, capturedAt: m.capturedAt });
  return url;
}

/** The stored image itself (bug report downloads, EXP-08). */
export async function shotBlob(eventId) {
  const rec = await idbGet(STORES.shots, eventId);
  return rec && rec.blob ? rec.blob : null;
}

/** All screenshot metadata (Settings: usage). */
export async function allShotMeta() {
  try { return await idbGetAll(STORES.shotMeta); } catch { return []; }
}
