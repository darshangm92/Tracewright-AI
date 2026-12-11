// The shared model-call wrapper for the worker (owner decision 34, approved with decisions 30 to 34): every
// model-backed job opens one run here. Storage, the key and the capability cache are wired in; the logic is in
// llm/run.js (pure, unit-tested).
import { STORAGE_KEYS } from '../shared/constants.js';
import { callModel, LlmError } from './llm/groq.js';
import { addUsage, monthSpent } from './llm/usage.js';
import { createRun } from './llm/run.js';
import { getApiKey, getLocal, setLocal, serial, capabilityCache, keyStatus, keyVersion, noteKeyOutcome } from './store.js';
import { authOutcome } from '../shared/key-state.js';
import { CLOUD_PROVIDERS, providerOf, providerInfo, hostPermissionFor } from '../shared/providers.js';

/**
 * Open a run for one user-initiated operation. `approval` is what the panel's budget dialog returned (job params
 * `budget`); the run refuses to start when a cap needs a confirmation that was not given.
 * @param {{signal:AbortSignal, progress:(s:string, data?:object)=>void}} ctx
 * @param {{settings:any, estimate:any, approval?:any}} o
 */
export async function openRun(ctx, o) {
  // UX-04 / owner decision 62: the key version is read before the key, so an answer is attributed to this key only.
  // LLM-13: one key, version and lock state per cloud provider.
  const versions = {};
  const keys = {};
  const keyMessages = {};
  for (const p of CLOUD_PROVIDERS) {
    versions[p] = await keyVersion(p);
    keys[p] = await getApiKey(p);
    // SEC-01 an encrypted key that is not unlocked in this browser session. LLM-10: only a provider's calls need its
    // key, so the run checks it per call; a run of local models works without any.
    if (!keys[p] && (await keyStatus(p)).locked) keyMessages[p] = `Your ${providerInfo(p).label} key is locked. Unlock it in Settings.`;
  }
  const totals = await getLocal(STORAGE_KEYS.usage);
  return createRun({
    settings: o.settings,
    keys,
    keyMessages,
    // Owner decision 50: named in the Ollama origin message (OLLAMA_ORIGINS=chrome-extension://<id>).
    extensionOrigin: new URL(chrome.runtime.getURL('')).origin,
    monthSpentUsd: monthSpent(totals),
    estimate: o.estimate,
    approval: o.approval || null,
    callModel: (req, deps) => attributed(req, deps, versions),
    caps: capabilityCache,
    signal: ctx.signal,
    progress: ctx.progress,
    // LLM-09 every call goes into the monthly totals, including calls of a run that later fails.
    recordUsage: (rec) => serial(async () => {
      const t = await getLocal(STORAGE_KEYS.usage);
      await setLocal(STORAGE_KEYS.usage, addUsage(t, rec));
    }),
  });
}

/**
 * SEC-05 / LLM-13 Refuse before any request when a provider's optional host permission is missing (it is asked for
 * when the key is saved, and the user may have removed it in Chrome since).
 * @param {string} provider
 * @param {any} settings
 */
export async function checkHostAccess(provider, settings) {
  const perm = hostPermissionFor(provider, settings);
  if (perm && !(await chrome.permissions.contains({ origins: [perm] }))) {
    const info = providerInfo(provider);
    throw new LlmError('permission', `Tracewright has no access to ${info.host}, so nothing was sent. In Settings, choose ${info.label} under API keys and save the key again to allow it.`);
  }
}

/**
 * UX-04 / owner decision 62 One model call; a provider's answer that rejects the key (HTTP 401 or 403) marks that
 * provider's stored key rejected, a success clears that. Local models and calls without the stored key change nothing.
 */
async function attributed(req, deps, versions) {
  const provider = providerOf(req.model);
  const local = provider === 'local';
  if (!local) await checkHostAccess(provider, deps && deps.settings);
  const version = versions[provider] || 0;
  const usedStoredKey = !!(deps && deps.apiKey);
  try {
    const res = await callModel(req, deps);
    if (!local) await noteKeyOutcome(version, authOutcome({ ok: true, local, usedStoredKey }), provider).catch(() => {});
    return res;
  } catch (e) {
    if (!local) await noteKeyOutcome(version, authOutcome({ ok: false, error: e, local, usedStoredKey }), provider).catch(() => {});
    throw e;
  }
}
