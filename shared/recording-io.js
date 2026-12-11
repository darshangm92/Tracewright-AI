// REC-08 / EXP-10 Recording files (`.json` re-importable, `.md` readable), import validation and combine. Pure module.
import {
  EVENT_TYPES, MAX_EVENTS, RECORDING_FORMAT, RECORDING_FORMAT_VERSION, RECORDING_IMPORT_MAX, RECORDING_NAME_MAX,
  RECORDING_TAGS_MAX, RUNNING_USER_MAX,
} from './constants.js';
import { STORY_MAX, parseStory } from './criteria.js';
import { describeEvent, placeText } from './steps.js';
import { mdCell } from './exporters/md.js';

const MAX_SNAPSHOTS = 20;
// Structural strings that are never personal data; masking them could corrupt ids and selectors.
const MASK_SKIP_KEYS = new Set(['id', 'type', 'kind', 'strategy', 'tag', 'role', 'attr', 'assertType', 'variant', 'inputType', 'format']);

/** Mask every string of a JSON-like value, except structural keys. */
function maskRecordingValue(value, masker, key) {
  if (typeof value === 'string') return MASK_SKIP_KEYS.has(key) ? value : masker.maskText(value);
  if (Array.isArray(value)) return value.map((v) => maskRecordingValue(v, masker, key));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = maskRecordingValue(v, masker, k);
    return out;
  }
  return value;
}

/** SF-10 / owner decision 21 Normalize the running user stored with a recording. */
export function normalizeRunningUser(u) {
  const s = (v) => String(v == null ? '' : v).trim().slice(0, RUNNING_USER_MAX);
  return { profile: s(u && u.profile), permissionSets: s(u && u.permissionSets), role: s(u && u.role) };
}

/** GEN-10 / owner decision 21 Normalize the user story stored with a recording (criteria are derived from it). */
export function normalizeStory(st) {
  return { text: String((st && st.text) || '').slice(0, STORY_MAX) };
}

/** The fields of a recording kept in the library and in files (never tab ids or live state). */
export function portableRecording(r) {
  return {
    id: r.id,
    name: String(r.name || '').slice(0, RECORDING_NAME_MAX),
    tags: (r.tags || []).map(String).slice(0, RECORDING_TAGS_MAX),
    org: r.org || { host: '', orgType: '' },
    lang: r.lang || '',
    startedAt: r.startedAt || null,
    stoppedAt: r.stoppedAt || null,
    events: r.events || [],
    snapshots: r.snapshots || [],
    warnings: r.warnings || [],
    dropped: r.dropped || 0,
    contextOverride: r.contextOverride || null,
    lineSnapshot: r.lineSnapshot || null,
    detectedProduct: r.detectedProduct || '',
    story: normalizeStory(r.story),
    runningUser: normalizeRunningUser(r.runningUser),
  };
}

/**
 * EXP-10 / owner decision 22 The `.json` file. Masked when `masker` is given ("Keep masked in exports" on), and it
 * says which values it holds in `valuesMasked`.
 * @param {object} recording
 * @param {{masker?:{maskText:(s:string)=>string}|null, exportedAt?:string}} [opts]
 */
export function recordingToJson(recording, opts = {}) {
  const portable = portableRecording(recording);
  const body = opts.masker ? maskRecordingValue(portable, opts.masker, '') : portable;
  return JSON.stringify({
    format: RECORDING_FORMAT,
    version: RECORDING_FORMAT_VERSION,
    exportedAt: opts.exportedAt || new Date().toISOString(),
    valuesMasked: !!opts.masker,
    recording: body,
  }, null, 2) + '\n';
}

/**
 * EXP-10 / owner decision 22 The readable `.md` file: context, story, running user, numbered steps with notes.
 * @param {object} recording
 * @param {{masker?:{maskText:(s:string)=>string}|null}} [opts]
 */
