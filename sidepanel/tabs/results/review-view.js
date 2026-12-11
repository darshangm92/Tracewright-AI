// GEN-09 AI review on the Results tab: reviewer and estimate before the run (owner decision 30), "Review suite",
// overall score, suite findings, per-case scores with reasons and "Apply fix". Badges carry the number in text.
import { reviewModelFor, reviewerChoices, caseReview, scoreBand } from '../../../shared/review.js';
import { REVIEW_CRITERIA } from '../../../shared/schema.js';
import { buildReviewRequest, buildRegenerateRequest } from '../../../background/quality-input.js';
import { estimateCostText } from '../../../background/llm/usage.js';
import { h, field, select, message, announce } from '../../lib/ui.js';
import { state, saveSettings, jobRunning, modelIds } from '../../lib/store.js';
import { modelLabel } from '../../../shared/local-model.js';
import { startModelJob } from '../../lib/budget.js';

const LABELS = { clarity: 'Clarity', atomicity: 'Atomicity', executability: 'Executability', expectedResult: 'Expected result', grounding: 'Grounding' };

/** LLM-10 Groq models, then local models when they are on. */
function availableModels() {
  return modelIds();
}

/** GEN-09 Score badge: "Score 4.2 / 5", "(before your edit)" when the case changed after the review. */
export function scoreBadge(review, c) {
  const r = caseReview(review, c);
  if (!r) return null;
  return h('span', { class: `score score-${scoreBand(r.score)}${r.stale ? ' score-stale' : ''}`, text: `Score ${r.score} / 5${r.stale ? ' (before your edit)' : ''}` });
}

/** Cost text for an estimate (owner decision 37: never $0 when unknown). */
const costText = estimateCostText;

/**
 * GEN-09 The review section.
 * @param {{unmask:(v:any)=>any, why:string}} o `why` is why model jobs cannot start now ('' when they can)
 */
export function reviewSection(o) {
  const r = state.results;
  const reviewer = reviewModelFor(state.settings.reviewModel, r.model, availableModels());
  const job = state.job;
  const parts = [h('h2', { text: 'AI review' })];
  if (!reviewer.model) {
    // Owner decisions 30 and 55: stop and ask; the generating model is refused and not offered, nothing substituted.
    const choices = reviewerChoices(availableModels(), r.model);
    const options = [{ value: '', label: choices.length ? 'Choose a review model' : 'No independent model available' }, ...choices.map((m) => ({ value: m, label: modelLabel(m) }))];
    parts.push(message('error', reviewer.error),
      field('Review model', select(options, '', (v) => { if (v) saveSettings({ reviewModel: v }); }),
        choices.length ? `${modelLabel(r.model)} generated these cases and is not offered, nor is the same model through another provider or version (decision 65.3).` : 'Add or refresh models in Settings: only the model that generated these cases (or the same model through another provider) is available.'));
  } else {
    let req = null;
    try { req = buildReviewRequest(state.settings, r, state.recording, reviewer.model, state.metadata); } catch { req = null; }
    parts.push(h('p', { id: 'reviewer-line' },
      // LLM-13: models are named as in the pickers (a Groq id is unchanged; others name their provider).
      'Reviewer: ', h('strong', { text: modelLabel(reviewer.model) }),
      reviewer.auto ? ` (automatic: a different model from ${modelLabel(r.model)}, which generated these cases)` : ' (chosen in Settings)',
      req ? `. Estimate: ~${req.estimate.inputTokens.toLocaleString()} in / ~${req.estimate.outputTokens.toLocaleString()} out tokens, ${costText(req.estimate)}.` : '.'));
    if (req && !req.withRecording) parts.push(h('p', { class: 'hint', text: 'The recording of this run is not open, so grounding is judged without its steps.' }));
    parts.push(h('div', { class: 'row' },
      h('button', {
        type: 'button', class: 'btn btn-primary', text: r.review ? 'Review again' : 'Review suite', disabled: !!o.why || !req,
        on: { click: async () => {
          const res = await startModelJob('review', {}, req.estimate, `Review ${r.testCases.length} case${r.testCases.length === 1 ? '' : 's'} with ${reviewer.model}`);
          announce(res.ok ? 'Review started.' : res.error || 'The review could not start.');
        } },
      }),
      o.why ? h('span', { class: 'hint', text: o.why }) : null));
  }
  if (job && job.kind === 'review' && jobRunning()) parts.push(h('p', { class: 'hint', role: 'status', text: job.progress }));
  if (job && job.kind === 'review' && job.status === 'failed') parts.push(message('error', job.error || 'The review failed.'));
  const rv = r.review;
  if (rv) {
    const stale = r.testCases.filter((c) => { const x = caseReview(rv, c); return x && x.stale; }).length;
    const unreviewed = r.testCases.filter((c) => !rv.cases[c.id]).length;
    parts.push(
      h('p', { class: 'stat-row' },
        h('span', {}, 'Overall ', h('strong', { class: `score score-${scoreBand(rv.overallScore)}`, id: 'overall-score', text: `${rv.overallScore} / 5` })),
        h('span', {}, 'By ', h('strong', { text: rv.model })),
        h('span', {}, 'On ', h('strong', { text: new Date(rv.at).toLocaleString() }))),
      stale ? h('p', { class: 'hint', text: `${stale} case${stale === 1 ? ' was' : 's were'} edited after the review; ${stale === 1 ? 'its score is' : 'their scores are'} marked "before your edit".` }) : null,
      unreviewed ? h('p', { class: 'hint', text: `${unreviewed} case${unreviewed === 1 ? ' has' : 's have'} no score (added after the review, or not scored). Review again to score them.` }) : null,
      rv.warnings && rv.warnings.length ? message('warning', 'Notes on the review', rv.warnings) : null,
      findings('Possible duplicates', rv.duplicates.map((d) => `${d.a} and ${d.b}${d.reason ? `: ${o.unmask(d.reason)}` : ''}`)),
      findings('Coverage gaps', rv.coverageGaps.map((g) => `${g.area}${g.detail ? `: ${o.unmask(g.detail)}` : ''}`)),
      findings('Required fields without a negative case', rv.requiredFieldsWithoutNegative.map((x) => o.unmask(x))));
  }
  return parts;
}

