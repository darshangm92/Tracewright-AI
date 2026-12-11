// GEN-08 regenerate one case (also GEN-09 "Apply fix") and GEN-09 review suite: worker jobs. Both go through the
// shared model-call wrapper (owner decision 34). Results keep their changes and findings (owner decision 31).
import { STORAGE_KEYS, DEFAULT_MODELS } from '../shared/constants.js';
import { availableModels } from '../shared/local-model.js';
import { normalizeTestCase } from '../shared/testcases.js';
import { validate, TEST_CASE_SCHEMA } from '../shared/schema.js';
import { dropUnknownCriteria } from '../shared/criteria.js';
import { reviewModelFor, processReview } from '../shared/review.js';
import { LlmError } from './llm/groq.js';
import { parseModelJson } from './llm/json.js';
import { addRunTotals } from './llm/run.js';
import { buildReviewRequest, buildRegenerateRequest } from './quality-input.js';
import { mergeMaskMaps } from './generate.js';
import { getSettings, getLocal, setLocal, serial, cloudModels } from './store.js';
import { openRun } from './model-call.js';
import { getRecording } from './recorder.js';
import { listMetadata } from './metadata.js';

async function currentResults() {
  const r = await getLocal(STORAGE_KEYS.results);
  if (!r || !r.testCases || !r.testCases.length) throw new LlmError('no_results', 'Generate test cases first.');
  return r;
}

async function metadataFor(recording) {
  return recording && recording.org && recording.org.host ? (await listMetadata(recording.org.host)).entries : [];
}

/** Save a change to the results that the job made, on top of whatever the panel saved meanwhile. */
function saveResults(runId, mutate) {
  return serial(async () => {
    const cur = await getLocal(STORAGE_KEYS.results);
    if (!cur || cur.id !== runId) throw new LlmError('results_changed', 'Another run was opened while this job ran. Its answer was not saved.');
    await setLocal(STORAGE_KEYS.results, { ...mutate(cur), updatedAt: Date.now() });
  });
}

/**
 * GEN-09 Review suite with the review model (owner decisions 30 and 55). The result replaces `results.review`.
 * @param {{budget?:any}} params
 * @param {{signal:AbortSignal, progress:(s:string, data?:object)=>void}} ctx
 */
export async function runReview(params, ctx) {
  const settings = await getSettings();
  const results = await currentResults();
  const cache = await getLocal(STORAGE_KEYS.models);
  // LLM-10: local models count as available when the local provider is on.
  const available = availableModels(cache, await getLocal(STORAGE_KEYS.localModels), settings, DEFAULT_MODELS, await cloudModels());
  // Owner decisions 30 and 55: refused (never substituted) when the reviewer is unavailable or is the generator.
  const reviewer = reviewModelFor(settings.reviewModel, results.model, available);
  if (!reviewer.model) throw new LlmError('review_model', `${reviewer.error} Set it on the Results tab or in Settings > Advanced.`);
  const recording = await getRecording();
  const req = buildReviewRequest(settings, results, recording, reviewer.model, await metadataFor(recording));
  const run = await openRun(ctx, { settings, estimate: req.estimate, approval: params && params.budget });
  ctx.progress(`Reviewing ${req.caseIds.length} case(s) with ${reviewer.model}...`);
  const res = await run.call({ task: 'review', model: reviewer.model, system: req.system, user: req.user, json: true, label: 'Review' });
  const parsed = parseModelJson(res.text);
  if (!parsed.ok || !parsed.value) throw new LlmError('bad_json', 'The review could not be read. Review again, or choose another review model.');
  let out;
  try {
    out = processReview(parsed.value, req.cases, { criteria: ((results.rtm && results.rtm.criteria) || []).map((c) => c.id) });
  } catch (e) {
    throw new LlmError('bad_review', /** @type {Error} */ (e).message);
  }
  if (res.truncated) out.warnings.unshift('The review was cut off at the output limit. Some cases may have no score.');
  if (!Object.keys(out.review.cases).length) throw new LlmError('bad_review', 'The review had no usable scores. Review again, or choose another review model.');
  const totals = run.summary();
  await saveResults(results.id, (cur) => ({
    ...cur,
    review: {
      ...out.review,
      model: reviewer.model,
      auto: reviewer.auto,
      at: Date.now(),
      warnings: out.warnings,
      usage: totals.usage,
      costUsd: totals.costUsd,
      withRecording: req.withRecording,
    },
    maskMap: mergeMaskMaps(cur.maskMap, req.maskMap),
    ...addRunTotals(cur, totals),
    changeLog: [...(cur.changeLog || []), { at: Date.now(), kind: 'review', text: `Reviewed by ${reviewer.model}: overall ${out.review.overallScore}.` }],
  }));
  return { summaryText: `Review done: overall score ${out.review.overallScore} of 5.` };
}

