// TOOL-03 Model comparison request: one generation request per compared model and the judge's estimate, summed into
// one estimate (owner decision 34: the whole comparison is one run). Pure: shared by the job and the Tools tab.
import { REVIEW_TOKENS_BASE, REVIEW_TOKENS_PER_CASE } from '../shared/constants.js';
import { buildGenerationRequest } from './generate-input.js';
import { costUsd, priceFor } from './llm/usage.js';
import { isLocalModel } from '../shared/local-model.js';

/**
 * @param {any} settings
 * @param {any} recording
 * @param {any[]} metadata
 * @param {string[]} models compared models (2 or 3)
 * @param {string|null} judge the judge model, or null when the review is off
 */
export function buildCompareRequest(settings, recording, metadata, models, judge) {
  const perModel = models.map((model) => {
    const s = { ...settings, model };
    return { model, settings: s, req: buildGenerationRequest(s, recording, { metadata }) };
  });
  const parts = perModel.map((p) => ({ ...p.req.estimate, model: p.model }));
  let judgeEstimate = null;
  if (judge) {
    const first = perModel[0].req;
    const n = first.options.maxCases;
    // The judge reads the recording context and one suite: about the generation input plus the suite.
    const inputTokens = first.estimate.inputTokens + Math.round(first.estimate.outputTokens / 2);
    const outputTokens = REVIEW_TOKENS_BASE + REVIEW_TOKENS_PER_CASE * n;
    const price = priceFor(judge, settings.pricing);
    const one = { inputTokens, outputTokens, costUsd: costUsd(inputTokens, outputTokens, price), priceKnown: !!price, priceVerified: !!(price && price.verified), local: isLocalModel(judge) && !!(price && price.local) };
    judgeEstimate = { ...one, inputTokens: one.inputTokens * models.length, outputTokens: one.outputTokens * models.length, costUsd: one.costUsd == null ? null : one.costUsd * models.length, model: judge };
    parts.push(judgeEstimate);
  }
  const priceKnown = parts.every((p) => p.priceKnown);
  const estimate = {
    inputTokens: parts.reduce((n, p) => n + p.inputTokens, 0),
    outputTokens: parts.reduce((n, p) => n + p.outputTokens, 0),
    costUsd: priceKnown ? parts.reduce((n, p) => n + p.costUsd, 0) : null,
    priceKnown,
    priceVerified: parts.every((p) => p.priceVerified),
    local: parts.every((p) => p.local), // LLM-10: only when every part runs on a local model
    calls: perModel.reduce((n, p) => n + p.req.batches.length, 0) + (judge ? models.length : 0),
  };
  return { perModel, estimate, judgeEstimate, parts };
}
