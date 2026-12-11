// UX-04 / owner decision 62 "Key rejected": the minimum state the background worker keeps for the key pill. Pure
// module (the worker stores it under STORAGE_KEYS.keyState for Groq, and under keyStorageNames(p).state for each other
// provider, LLM-13). It holds no key material and no response content:
// a counter that changes whenever a key is saved, and whether Groq rejected the key of that counter.

/** UX-04 / owner decision 62 The state before any key was saved. */
export const INITIAL_KEY_STATE = Object.freeze({ version: 0, rejected: false });

/**
 * UX-04 / owner decision 62 A new or changed key was saved (or the key was removed): a new version, not rejected.
 * @param {{version:number, rejected:boolean}|null|undefined} cur
 */
export function keySaved(cur) {
  const v = cur && Number.isInteger(cur.version) ? cur.version : 0;
  return { version: v + 1, rejected: false };
}

/**
 * UX-04 / owner decision 62 What one Groq request says about the stored key: 'rejected' for HTTP 401 or 403 from
 * Groq, 'accepted' for a success, null for anything else (rate limits, network failures, timeouts, server errors,
 * malformed answers, a local model, or a request that did not use the stored key).
 * @param {{ok:boolean, error?:any, local?:boolean, usedStoredKey:boolean}} r
 * @returns {'rejected'|'accepted'|null}
 */
export function authOutcome(r) {
  if (r.local || !r.usedStoredKey) return null;
  if (r.ok) return 'accepted';
  const e = r.error || {};
  const status = e.status ?? (e.detail && e.detail.status);
  // LLM-13 / decision 65: Google answers an invalid key with HTTP 400; the client marks it `keyInvalid`.
  return e.code === 'auth' && (status == null || status === 401 || status === 403 || e.keyInvalid === true) ? 'rejected' : null;
}

/**
 * UX-04 / owner decision 62 The state after a request made with the key of `version`. An answer about an older key
 * (a new key was saved while the request ran) changes nothing.
 * @param {{version:number, rejected:boolean}|null|undefined} cur
 * @param {number} version the key version the request used
 * @param {'rejected'|'accepted'|null} outcome
 */
export function afterRequest(cur, version, outcome) {
  const c = cur || INITIAL_KEY_STATE;
  if (!outcome || version !== c.version) return c;
  const rejected = outcome === 'rejected';
  return rejected === c.rejected ? c : { version: c.version, rejected };
}
