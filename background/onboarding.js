// UX-02 / owner decision 60 Getting-started milestones, owned by the worker and stored apart from recording and run
// state (STORAGE_KEYS.milestones): clearing the recording or the results never unticks them. Each milestone is stored
// only from state the worker checks itself; none is fabricated from guesses about earlier activity.
import { STORAGE_KEYS, DEFAULT_MODELS } from '../shared/constants.js';
import { sfUrl } from '../shared/dual.js';
import { initialMilestones, withMilestone, SUPPORTED_ORG_TYPES, MIN_RECORDED_STEPS } from '../shared/onboarding.js';
import { availableModels, isLocalModel } from '../shared/local-model.js';
import { getLocal, setLocal, serial, getSettings, effectiveSfConfig, allKeyStatus } from './store.js';
import { idbCount, STORES } from './idb.js';

async function countOrNull(store) {
  try { return await idbCount(store); } catch { return null; }
}

/** Number of model calls in the usage totals (Groq and local). */
function usageCalls(totals) {
  if (!totals || !totals.months) return 0;
  return Object.values(totals.months).reduce((n, m) => n + (m.calls || 0) + ((m.local && m.local.calls) || 0), 0);
}

/**
 * UX-02 / owner decision 60 The milestones record, created once. An existing user (evidence of a recording or run
 * before this version) does not see the card automatically.
 */
export async function ensureMilestones() {
  const have = await getLocal(STORAGE_KEYS.milestones);
  if (have) return have;
  const rec = await getLocal(STORAGE_KEYS.recording);
  const results = await getLocal(STORAGE_KEYS.results);
  const evidence = {
    recordingSteps: rec && Array.isArray(rec.events) ? rec.events.length : 0,
    resultCases: results && Array.isArray(results.testCases) ? results.testCases.length : 0,
    libraryCount: await countOrNull(STORES.recordings),
    historyCount: await countOrNull(STORES.runs),
    usageCalls: usageCalls(await getLocal(STORAGE_KEYS.usage)),
  };
  return serial(async () => {
    const again = await getLocal(STORAGE_KEYS.milestones);
    if (again) return again;
    const m = initialMilestones(evidence);
    await setLocal(STORAGE_KEYS.milestones, m);
    return m;
  });
}

/** UX-02 / owner decision 60 Store one milestone (first time wins). */
async function store(id) {
  await ensureMilestones();
  return serial(async () => {
    const cur = await getLocal(STORAGE_KEYS.milestones);
    const next = withMilestone(cur, id);
    if (next !== cur) await setLocal(STORAGE_KEYS.milestones, next);
    return next;
  });
}

/** UX-02 step 2: a stopped recording with at least 3 steps. Called by the recorder on Stop. */
export async function recordingStopped(rec) {
  if (rec && Array.isArray(rec.events) && rec.events.length >= MIN_RECORDED_STEPS) await store('recorded');
}

/** UX-02 step 4: a test case generation finished with cases, with any provider. Called when the job is done. */
export async function generationDone() {
  const r = await getLocal(STORAGE_KEYS.results);
  if (r && Array.isArray(r.testCases) && r.testCases.length) await store('generated');
}

/**
 * UX-02 steps 1 and 3, asked by the panel when it sees them live; checked here again before storing.
 * - 'org': the tab is on a Sandbox, Developer, scratch or Trailhead org.
 * - 'provider': a Groq key is saved, or the local provider is on and its model list is loaded.
 * @param {{id:string, tabId?:number}} msg
 */
export async function markFromPanel(msg) {
  if (msg.id === 'org') {
    let url = '';
    try { url = (await chrome.tabs.get(Number(msg.tabId))).url || ''; } catch { url = ''; }
    const org = sfUrl.detectOrg(url, effectiveSfConfig(await getSettings()));
    if (!SUPPORTED_ORG_TYPES.includes(org.orgType)) return { ok: false, error: 'This tab is not on a supported org.' };
  } else if (msg.id === 'provider') {
    const settings = await getSettings();
    const local = availableModels(null, await getLocal(STORAGE_KEYS.localModels), settings, DEFAULT_MODELS).some(isLocalModel);
    // LLM-13 / decision 65: a key of any cloud provider counts.
    const anyKey = Object.values(await allKeyStatus()).some((k) => k.saved);
    if (!anyKey && !local) return { ok: false, error: 'No API key is saved and no local model is ready.' };
  } else {
    return { ok: false, error: 'Unknown milestone.' };
  }
  return { ok: true, milestones: await store(msg.id) };
}
