// REC-08 Recordings library in IndexedDB: save, list, open, rename, duplicate, delete, combine, import.
import { RECORDING_NAME_MAX, RECORDING_TAGS_MAX } from '../shared/constants.js';
import { portableRecording, combineRecordings, libraryEntry, recordingFromJson } from '../shared/recording-io.js';
import { STORES, idbGet, idbGetAll, idbPut, idbDelete } from './idb.js';
import { getRecording, openRecording, markSaved } from './recorder.js';

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, RECORDING_NAME_MAX);
const cleanTags = (t) => [...new Set((Array.isArray(t) ? t : String(t || '').split(','))
  .map((x) => String(x).trim()).filter(Boolean))].slice(0, RECORDING_TAGS_MAX);

async function put(recording) {
  const savedAt = Date.now();
  const rec = portableRecording(recording);
  await idbPut(STORES.recordings, { id: rec.id, savedAt, entry: libraryEntry(rec, savedAt), recording: rec });
  return { rec, savedAt };
}

/** REC-08 List entries (newest first), without the steps. */
export async function listLibrary() {
  const all = await idbGetAll(STORES.recordings);
  return { ok: true, entries: (all || []).map((x) => x.entry).sort((a, b) => b.savedAt - a.savedAt) };
}

/** REC-08 One saved recording, whole (for export or preview). */
export async function getSaved(id) {
  const x = await idbGet(STORES.recordings, id);
  return x ? { ok: true, recording: x.recording } : { ok: false, error: 'That recording is no longer in the library.' };
}

/**
 * REC-08 Save the current recording (name, tags). It overwrites its library entry unless `asNew` is set or it was
 * never saved. Not while recording.
 */
export async function saveCurrent({ name, tags, asNew } = {}) {
  const r = await getRecording();
  if (!r || !r.events.length) return { ok: false, error: 'Record a flow first.' };
  if (r.active) return { ok: false, error: 'Stop recording first, then save.' };
  const n = cleanName(name) || cleanName(r.name);
  if (!n) return { ok: false, error: 'Give the recording a name.' };
  const id = !asNew && r.libraryId ? r.libraryId : uid();
  const { savedAt } = await put({ ...r, id, name: n, tags: tags != null ? cleanTags(tags) : r.tags || [] });
  await markSaved({ libraryId: id, name: n, tags: tags != null ? cleanTags(tags) : r.tags || [], savedAt });
  return { ok: true, id, name: n };
}

/** REC-08 / owner decision 21 Open a saved recording as the current one (its story and running user come with it). */
export async function openSaved(id) {
  const got = await getSaved(id);
  if (!got.ok) return got;
  return openRecording(got.recording);
}

export async function renameSaved(id, name, tags) {
  const x = await idbGet(STORES.recordings, id);
  if (!x) return { ok: false, error: 'That recording is no longer in the library.' };
  const n = cleanName(name);
  if (!n) return { ok: false, error: 'Give the recording a name.' };
  await put({ ...x.recording, name: n, tags: tags != null ? cleanTags(tags) : x.recording.tags });
  const cur = await getRecording();
  if (cur && cur.libraryId === id) await markSaved({ libraryId: id, name: n, tags: tags != null ? cleanTags(tags) : cur.tags, savedAt: cur.savedAt, keepChanged: true });
  return { ok: true };
}

export async function duplicateSaved(id) {
  const x = await idbGet(STORES.recordings, id);
  if (!x) return { ok: false, error: 'That recording is no longer in the library.' };
  const { rec } = await put({ ...x.recording, id: uid(), name: cleanName(`${x.recording.name || 'Untitled'} (copy)`) });
  return { ok: true, id: rec.id };
}

export async function deleteSaved(id) {
  await idbDelete(STORES.recordings, id);
  return { ok: true };
}

/** REC-08 Combine: append B to A as one journey, saved as a new library entry. */
export async function combineSaved(idA, idB) {
  if (!idA || !idB || idA === idB) return { ok: false, error: 'Choose two different recordings to combine.' };
  const [a, b] = await Promise.all([idbGet(STORES.recordings, idA), idbGet(STORES.recordings, idB)]);
  if (!a || !b) return { ok: false, error: 'One of the recordings is no longer in the library.' };
  const combined = combineRecordings(a.recording, b.recording, uid);
  const { rec } = await put(combined);
  return { ok: true, id: rec.id, name: rec.name, warnings: combined.warnings.slice(a.recording.warnings ? a.recording.warnings.length : 0) };
}

/** REC-08 Import a `.json` recording file into the library (a new id when that id is already taken). */
/**
 * REC-08 / UX-06 / owner decision 64 Import a `.json` recording into the library and open it as the current
 * recording, in one step: a file that does not validate, or a running recording, changes nothing (no partial import).
 * The panel asks about unsaved changes before sending.
 * @param {string} text
 */
export async function importAndOpen(text) {
  const parsed = recordingFromJson(text);
  if (!parsed.ok) return parsed;
  const cur = await getRecording();
  if (cur && cur.active) return { ok: false, error: 'Stop recording first, then import a recording.' };
  const res = await importRecording(text);
  if (!res.ok) return res;
  const opened = await openSaved(res.id);
  if (!opened.ok) return { ...opened, imported: res };
  return { ...res, opened: true };
}

export async function importRecording(text) {
  const parsed = recordingFromJson(text);
  if (!parsed.ok) return parsed;
  const rec = parsed.recording;
  if (!rec.id || await idbGet(STORES.recordings, rec.id)) rec.id = uid();
  if (!rec.name) rec.name = 'Imported recording';
  await put(rec);
  return { ok: true, id: rec.id, name: rec.name, warnings: parsed.warnings, valuesMasked: parsed.valuesMasked };
}