function findings(title, list) {
  if (!list.length) return h('p', { class: 'hint', text: `${title}: none.` });
  return h('div', {}, h('h3', { text: title }), h('ul', {}, list.map((x) => h('li', { text: x }))));
}

/**
 * GEN-09 The case's review inside its card: five scores, issues, suggested fix and "Apply fix" (GEN-08 with the
 * suggestion as the note).
 * @param {any} stored the stored (masked) case
 * @param {{unmask:(v:any)=>any, why:string}} o
 */
export function caseReviewBlock(stored, o) {
  const r = state.results;
  const x = caseReview(r.review, stored);
  if (!x) return null;
  const e = x.entry;
  const apply = async () => {
    let req;
    try { req = buildRegenerateRequest(state.settings, r, state.recording, stored.id, e.suggestedFix, { metadata: state.metadata, issues: e.issues }); } catch (err) { announce(String(err && err.message)); return; }
    const res = await startModelJob('regenerate', { caseId: stored.id, note: e.suggestedFix, mode: 'applyFix' }, req.estimate, `Apply the review fix to ${stored.id} with ${req.model}`);
    announce(res.ok ? `Applying the fix to ${stored.id}.` : res.error || 'The fix could not start.');
  };
  return h('div', { class: 'case-review' },
    h('h4', { text: `AI review${x.stale ? ' (before your edit)' : ''}` }),
    h('dl', { class: 'review-scores' }, REVIEW_CRITERIA.map((k) => [h('dt', { text: LABELS[k] }), h('dd', { text: `${e.scores[k]} / 5` })])),
    e.issues.length ? h('ul', {}, e.issues.map((i) => h('li', { text: o.unmask(i) }))) : null,
    e.suggestedFix ? h('p', {}, h('strong', { text: 'Suggested fix: ' }), o.unmask(e.suggestedFix)) : null,
    e.suggestedFix ? h('button', { type: 'button', class: 'btn btn-small', text: 'Apply fix', 'aria-label': `Apply fix to ${stored.id}`, disabled: !!o.why, on: { click: apply } }) : null);
}
