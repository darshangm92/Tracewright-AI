// LLM-10 optional local provider (Phase 6, owner decisions 2, 49 and 50): Ollama's OpenAI-compatible API on this
// computer only. Pure module (no chrome.*, no DOM): used by the worker, the panel and the unit tests.
//
// A local model is chosen like any other model; its id carries the provider: `local:<name as Ollama lists it>`, for
// example `local:llama3.2:3b`. Groq ids never start with `local:`. Other cloud providers' ids carry their own prefix
// (LLM-13, shared/providers.js).
import { CLOUD_PROVIDERS, providerOf, providerModelName, providerShort, providerModels, missingKeys } from './providers.js';
import { sameUnderlyingModel } from './model-identity.js';

export const LOCAL_PREFIX = 'local:';
/** LLM-10 default: Ollama's OpenAI-compatible base URL. */
export const DEFAULT_LOCAL_URL = 'http://localhost:11434/v1';
/** Owner decision 50: loopback only. `hostname` as the URL parser gives it (IPv6 in brackets). */
export const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
/** SEC-05 / LLM-10: the IPv6 loopback is an optional host permission, requested when the user enters a [::1] URL. */
export const IPV6_LOOPBACK_PERMISSION = 'http://[::1]/*';
/** Owner decision 49: a local call has a known price of $0, never "unknown". */
export const LOCAL_PRICE = Object.freeze({ model: 'local', input: 0, output: 0, verified: true, local: true });

/** LLM-10 Is this model id a local (Ollama) model? */
export function isLocalModel(id) {
  return typeof id === 'string' && id.startsWith(LOCAL_PREFIX) && id.length > LOCAL_PREFIX.length;
}

/** LLM-10 The name Ollama knows a local model by (`local:llama3.2:3b` gives `llama3.2:3b`). */
export function localModelName(id) {
  return isLocalModel(id) ? id.slice(LOCAL_PREFIX.length) : String(id || '');
}

/** LLM-10 The model id for an Ollama model name. */
export function toLocalModelId(name) {
  return `${LOCAL_PREFIX}${name}`;
}

/**
 * GEN-09 / TOOL-03 owner decisions 55 and 42: the effective provider-and-model identity of a model id, used to tell
 * whether two ids name the same model (never the displayed name). Groq: `groq:<id>`. Local: `local:<name>` as
 * Ollama resolves it: the default registry and `library/` namespace are dropped and a name without a tag gets
 * `:latest`, so `local:llama3.2`, `local:llama3.2:latest` and `local:library/llama3.2:latest` are one model. Ollama
 * model names are case-insensitive; Groq ids are compared case-insensitively too, so a difference in case never
 * makes a model independent of itself. An empty id has no identity ('').
 * @param {string} id
 * @returns {string}
 */
