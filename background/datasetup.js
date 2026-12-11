// TOOL-01 Data setup job (owner decision 40): one model call through the shared wrapper (decision 34) for logical
// records; code validates them (shared/data-tree.js). The panel writes the files from the stored records, masked or
// restored (decision 16), so the tree files, setup Apex and cleanup Apex always agree.
import { STORAGE_KEYS } from '../shared/constants.js';
import { validate, DATA_SETUP_SCHEMA } from '../shared/schema.js';
import { validateDataSetup, buildCorpus, runAlias } from '../shared/data-tree.js';
import { LlmError } from './llm/groq.js';
import { parseModelJson } from './llm/json.js';
import { buildDataSetupRequest } from './datasetup-input.js';
import { getSettings, getLocal, setLocal, serial } from './store.js';
import { openRun } from './model-call.js';
import { getRecording } from './recorder.js';
import { listMetadata } from './metadata.js';

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));

/**
 * @param {{budget?:any}} params
 * @param {{signal:AbortSignal, progress:(s:string, data?:object)=>void}} ctx
 */
export async function runDataSetup(params, ctx) {
  const settings = await getSettings();
  const recording = await getRecording();
  const results = await getLocal(STORAGE_KEYS.results);
  const host = recording && recording.org ? recording.org.host : '';
  const entries = host ? (await listMetadata(host)).entries : [];
  let req;
  try { req = buildDataSetupRequest(settings, recording, results, entries); } catch (e) { throw new LlmError('bad_input', /** @type {Error} */ (e).message); }
  const run = await openRun(ctx, { settings, estimate: req.estimate, approval: params && params.budget });
  ctx.progress(`Planning test data with ${req.model}...`);
  const res = await run.call({ task: 'datasetup', model: req.model, system: req.system, user: req.user, json: true, label: 'Data setup' });
  const parsed = parseModelJson(res.text);
  if (!parsed.ok || !parsed.value) throw new LlmError('bad_json', 'The data plan could not be read. Generate again, or choose another model.');
  const errors = validate(parsed.value, DATA_SETUP_SCHEMA);
  if (errors.length) throw new LlmError('bad_json', `The data plan is not in the expected shape (${errors.slice(0, 3).join('; ')}).`);
  const alias = runAlias(new Date());
  const objects = Object.fromEntries(entries.map((e) => [e.object.name, e]));
  const out = validateDataSetup(parsed.value, { objects, corpus: buildCorpus(req.corpusTexts), caseIds: req.caseIds, alias });
  if (res.truncated) out.gaps.unshift('The answer was cut off at the output limit; records after the cut are missing.');
  const totals = run.summary();
  const id = uid();
  const createdAt = Date.now();
  const orgType = (recording.org && recording.org.orgType) || '';
  // Owner decision 45: the execution layer decides; the panel only shows it. The refusal goes into the audit log.
  await serial(async () => {
    const log = (await getLocal(STORAGE_KEYS.dataSetupLog)) || [];
    log.push({ id, at: createdAt, host, orgType, overridden: !!(recording.org && recording.org.overridden), alias, records: out.records.length, executable: req.execution.executable, refusal: req.execution.refusal });
    await setLocal(STORAGE_KEYS.dataSetupLog, log.slice(-50));
  });
  await setLocal(STORAGE_KEYS.dataSetup, {
    id, createdAt, host, orgType, alias, cpq: req.cpq, objects: req.objects,
    executable: req.execution.executable, refusal: req.execution.refusal, apexGuard: req.apexGuard,
    proposed: Array.isArray(parsed.value.records) ? parsed.value.records.length : 0,
    records: out.records, gaps: out.gaps, todos: out.todos, notes: out.notes,
    maskMap: req.maskMap, model: req.model, promptVersion: req.promptVersion,
    usage: totals.usage, costUsd: totals.costUsd, priceVerified: totals.priceVerified, calls: totals.calls,
  });
  return { ok: true };
}
