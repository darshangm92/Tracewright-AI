// Storage helpers for the service worker. CON-06: all state lives in chrome.storage, never only in memory.
import { STORAGE_KEYS } from '../shared/constants.js';
import { mergeSettings } from '../shared/settings.js';
import { sfConfig, sfUrl } from '../shared/dual.js';
import { encryptKey, decryptKey, passphraseProblem } from '../shared/crypto-key.js';
import { INITIAL_KEY_STATE, keySaved, afterRequest } from '../shared/key-state.js';
import { CLOUD_PROVIDERS, keyStorageNames } from '../shared/providers.js';

const local = chrome.storage.local;
const session = chrome.storage.session;

/** Serialize read-modify-write sequences so concurrent events never overwrite each other. */
let chain = Promise.resolve();
export function serial(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

export async function getLocal(key) {
  const o = await local.get(key);
  return o[key];
}

export async function setLocal(key, value) {
  await local.set({ [key]: value });
}

export async function getSettings() {
  return mergeSettings(await getLocal(STORAGE_KEYS.settings));
}

/** Effective Salesforce config: defaults, user JSON overrides, then the editable unstable list. */
export function effectiveSfConfig(settings) {
  const merged = sfUrl.mergeConfig(sfConfig, settings.sfConfigOverrides || {});
  return { ...merged, unstablePatterns: settings.unstablePatterns && settings.unstablePatterns.length ? settings.unstablePatterns : merged.unstablePatterns };
}

/**
 * SEC-01 Key storage. "Remember key" on: chrome.storage.local; off: chrome.storage.session.
 * The session area keeps its default TRUSTED_CONTEXTS access level, so content scripts cannot read it.
 * With a passphrase (remembered keys only, plan assumption 6) local storage holds only the encrypted blob; the
 * decrypted key is kept in session storage after unlock, so it is gone when the browser closes.
 * LLM-13 / decision 65: one key per cloud provider, each with its own storage names (Groq keeps the names it had),
 * remember choice, passphrase and "Key rejected" state.
 * @param {string} key
 * @param {boolean} remember
 * @param {string} [passphrase]
 * @param {string} [provider] a cloud provider id (default Groq)
 */
export async function saveApiKey(key, remember, passphrase, provider = 'groq') {
  const n = names(provider);
  const k = String(key || '').trim();
  if (passphrase && !remember) throw new Error('Encryption needs "Remember key on this computer".');
  if (passphrase) { const p = passphraseProblem(passphrase); if (p) throw new Error(p); }
  await session.remove(n.plain);
  await local.remove([n.plain, n.enc]);
  if (!k) return;
  if (remember && passphrase) {
    await local.set({ [n.enc]: await encryptKey(k, passphrase) });
    await session.set({ [n.plain]: k });
  } else if (remember) await local.set({ [n.plain]: k });
  else await session.set({ [n.plain]: k });
}

/** LLM-13 The storage names of a provider's key; an unknown provider is refused (nothing is read or written). */
function names(provider) {
  if (!CLOUD_PROVIDERS.includes(provider)) throw new Error('Unknown model provider.');
  return keyStorageNames(provider);
}

/**
 * SEC-01 / UX-04 / owner decision 62 Save the key (as saveApiKey) and start a new key version, which clears "Key
 * rejected". The version is bumped after the key is stored, so a request that read the old version and the new key
 * is never attributed to the new key.
 */
export async function saveApiKeyAndVersion(key, remember, passphrase, provider = 'groq') {
  await saveApiKey(key, remember, passphrase, provider);
  const st = names(provider).state;
  await serial(async () => { await setLocal(st, keySaved(await getLocal(st))); });
}

/** UX-04 / owner decision 62 The version of the stored key now. Read it before reading the key for a request. */
export async function keyVersion(provider = 'groq') {
  const ks = await getLocal(names(provider).state);
  return (ks && ks.version) || 0;
}

/**
 * UX-04 / owner decision 62 Record what a request made with the key of `version` says about that key.
 * @param {number} version
 * @param {'rejected'|'accepted'|null} outcome from authOutcome()
 * @param {string} [provider]
 */
export async function noteKeyOutcome(version, outcome, provider = 'groq') {
  if (!outcome) return;
  const st = names(provider).state;
  await serial(async () => {
    const cur = await getLocal(st);
    const next = afterRequest(cur, version, outcome);
    if (next !== (cur || INITIAL_KEY_STATE)) await setLocal(st, next);
  });
}

/** SEC-01 The key for a call: the session copy (session-only or unlocked), else a plain remembered key; '' when locked. */
export async function getApiKey(provider = 'groq') {
  const n = names(provider);
  const s = await session.get(n.plain);
  if (s[n.plain]) return s[n.plain];
  const l = await local.get(n.plain);
  return l[n.plain] || '';
}

/** SEC-01 / UX-04 `{saved, where, encrypted, locked, rejected}`. Never returns the key. */
export async function keyStatus(provider = 'groq') {
  const n = names(provider);
  const s = await session.get(n.plain);
  const l = await local.get([n.plain, n.enc, n.state]);
  // Owner decision 62: "Key rejected" applies only while a key is saved.
  const rejected = !!(l[n.state] && l[n.state].rejected);
  if (l[n.enc]) return { saved: true, where: 'local', encrypted: true, locked: !s[n.plain], rejected };
  if (s[n.plain]) return { saved: true, where: 'session', encrypted: false, locked: false, rejected };
  if (l[n.plain]) return { saved: true, where: 'local', encrypted: false, locked: false, rejected };
  return { saved: false, where: '', encrypted: false, locked: false, rejected: false };
}

/** LLM-13 The key status of every cloud provider, by id. Never returns a key. */
export async function allKeyStatus() {
  const out = {};
  for (const p of CLOUD_PROVIDERS) out[p] = await keyStatus(p);
  return out;
}

/**
 * LLM-13 Every cloud provider's key status and model list, the fifth argument of availableModels(), so the worker's
 * reviewer and judge checks see the same models as the panel's pickers.
 */
export async function cloudModels() {
  return { keys: await allKeyStatus(), caches: (await getLocal(STORAGE_KEYS.providerModels)) || {} };
}

/** SEC-01 Unlock once per browser session: decrypt into session storage. */
export async function unlockKey(passphrase, provider = 'groq') {
  const n = names(provider);
  const blob = await getLocal(n.enc);
  if (!blob) throw new Error('There is no encrypted key to unlock.');
  const k = await decryptKey(blob, passphrase);
  await session.set({ [n.plain]: k });
}

/** SEC-01 Forget the decrypted copy now (the encrypted key stays). */
export async function lockKey(provider = 'groq') {
  const n = names(provider);
  if (await getLocal(n.enc)) await session.remove(n.plain);
}

/** SEC-01 Encrypt the remembered key, or re-encrypt it with a new passphrase (the key must be readable now). */
export async function encryptStoredKey(passphrase, provider = 'groq') {
  const st = await keyStatus(provider);
  if (!st.saved || st.where !== 'local') throw new Error('Save the key with "Remember key on this computer" first.');
  if (st.locked) throw new Error('Unlock the key first.');
  await saveApiKey(await getApiKey(provider), true, passphrase, provider);
}

/** SEC-01 Remove encryption: the unlocked key is remembered in plain local storage again. */
export async function decryptStoredKey(provider = 'groq') {
  const st = await keyStatus(provider);
  if (!st.encrypted) return;
  if (st.locked) throw new Error('Unlock the key first.');
  await saveApiKey(await getApiKey(provider), true, undefined, provider);
}

/** LLM-05 capability cache adapter for the Groq client. */
export const capabilityCache = {
  async get(model) {
    const all = (await getLocal(STORAGE_KEYS.capabilities)) || {};
    return all[model] || {};
  },
  async set(model, patch) {
    await serial(async () => {
      const all = (await getLocal(STORAGE_KEYS.capabilities)) || {};
      all[model] = { ...(all[model] || {}), ...patch, updatedAt: new Date().toISOString() };
      await setLocal(STORAGE_KEYS.capabilities, all);
    });
  },
};
