// SEC-01 Optional passphrase encryption of the remembered Groq key: AES-GCM 256 with a key derived by PBKDF2-SHA256
// (600,000 iterations, random 16-byte salt, random 12-byte IV), WebCrypto only. Pure: no chrome.*; runs in Node's
// WebCrypto for unit tests.

export const KDF_ITERATIONS = 600000;
export const SALT_BYTES = 16;
export const IV_BYTES = 12;
/** Phase 5 plan assumption 6: no recovery, so a minimum length. */
export const PASSPHRASE_MIN = 8;

const subtle = () => globalThis.crypto.subtle;

function toB64(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(text) {
  const s = atob(String(text || ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function deriveKey(passphrase, salt, iterations) {
  const base = await subtle().importKey('raw', new TextEncoder().encode(String(passphrase)), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** SEC-01 Why a passphrase is not acceptable, or ''. */
export function passphraseProblem(passphrase) {
  if (String(passphrase || '').length < PASSPHRASE_MIN) return `Use at least ${PASSPHRASE_MIN} characters. There is no way to recover a forgotten passphrase.`;
  return '';
}

/**
 * SEC-01 Encrypt the API key with a passphrase.
 * @param {string} apiKey
 * @param {string} passphrase
 * @param {{iterations?:number, salt?:Uint8Array, iv?:Uint8Array}} [opts] test hooks only
 * @returns {Promise<{v:1, kdf:'PBKDF2-SHA256', iterations:number, salt:string, iv:string, data:string}>}
 */
export async function encryptKey(apiKey, passphrase, opts = {}) {
  const problem = passphraseProblem(passphrase);
  if (problem) throw new Error(problem);
  const iterations = opts.iterations || KDF_ITERATIONS;
  const salt = opts.salt || globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = opts.iv || globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveKey(passphrase, salt, iterations);
  const data = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(String(apiKey))));
  return { v: 1, kdf: 'PBKDF2-SHA256', iterations, salt: toB64(salt), iv: toB64(iv), data: toB64(data) };
}

/**
 * SEC-01 Decrypt. A wrong passphrase (or a damaged blob) fails with one plain message; the key never appears in it.
 * @returns {Promise<string>}
 */
export async function decryptKey(blob, passphrase) {
  if (!blob || blob.v !== 1) throw new Error('The stored key cannot be read. Remove it and save the key again.');
  try {
    const key = await deriveKey(passphrase, fromB64(blob.salt), blob.iterations || KDF_ITERATIONS);
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(blob.iv) }, key, fromB64(blob.data));
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error('Wrong passphrase.');
  }
}