export function recordingToMarkdown(recording, opts = {}) {
  const r = opts.masker ? maskRecordingValue(portableRecording(recording), opts.masker, '') : portableRecording(recording);
  const out = [];
  out.push(`# Recording: ${mdInline(r.name || 'Untitled')}`, '');
  out.push(opts.masker
    ? '_Values: masked. Detected personal data is replaced by placeholders such as <EMAIL\\_1>._'
    : '_Values: original. Nothing was masked except fields masked when they were recorded._', '');
  const meta = [
    ['Org', [r.org.orgType, r.org.host].filter(Boolean).join(', ')],
    ['Recorded', r.startedAt ? new Date(r.startedAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : ''],
    ['UI language', r.lang],
    ['Tags', r.tags.join(', ')],
  ].filter(([, v]) => v);
  for (const [k, v] of meta) out.push(`- **${k}:** ${mdInline(v)}`);
  if (meta.length) out.push('');

  const story = parseStory(r.story.text);
  if (story.story || story.criteria.length) {
    out.push('## User story', '');
    if (story.story) out.push(mdInline(story.story), '');
    for (const ac of story.criteria) out.push(`- **${ac.id}:** ${mdInline(ac.text)}`);
    if (story.criteria.length) out.push('');
  }
  const u = r.runningUser;
  if (u.profile || u.permissionSets || u.role) {
    out.push('## Running user', '');
    for (const [k, v] of [['Profile', u.profile], ['Permission sets', u.permissionSets], ['Role', u.role]]) if (v) out.push(`- **${k}:** ${mdInline(v)}`);
    out.push('');
  }

  out.push(`## Steps (${r.events.length})`, '');
  out.push('| # | Step | Where | Notes |', '|---|---|---|---|');
  r.events.forEach((e, i) => {
    const notes = [e.ignored ? 'ignored for generation' : '', e.auto ? 'observed automatically' : '', e.masked ? 'value masked' : '', e.comment ? `comment: ${e.comment}` : ''].filter(Boolean).join('; ');
    out.push(`| ${i + 1} | ${mdCell(describeEvent(e))} | ${mdCell(placeText(e))} | ${mdCell(notes)} |`);
  });
  out.push('');
  if (r.warnings.length) {
    out.push('## Warnings', '');
    for (const w of r.warnings) out.push(`- ${mdInline(w)}`);
    out.push('');
  }
  return out.join('\n');
}

function mdInline(v) {
  return String(v == null ? '' : v).replace(/([\\`*_[\]<>#])/g, '\\$1').replace(/\r?\n/g, ' ');
}

/**
 * REC-08 Validate an imported `.json` file. Unknown event types are dropped with a warning.
 * @param {string} text
 * @returns {{ok:true, recording:object, valuesMasked:boolean, warnings:string[]} | {ok:false, error:string}}
 */
export function recordingFromJson(text) {
  if (typeof text !== 'string') return { ok: false, error: 'The file could not be read.' };
  if (text.length > RECORDING_IMPORT_MAX) return { ok: false, error: 'The file is larger than 10 MB.' };
  let data;
  try { data = JSON.parse(text); } catch { return { ok: false, error: 'This file is not valid JSON.' }; }
  if (!data || data.format !== RECORDING_FORMAT) return { ok: false, error: 'This is not a Tracewright recording file.' };
  if (data.version !== RECORDING_FORMAT_VERSION) return { ok: false, error: `Recording file version ${data.version} is not supported (expected ${RECORDING_FORMAT_VERSION}).` };
  const r = data.recording;
  if (!r || typeof r !== 'object' || !Array.isArray(r.events)) return { ok: false, error: 'The file has no steps ("recording.events" is missing).' };
  const known = new Set(EVENT_TYPES);
  const events = r.events.filter((e) => e && typeof e === 'object' && known.has(e.type) && typeof e.id === 'string');
  const warnings = [];
  if (events.length < r.events.length) warnings.push(`${r.events.length - events.length} step(s) of an unknown type were skipped.`);
  if (events.length > MAX_EVENTS) {
    warnings.push(`The file has ${events.length} steps; the first ${MAX_EVENTS} were kept.`);
    events.length = MAX_EVENTS;
  }
  const org = r.org && typeof r.org === 'object' ? { host: String(r.org.host || ''), orgType: String(r.org.orgType || '') } : { host: '', orgType: '' };
  const recording = portableRecording({
    ...r,
    org,
    events,
    snapshots: Array.isArray(r.snapshots) ? r.snapshots.filter((s) => s && typeof s === 'object').slice(-MAX_SNAPSHOTS) : [],
    warnings: Array.isArray(r.warnings) ? r.warnings.filter((w) => typeof w === 'string') : [],
    tags: Array.isArray(r.tags) ? r.tags.filter((t) => typeof t === 'string') : [],
    contextOverride: r.contextOverride && typeof r.contextOverride === 'object' ? r.contextOverride : null,
  });
  return { ok: true, recording, valuesMasked: !!data.valuesMasked, warnings };
}

/**
 * REC-08 / plan assumption 18 Combine: B's steps follow A's (with new ids), snapshots merged (newest per URL, at most
 * 20), A's story and running user kept (B's when A has none). Different org hosts give a warning.
 * @param {object} a
 * @param {object} b
 * @param {() => string} newId
 */
export function combineRecordings(a, b, newId) {
  const A = portableRecording(a);
  const B = portableRecording(b);
  const events = [...A.events, ...B.events.map((e) => ({ ...e, id: newId() }))];
  const warnings = [...A.warnings];
  if (A.org.host && B.org.host && A.org.host !== B.org.host) {
    warnings.push(`Combined recordings come from different orgs (${A.org.host} and ${B.org.host}).`);
  }
  let dropped = A.dropped + B.dropped;
  if (events.length > MAX_EVENTS) {
    dropped += events.length - MAX_EVENTS;
    warnings.push(`The combined recording has more than ${MAX_EVENTS} steps; the last ${events.length - MAX_EVENTS} were dropped.`);
    events.length = MAX_EVENTS;
  }
  const byUrl = new Map();
  for (const s of [...A.snapshots, ...B.snapshots].sort((x, y) => (x.takenAt || 0) - (y.takenAt || 0))) { byUrl.delete(s.url); byUrl.set(s.url, s); }
  const snapshots = [...byUrl.values()].slice(-MAX_SNAPSHOTS);
  const hasStory = (r) => !!r.story.text.trim();
  const hasUser = (r) => !!(r.runningUser.profile || r.runningUser.permissionSets || r.runningUser.role);
  return {
    ...A,
    id: newId(),
    name: `${A.name || 'Untitled'} + ${B.name || 'Untitled'}`.slice(0, RECORDING_NAME_MAX),
    tags: [...new Set([...A.tags, ...B.tags])].slice(0, RECORDING_TAGS_MAX),
    stoppedAt: B.stoppedAt || A.stoppedAt,
    events,
    snapshots,
    warnings,
    dropped,
    story: hasStory(A) ? A.story : B.story,
    runningUser: hasUser(A) ? A.runningUser : B.runningUser,
  };
}

/** REC-08 Library list entry: what the drawer shows without loading every step. */
export function libraryEntry(r, savedAt) {
  const snaps = r.snapshots || [];
  const ctx = snaps.length ? snaps[snaps.length - 1].context || {} : {};
  return {
    id: r.id,
    name: r.name || 'Untitled',
    tags: r.tags || [],
    host: (r.org && r.org.host) || '',
    orgType: (r.org && r.org.orgType) || '',
    object: (r.contextOverride && r.contextOverride.objectApiName) || ctx.objectApiName || '',
    steps: (r.events || []).length,
    savedAt,
  };
}
