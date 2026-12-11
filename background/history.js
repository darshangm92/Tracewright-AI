// GEN-13 run history in IndexedDB (store `runs`). Owner decision 31: an entry is the run's latest state, kept up to
// date from every change to the current results (the worker follows chrome.storage), with the original model output,
// the review, the settings used, usage and cost, and timestamps. Open makes an entry the current results; switching
// never discards edits, because the current run is already saved here.
import { STORAGE_KEYS, HISTORY_MAX } from '../shared/constants.js';
import { compareRuns } from '../shared/run-compare.js';
import { masking } from '../shared/dual.js';
import { idbGet, idbGetAll, idbPut, idbDelete, STORES } from './idb.js';
import { getLocal, setLocal, serial } from './store.js';

/** GEN-13 The list row for an entry (no case payload). */
function summaryOf(e) {
  const r = e.results || {};
  return {
    id: e.id,
    name: e.name || '',
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
    model: r.model || '',
    caseCount: (r.testCases || []).length,
    originalCount: r.original ? (r.original.testCases || []).length : null,
    overallScore: r.review ? r.review.overallScore : null,
    costUsd: r.costUsd === undefined ? null : r.costUsd,
    // Owner decision 37: model, token usage, call count and cost (null = unknown, never zero).
    calls: (r.calls || []).length,
    tokens: r.usage ? (r.usage.inputTokens || 0) + (r.usage.outputTokens || 0) : null,
    context: r.context ? { objectApiName: r.context.objectApiName || '', pageType: r.context.pageType || '' } : {},
    edits: (r.changeLog || []).length,
  };
}

/** Owner decision 31: save the current results as their run's entry; the oldest entries past 20 are deleted. */
export async function syncFromResults(results) {
  if (!results || !results.id || !Array.isArray(results.testCases)) return;
  await serial(async () => {
    const existing = await idbGet(STORES.runs, results.id);
    const entry = {
      id: results.id,
      name: results.name || (existing && existing.name) || '',
      createdAt: results.createdAt || (existing && existing.createdAt) || Date.now(),
      updatedAt: results.updatedAt || Date.now(),
      // `pending` (an unaccepted regeneration) is not part of the run's state.
      results: { ...results, pending: undefined },
    };
    await idbPut(STORES.runs, entry);
    const all = await idbGetAll(STORES.runs);
    all.sort((a, b) => b.createdAt - a.createdAt);
    for (const old of all.slice(HISTORY_MAX)) if (old.id !== results.id) await idbDelete(STORES.runs, old.id);
  });
}

export async function listRuns() {
  // The current run is saved first, so the list never lags behind the debounced sync.
  const cur = await getLocal(STORAGE_KEYS.results);
  if (cur) await syncFromResults(cur);
  const all = await idbGetAll(STORES.runs);
  all.sort((a, b) => b.createdAt - a.createdAt);
  return { ok: true, runs: all.map(summaryOf), currentId: cur ? cur.id : null };
}

export async function getRun(id) {
  const e = await idbGet(STORES.runs, id);
  return e ? { ok: true, entry: e } : { ok: false, error: 'That run is no longer in the history.' };
}

/** GEN-13 Open: the entry becomes the current results. The current run is already in the history. */
export async function openRun(id) {
  const e = await idbGet(STORES.runs, id);
  if (!e) return { ok: false, error: 'That run is no longer in the history.' };
  const cur = await getLocal(STORAGE_KEYS.results);
  if (cur && cur.id && cur.id !== id) await syncFromResults(cur);
  await setLocal(STORAGE_KEYS.results, { ...e.results, name: e.name || e.results.name || '' });
  await chrome.storage.local.remove(STORAGE_KEYS.resultsUndo);
  return { ok: true };
}

export async function renameRun(id, name) {
  const clean = String(name || '').trim().slice(0, 120);
  const e = await idbGet(STORES.runs, id);
  if (!e) return { ok: false, error: 'That run is no longer in the history.' };
  await idbPut(STORES.runs, { ...e, name: clean, results: { ...e.results, name: clean } });
  const cur = await getLocal(STORAGE_KEYS.results);
  if (cur && cur.id === id) await setLocal(STORAGE_KEYS.results, { ...cur, name: clean });
  return { ok: true };
}

/** GEN-13 Delete. Deleting the current run also clears the current results (the panel says so before). */
export async function deleteRun(id) {
  await idbDelete(STORES.runs, id);
  const cur = await getLocal(STORAGE_KEYS.results);
  if (cur && cur.id === id) await chrome.storage.local.remove([STORAGE_KEYS.results, STORAGE_KEYS.resultsUndo]);
  return { ok: true };
}

/** GEN-13 Compare two entries: added, removed, changed titles (and changed content), matched by case ID. */
export async function compare(aId, bId, unmask) {
  const [a, b] = await Promise.all([idbGet(STORES.runs, aId), idbGet(STORES.runs, bId)]);
  if (!a || !b) return { ok: false, error: 'One of the runs is no longer in the history.' };
  const [older, newer] = a.createdAt <= b.createdAt ? [a, b] : [b, a];
  // Owner decision 11: each run restores its own placeholders, only for local display.
  const cases = (e) => (unmask ? masking.unmaskDeep(e.results.testCases, e.results.maskMap || []) : e.results.testCases);
  return { ok: true, a: summaryOf(older), b: summaryOf(newer), diff: compareRuns(cases(older), cases(newer)) };
}