export function modelIdentity(id) {
  const raw = String(id || '').trim().toLowerCase();
  if (!raw) return '';
  // LLM-13 / decision 65: a cloud model is its provider plus the provider's model name (Google's `models/` dropped).
  const provider = providerOf(raw);
  if (provider === 'groq') return `groq:${raw}`;
  if (provider !== 'local') return `${provider}:${providerModelName(raw).replace(/^models\//, '')}`;
  let name = localModelName(raw).replace(/^registry\.ollama\.ai\//, '').replace(/^library\//, '');
  const slash = name.lastIndexOf('/');
  if (!name.slice(slash + 1).includes(':')) name += ':latest';
  return `local:${name}`;
}

/**
 * GEN-09 / TOOL-03 owner decisions 55 and 65.3: are two model ids the same model for the independence rules? Decision
 * 65.3 takes precedence over decision 55's provider-and-model identity: the same underlying model through another
 * provider, or another version or snapshot of it, is the same model (shared/model-identity.js). `modelIdentity`
 * above stays the provider-and-model identity of a picker entry.
 */
export function sameModel(a, b) {
  return sameUnderlyingModel(a, b);
}

/** GEN-09 / TOOL-03 decision 65.3 Are two ids the same model only through another provider, version or snapshot (not the same entry)? */
export function sameModelElsewhere(a, b) {
  return sameModel(a, b) && modelIdentity(a) !== modelIdentity(b);
}

/** LLM-10 How a model is named in pickers and summaries. */
export function modelLabel(id) {
  if (isLocalModel(id)) return `${localModelName(id)} (local, Ollama)`;
  const p = providerOf(id);
  return p && p !== 'groq' ? `${providerModelName(id)} (${providerShort(p)})` : String(id || '');
}

/**
 * LLM-10 / owner decision 50: check a local model URL. Only `http://` on `localhost`, `127.0.0.1` or `[::1]`, any
 * port, no user name, password, query or fragment. Anything else is refused (fail closed), with the reason.
 * @param {string} input
 * @returns {{ok:true, url:string, host:string, ipv6:boolean, permission:string|null} | {ok:false, error:string}}
 */
export function checkLocalUrl(input) {
  const raw = String(input || '').trim();
  let u;
  try { u = new URL(raw); } catch { return { ok: false, error: `Enter the local model URL, such as ${DEFAULT_LOCAL_URL}.` }; }
  if (u.protocol !== 'http:') return { ok: false, error: `Use http:// for a model on this computer, such as ${DEFAULT_LOCAL_URL}.` };
  if (u.username || u.password) return { ok: false, error: 'Remove the user name and password from the URL.' };
  if (u.search || u.hash) return { ok: false, error: 'Remove the query (?...) and fragment (#...) from the URL.' };
  if (!LOOPBACK_HOSTS.includes(u.hostname)) {
    return { ok: false, error: `${u.hostname} is not this computer. A local model must run on localhost, 127.0.0.1 or [::1]; other hosts are not allowed.` };
  }
  const path = u.pathname.replace(/\/+$/, '');
  const ipv6 = u.hostname === '[::1]';
  return { ok: true, url: `http://${u.host}${path}`, host: u.hostname, ipv6, permission: ipv6 ? IPV6_LOOPBACK_PERMISSION : null };
}

/**
 * Owner decision 50: the narrowest Ollama origin setting for this extension: its exact origin, never a wildcard.
 * @param {string} extensionOrigin `chrome-extension://<id>`
 */
export function ollamaOriginsSetting(extensionOrigin) {
  return `OLLAMA_ORIGINS=${extensionOrigin || 'chrome-extension://<extension id>'}`;
}

/** LLM-10 Is the local provider on, with a URL that passes the loopback check? */
export function localEnabled(settings) {
  const l = settings && settings.local;
  return !!(l && l.enabled && checkLocalUrl(l.url).ok);
}

/**
 * LLM-10 / owner decision 49 / LLM-13 Every model a picker offers: the Groq list (or the defaults), then the models
 * of each other cloud provider with a saved key (its refreshed list, or its starting list), then the local models
 * when the local provider is on and its list was read from the URL now set. Decision 65: Groq's models are left out
 * only when no Groq key is saved and another provider lists models, so a picker is never empty.
 * @param {{models?:{id:string}[]}|null|undefined} modelCache
 * @param {{url?:string, models?:string[]}|null|undefined} localCache
 * @param {any} settings
 * @param {{id:string}[]} defaults DEFAULT_MODELS
 * @param {{keys?:Record<string,{saved?:boolean}>, caches?:Record<string,any>}} [cloud] key status and model lists per provider
 * @returns {string[]}
 */
export function availableModels(modelCache, localCache, settings, defaults, cloud) {
  const groq = modelCache && modelCache.models && modelCache.models.length ? modelCache.models.map((m) => m.id) : defaults.map((m) => m.id);
  const keys = (cloud && cloud.keys) || {};
  const caches = (cloud && cloud.caches) || {};
  const others = CLOUD_PROVIDERS.filter((p) => p !== 'groq' && keys[p] && keys[p].saved).flatMap((p) => providerModels(p, caches[p]));
  const showGroq = !others.length || !!(keys.groq && keys.groq.saved);
  const listed = [...(showGroq ? groq : []), ...others];
  if (!localEnabled(settings) || !localCache || !Array.isArray(localCache.models)) return listed;
  if (localCache.url !== checkLocalUrl(settings.local.url).url) return listed;
  return [...listed, ...localCache.models.map(toLocalModelId)];
}

/**
 * LLM-10 Does an operation with these models need the Groq key? Only when one of them is a Groq model. (LLM-13: the
 * general check is `missingKeys` in shared/providers.js.)
 */
export function needsGroqKey(models) {
  return missingKeys(models, {}).includes('groq');
}

/**
 * LLM-10 Ollama's /v1/models answer to the model names that can chat (embedding models are left out), sorted.
 * @param {any} json
 * @returns {string[]}
 */
export function localModelNames(json) {
  const data = json && Array.isArray(json.data) ? json.data : [];
  return [...new Set(data.map((m) => m && typeof m.id === 'string' ? m.id.trim() : '').filter((id) => id && !/embed/i.test(id)))].sort((a, b) => a.localeCompare(b));
}
