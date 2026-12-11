// GEN-09 AI review (LLM as judge): reviewer choice (owner decision 30), validation of the Appendix A.3 answer, scores
// computed in code, staleness after edits. Pure module.
import { DEFAULT_MODELS } from './constants.js';
import { validate, REVIEW_SCHEMA, REVIEW_CRITERIA } from './schema.js';
import { caseHash } from './case-edit.js';
import { sameModel, sameModelElsewhere, modelLabel } from './local-model.js';
import { providerOf } from './providers.js';

const BIG = 'openai/gpt-oss-120b';
const SMALL = 'openai/gpt-oss-20b';

/**
 * GEN-09 / owner decisions 30 and 55 Which model reviews a run.
 * - 'auto': output from gpt-oss-120b is reviewed by gpt-oss-20b; output from any other Groq or local model by
 *   gpt-oss-120b. LLM-13 / decision 65: output from another cloud provider's model is reviewed by the first other
 *   available model of the same provider, else the first other available model, else gpt-oss-120b.
 * - a model id: the user's override, any model except the generating one.
 * Decision 55: a model never reviews its own output, even when chosen. When the wanted reviewer has the generator's
 * identity (`sameModel`: since decision 65.3 the underlying model, whatever the provider, version or snapshot), `model`
 * is null and `reason` is 'same'; nothing is substituted. When it
 * is not in the available list, `model` is null and `reason` is 'unavailable': the panel stops and asks. `error`
 * explains either refusal ('' when a reviewer is set).
 * @param {string} setting settings.reviewModel
 * @param {string} generator the run's model
 * @param {string[]} [available] model ids (the refreshed list, or the default list)
 * @returns {{model:string|null, wanted:string, auto:boolean, same:boolean, reason:'ok'|'unavailable'|'same', error:string}}
 */
export function reviewModelFor(setting, generator, available) {
  const auto = !setting || setting === 'auto';
  const list = available && available.length ? available : DEFAULT_MODELS.map((m) => m.id);
  const wanted = auto ? autoReviewer(generator, list) : setting;
  const same = sameModel(wanted, generator);
  if (same) {
    return {
      model: null, wanted, auto, same, reason: 'same',
      error: sameModelElsewhere(wanted, generator)
        ? `${modelLabel(wanted)} is the same underlying model as ${modelLabel(generator)}, which generated these cases (through another provider, version or snapshot), so it cannot review them: a model never reviews its own output. Choose an independent review model.`
        : `${modelLabel(wanted)} generated these cases, so it cannot review them: a model never reviews its own output. Choose an independent review model.`,
    };
  }
  if (!list.includes(wanted)) {
    return { model: null, wanted, auto, same, reason: 'unavailable', error: `The review model ${modelLabel(wanted)} is not available in your model list. Choose the model that reviews this run.` };
  }
  return { model: wanted, wanted, auto, same, reason: 'ok', error: '' };
}

/** GEN-09 / decisions 30, 55, 65 The automatic reviewer for a generator (see reviewModelFor). */
function autoReviewer(generator, list) {
  const p = providerOf(generator);
  if (p === 'groq' || p === 'local' || !p) return sameModel(generator, BIG) ? SMALL : BIG;
  const others = list.filter((m) => !sameModel(m, generator));
  return others.find((m) => providerOf(m) === p) || others[0] || BIG;
}

/**
 * GEN-09 owner decision 55 The models a user may choose to review a run: every available model except the one that
 * generated it (by provider-and-model identity).
 * @param {string[]} available
 * @param {string} generator
 */
export function reviewerChoices(available, generator) {
  return (available || []).filter((m) => !sameModel(m, generator));
}

/** Clamp a score to an integer 1 to 5 (a model may answer 4.5 or "4"). */
export function clampScore(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return null;
  return Math.min(5, Math.max(1, n));
}

const round1 = (n) => Math.round(n * 10) / 10;

/**
 * GEN-09 Validate and normalize the review (plan assumption 6): unknown case ids dropped, scores clamped, each
 * case's score = mean of its five, overall = mean of case scores, both computed in code (the model's overallScore is
 * replaced). Each reviewed case keeps a hash of its content, so an edit makes its score stale.
 * @param {any} parsed
 * @param {any[]} cases the reviewed cases (as sent)
 * @param {{criteria?:string[]}} [opts] the run's criterion ids, for coverage gaps
 */