/**
 * GEN-08 Regenerate one case. The proposal is stored as `results.pending`; nothing replaces the case until the user
 * accepts the diff. `mode: 'applyFix'` (GEN-09) sends the review's suggestion as the note, with its issues.
 * @param {{caseId:string, note:string, mode?:string, budget?:any}} params
 * @param {{signal:AbortSignal, progress:(s:string, data?:object)=>void}} ctx
 */
export async function runRegenerate(params, ctx) {
  const settings = await getSettings();
  const results = await currentResults();
  const caseId = params && params.caseId;
  const note = String((params && params.note) || '').trim();
  if (!note) throw new LlmError('no_note', 'Say what to change first.');
  const recording = await getRecording();
  const issues = params.mode === 'applyFix' && results.review && results.review.cases[caseId] ? results.review.cases[caseId].issues : undefined;
  let req;
  try {
    req = buildRegenerateRequest(settings, results, recording, caseId, note, { metadata: await metadataFor(recording), issues });
  } catch (e) {
    throw new LlmError('no_case', /** @type {Error} */ (e).message);
  }
  const run = await openRun(ctx, { settings, estimate: req.estimate, approval: params && params.budget });
  ctx.progress(`Rewriting ${caseId} with ${req.model}...`);
  const res = await run.call({ task: 'regenerate', model: req.model, system: req.system, user: req.user, json: true, label: caseId });
  const parsed = parseModelJson(res.text);
  const raw = parsed.ok && parsed.value ? (parsed.value.testCase || (parsed.value.title ? parsed.value : null)) : null;
  if (!raw) throw new LlmError('bad_json', `The answer for ${caseId} could not be read. Try again.`);
  let proposal = normalizeTestCase(raw);
  const errs = validate(proposal, TEST_CASE_SCHEMA);
  if (errs.length) throw new LlmError('bad_case', `The rewritten ${caseId} does not match the test case format: ${errs.slice(0, 2).join('; ')}. Try again.`);
  const warnings = [];
  if (proposal.id !== caseId) { warnings.push(`The answer used the id ${proposal.id}; it was set back to ${caseId}.`); proposal.id = caseId; }
  // GEN-05 / plan assumption 5: criterion ids that do not exist are dropped.
  const checked = dropUnknownCriteria([proposal], (results.rtm && results.rtm.criteria) || []);
  proposal = checked.cases[0];
  if (checked.removed) warnings.push(`${checked.removed} unknown acceptance criterion reference(s) were removed.`);
  if (res.truncated) warnings.push('The answer was cut off at the output limit.');
  const totals = run.summary();
  await saveResults(results.id, (cur) => ({
    ...cur,
    pending: { kind: params.mode === 'applyFix' ? 'applyFix' : 'regenerate', caseId, note: req.noteMasked, proposal, warnings, at: Date.now(), model: req.model },
    maskMap: mergeMaskMaps(cur.maskMap, req.maskMap),
    ...addRunTotals(cur, totals),
  }));
  return { summaryText: `A new version of ${caseId} is ready. Compare it on the Results tab, then accept or reject it.` };
}
