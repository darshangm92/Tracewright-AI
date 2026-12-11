// SF-08 Field metadata store: per org host and object API name, in IndexedDB, with pasted rules and the user's field
// selection (owner decision 23).
import { parseDescribe, RULES_TEXT_MAX, METADATA_FIELDS_MAX } from '../shared/metadata.js';
import { STORES, idbGet, idbGetAll, idbPut, idbDelete } from './idb.js';

const keyOf = (host, object) => `${String(host || '').toLowerCase()}|${object}`;

/** SF-08 Import describe output for a host; keeps the rules and selection of an earlier import of that object. */
export async function importMetadata(host, text) {
  if (!host) return { ok: false, error: 'Record a flow first, so the org host is known.' };
  const parsed = parseDescribe(text);
  if (!parsed.ok) return parsed;
  const key = keyOf(host, parsed.object.name);
  const prev = await idbGet(STORES.metadata, key);
  const names = new Set(parsed.fields.map((f) => f.name));
  const entry = {
    key,
    host: String(host).toLowerCase(),
    object: parsed.object,
    fields: parsed.fields,
    importedAt: Date.now(),
    validationRules: prev ? prev.validationRules : '',
    priceRules: prev ? prev.priceRules : '',
    selected: prev ? (prev.selected || []).filter((n) => names.has(n)) : [],
  };
  await idbPut(STORES.metadata, entry);
  return { ok: true, key, object: parsed.object, fields: parsed.fields.length };
}

/** SF-08 Every stored object for a host. */
export async function listMetadata(host) {
  const all = (await idbGetAll(STORES.metadata)) || [];
  const h = String(host || '').toLowerCase();
  return { ok: true, entries: all.filter((e) => e.host === h).sort((a, b) => a.object.name.localeCompare(b.object.name)) };
}

/** SF-08 Update the pasted rules or the selected fields of one object. */
export async function updateMetadata(key, patch) {
  const e = await idbGet(STORES.metadata, key);
  if (!e) return { ok: false, error: 'That metadata is no longer stored. Import it again.' };
  if (patch.validationRules != null) e.validationRules = String(patch.validationRules).slice(0, RULES_TEXT_MAX);
  if (patch.priceRules != null) e.priceRules = String(patch.priceRules).slice(0, RULES_TEXT_MAX);
  if (Array.isArray(patch.selected)) {
    const names = new Set(e.fields.map((f) => f.name));
    e.selected = [...new Set(patch.selected.filter((n) => names.has(n)))].slice(0, METADATA_FIELDS_MAX);
  }
  await idbPut(STORES.metadata, e);
  return { ok: true };
}

export async function deleteMetadata(key) {
  await idbDelete(STORES.metadata, key);
  return { ok: true };
}