export function processReview(parsed, cases, opts = {}) {
  const warnings = [];
  const errs = validate(parsed, { type: 'object', required: ['cases'], properties: { cases: { type: 'array' } } });
  if (errs.length) throw new Error('The review does not match the review format: ' + errs.slice(0, 2).join('; '));
  const byId = new Map(cases.map((c) => [c.id, c]));
  const out = {};
  let dropped = 0;
  for (const raw of parsed.cases) {
    if (!raw || typeof raw !== 'object' || !byId.has(raw.id) || out[raw.id]) { dropped++; continue; }
    const s = raw.scores || {};
    const scores = {};
    for (const k of REVIEW_CRITERIA) scores[k] = clampScore(s[k]);
    if (REVIEW_CRITERIA.some((k) => scores[k] == null)) { dropped++; continue; }
    const score = round1(REVIEW_CRITERIA.reduce((a, k) => a + scores[k], 0) / REVIEW_CRITERIA.length);
    out[raw.id] = {
      scores,
      score,
      issues: Array.isArray(raw.issues) ? raw.issues.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : [],
      suggestedFix: typeof raw.suggestedFix === 'string' ? raw.suggestedFix.trim() : '',
      hash: caseHash(byId.get(raw.id)),
    };
  }
  if (dropped) warnings.push(`${dropped} review entr${dropped === 1 ? 'y was' : 'ies were'} dropped (unknown case id, duplicate, or missing scores).`);
  const missing = cases.filter((c) => !out[c.id]).map((c) => c.id);
  if (missing.length) warnings.push(`No review for ${missing.join(', ')}.`);
  const vals = Object.values(out).map((x) => x.score);
  const overallScore = vals.length ? round1(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  if (typeof parsed.overallScore === 'number' && overallScore != null && Math.abs(parsed.overallScore - overallScore) >= 0.5) {
    warnings.push(`The reviewer said ${parsed.overallScore} overall; the score shown is ${overallScore}, the mean of the case scores.`);
  }
  const duplicates = (Array.isArray(parsed.duplicates) ? parsed.duplicates : [])
    .filter((d) => d && byId.has(d.a) && byId.has(d.b) && d.a !== d.b)
    .map((d) => ({ a: d.a, b: d.b, reason: typeof d.reason === 'string' ? d.reason : '' }));
  const coverageGaps = (Array.isArray(parsed.coverageGaps) ? parsed.coverageGaps : [])
    .filter((g) => g && typeof g.area === 'string' && g.area.trim())
    .map((g) => ({ area: g.area.trim(), detail: typeof g.detail === 'string' ? g.detail.trim() : '' }));
  const requiredFieldsWithoutNegative = (Array.isArray(parsed.requiredFieldsWithoutNegative) ? parsed.requiredFieldsWithoutNegative : [])
    .filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim());
  return { review: { overallScore, cases: out, duplicates, coverageGaps, requiredFieldsWithoutNegative, reviewedIds: cases.map((c) => c.id) }, warnings };
}

/**
 * GEN-09 A case's review state now: its score, and whether the case changed after the review ("before your edit").
 * @returns {{score:number, stale:boolean, entry:any}|null}
 */
export function caseReview(review, c) {
  const e = review && review.cases && review.cases[c.id];
  if (!e) return null;
  return { score: e.score, stale: e.hash !== caseHash(c), entry: e };
}

/** GEN-09 / EXP-01 / EXP-04 Scores for exports, by case id: "4.2", or "4.2 (before edit)" when stale. */
export function exportScores(review, cases) {
  const out = {};
  for (const c of cases || []) {
    const r = caseReview(review, c);
    if (r) out[c.id] = r.stale ? `${r.score} (before edit)` : String(r.score);
  }
  return out;
}

/** GEN-09 Score band for the badge style; the text always carries the number (never color alone, CON-07). */
export function scoreBand(score) {
  if (score == null) return '';
  if (score < 3) return 'low';
  if (score < 4) return 'mid';
  return 'high';
}
