// LLM-08 pre-flight estimate, LLM-09 usage and cost totals, LLM-03 output caps. Pure module.
import { isLocalModel, LOCAL_PRICE } from '../../shared/local-model.js';

/** Expected output tokens per case by detail level (estimate only). */
export const TOKENS_PER_CASE = { concise: 250, standard: 400, detailed: 650 };
const OUTPUT_OVERHEAD = 200;

/** LLM-08 input tokens ≈ characters / 4. */
export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 4);
}

/** LLM-08 expected output tokens from the case count. */
export function expectedOutputTokens(cases, detail = 'standard') {
  return OUTPUT_OVERHEAD + (TOKENS_PER_CASE[detail] || TOKENS_PER_CASE.standard) * Math.max(0, cases);
}

/** LLM-03 per-model output cap from the editable table (first matching pattern wins). */
export function outputCapFor(model, caps) {
  for (const row of caps || []) {
    try { if (new RegExp(row.pattern).test(model)) return row.cap; } catch { /* invalid pattern skipped */ }
  }
  return 8192;
}

/** LLM-09 price row for a model, or null when unknown. Owner decision 49: a local model's price is a known $0. */
export function priceFor(model, pricing) {
  if (isLocalModel(model)) return LOCAL_PRICE;
  return (pricing || []).find((p) => p.model === model) || null;
}

/** LLM-09 cost in USD from token counts and a price row (USD per 1M tokens). */
export function costUsd(inputTokens, outputTokens, price) {
  if (!price) return null;
  return (inputTokens * price.input + outputTokens * price.output) / 1e6;
}

/**
 * LLM-08 Pre-flight estimate before a call.
 * @param {{system:string, user:string, cases?:number, detail?:string, expectedOutput?:number, model:string,
 *          pricing:object[], tpmLimits?:Record<string, number>}} p
 */
export function estimateRun(p) {
  const inputTokens = estimateTokens(p.system) + estimateTokens(p.user);
  const outputTokens = p.expectedOutput != null ? p.expectedOutput : expectedOutputTokens(p.cases || 0, p.detail);
  const price = priceFor(p.model, p.pricing);
  const cost = costUsd(inputTokens, outputTokens, price);
  const tpm = p.tpmLimits && p.tpmLimits[p.model];
  const total = inputTokens + outputTokens;
  return {
    inputTokens,
    outputTokens,
    costUsd: cost,
    priceKnown: !!price,
    priceVerified: !!(price && price.verified),
    // Decision 56: "local" comes from the model id, never from an editable price row.
    local: isLocalModel(p.model) && !!(price && price.local),
    tpmLimit: tpm || null,
    tpmWarning: tpm ? total > tpm : false,
  };
}

/** Month key for the running total (local time). */
export function monthKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * LLM-09 Add one call to the running totals. Owner decision 49: local calls (`rec.local`) go into the month's
 * `local` counters only, so the cloud totals stay Groq's.
 * @param {any} totals previous totals ({months:{}}) or undefined
 * @param {{model:string, inputTokens:number, outputTokens:number, reasoningTokens:number, durationMs:number, costUsd:number|null, at?:Date, local?:boolean}} rec
 */
export function addUsage(totals, rec) {
  const t = totals && totals.months ? structuredClone(totals) : { months: {} };
  const key = monthKey(rec.at || new Date());
  const m = t.months[key] || { calls: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, costUsd: 0, unpricedCalls: 0 };
  if (rec.local) {
    const l = m.local || { calls: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
    l.calls += 1;
    l.inputTokens += rec.inputTokens || 0;
    l.outputTokens += rec.outputTokens || 0;
    l.reasoningTokens += rec.reasoningTokens || 0;
    m.local = l;
    t.months[key] = m;
    t.last = { ...rec, at: (rec.at || new Date()).toISOString() };
    return t;
  }
  m.calls += 1;
  m.inputTokens += rec.inputTokens || 0;
  m.outputTokens += rec.outputTokens || 0;
  m.reasoningTokens += rec.reasoningTokens || 0;
  if (rec.costUsd == null) m.unpricedCalls += 1;
  else m.costUsd = Math.round((m.costUsd + rec.costUsd) * 1e6) / 1e6;
  t.months[key] = m;
  t.last = { ...rec, at: (rec.at || new Date()).toISOString() };
  return t;
}

/** Format a USD amount for display. */
export function formatUsd(v) {
  if (v == null) return 'unknown';
  if (v === 0) return '$0.00';
  if (v < 0.01) return '<$0.01';
  return '$' + v.toFixed(2);
}

/**
 * LLM-08 / owner decision 37 The cost of an estimate as shown before a call: a price, or "unknown (price unavailable
 * for this model)". An unknown cost is never shown as $0.00.
 * @param {{costUsd:number|null, priceKnown:boolean, priceVerified?:boolean}|null|undefined} est
 */
export function estimateCostText(est) {
  if (!est) return '';
  if (est.local) return '$0.00 (local model)';
  return est.priceKnown && est.costUsd != null ? `${formatUsd(est.costUsd)}${est.priceVerified ? '' : ' (check pricing)'}` : 'unknown (price unavailable for this model)';
}

/**
 * Owner decision 37 The note shown before a call to a model without a price, for buttons with no estimate on screen
 * (Regenerate, Fix with AI). Empty when the model has a price.
 */
export function unpricedNote(model, pricing) {
  return model && !priceFor(model, pricing) ? `Price unavailable for ${model}: the cost of this call will be recorded as unknown.` : '';
}

/**
 * Owner decision 34: add two costs where an unknown cost stays unknown (null), never zero.
 * @param {number|null|undefined} a
 * @param {number|null|undefined} b
 */
export function sumCost(a, b) {
  if (a === null || b === null) return null;
  return Math.round(((a || 0) + (b || 0)) * 1e6) / 1e6;
}

/** GEN-11 This month's priced spend from the stored totals. */
export function monthSpent(totals, date = new Date()) {
  const m = totals && totals.months && totals.months[monthKey(date)];
  return m ? m.costUsd || 0 : 0;
}

const capValue = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v));

/**
 * GEN-11 / owner decision 34 Pre-flight budget check for one user-initiated operation (all its calls together).
 * - No cap set: "ok".
 * - A cap is set but the model has no price: "unpriced" (the cap cannot be verified; always asks, even on "block").
 * - Decision 56 (decision 53 conformance): a run conclusively identified as local (`local === true`, every call on
 *   a local model) with a known estimate of exactly $0 is "ok" and marked `exempt: 'local'`. A $0 price alone is not
 *   enough: a Groq or unknown-provider run with an edited $0 price is checked against the caps like any other.
 * - The estimate is above the per-run cap, or this month's spend plus the estimate is above the monthly cap: "over",
 *   with the over-cap action ("confirm" or "block").
 * @param {{estimateUsd:number|null, local?:boolean, monthSpentUsd?:number, budget?:{perRunUsd?:number|null,
 *          monthlyUsd?:number|null, action?:string}}} p
 * @returns {{status:'ok'|'unpriced'|'over', action:'confirm'|'block', over:{cap:'run'|'month', capUsd:number,
 *            amountUsd:number}[], perRunUsd:number|null, monthlyUsd:number|null, exempt?:'local'}}
 */
export function budgetCheck(p) {
  const b = p.budget || {};
  const perRunUsd = capValue(b.perRunUsd);
  const monthlyUsd = capValue(b.monthlyUsd);
  const action = b.action === 'block' ? 'block' : 'confirm';
  const base = { action, over: [], perRunUsd, monthlyUsd };
  if (perRunUsd == null && monthlyUsd == null) return { ...base, status: 'ok' };
  if (p.estimateUsd == null) return { ...base, status: 'unpriced' };
  // Decisions 53 and 56: only a conclusively local run with a known $0 cost skips the caps; it adds no spend.
  if (p.local === true && p.estimateUsd === 0) return { ...base, status: 'ok', exempt: 'local' };
  const spent = p.monthSpentUsd || 0;
  const over = [];
  if (perRunUsd != null && p.estimateUsd > perRunUsd) over.push({ cap: 'run', capUsd: perRunUsd, amountUsd: p.estimateUsd });
  if (monthlyUsd != null && spent + p.estimateUsd > monthlyUsd) over.push({ cap: 'month', capUsd: monthlyUsd, amountUsd: spent + p.estimateUsd });
  return { ...base, status: over.length ? 'over' : 'ok', over };
}

/**
 * Owner decision 34 What one run may spend, fixed when it starts: each cap, or what the user confirmed when the
 * estimate was over it. `null` means no limit for that cap.
 * @param {ReturnType<typeof budgetCheck>} check
 * @param {{estimateUsd:number|null, monthSpentUsd?:number, confirmed?:boolean}} p
 */
export function runAllowance(check, p) {
  const confirmedOver = (cap) => !!p.confirmed && check.over.some((o) => o.cap === cap);
  const est = p.estimateUsd || 0;
  return {
    runUsd: check.perRunUsd == null ? null : Math.max(check.perRunUsd, confirmedOver('run') ? est : 0),
    monthUsd: check.monthlyUsd == null ? null : Math.max(check.monthlyUsd, confirmedOver('month') ? (p.monthSpentUsd || 0) + est : 0),
  };
}

/**
 * Owner decision 34 Enforcement as calls complete: the reason to stop before the next call, or '' to go on. A call
 * that has started cannot be stopped; the cap stops the next one. Unknown costs cannot be enforced.
 * @param {{runUsd:number|null, monthUsd:number|null}} allowance
 * @param {{runSpentUsd:number|null, monthSpentUsd:number}} spent
 */
export function budgetStop(allowance, spent) {
  if (allowance.runUsd != null && spent.runSpentUsd != null && spent.runSpentUsd > allowance.runUsd) {
    return `This run has spent ${formatUsd(spent.runSpentUsd)}, above its limit of ${formatUsd(allowance.runUsd)}. The remaining calls were not made.`;
  }
  if (allowance.monthUsd != null && spent.monthSpentUsd > allowance.monthUsd) {
    return `This month's spend is ${formatUsd(spent.monthSpentUsd)}, above the monthly limit of ${formatUsd(allowance.monthUsd)}. The remaining calls were not made.`;
  }
  return '';
}

/** GEN-11 The sentence a dialog or message shows for a check that is not "ok". */
export function budgetText(check, estimate) {
  if (check.status === 'unpriced') {
    const tokens = estimate && estimate.inputTokens != null ? ` Estimate: about ${(estimate.inputTokens + (estimate.outputTokens || 0)).toLocaleString('en-US')} tokens (${estimate.inputTokens.toLocaleString('en-US')} in, ${(estimate.outputTokens || 0).toLocaleString('en-US')} out).` : '';
    return `This model has no price in the pricing table, so the budget cap cannot be verified. The cost will be recorded as unknown.${tokens}`;
  }
  return check.over.map((o) => (o.cap === 'run'
    ? `The estimated cost (${formatUsd(o.amountUsd)}) is above the per-run cap of ${formatUsd(o.capUsd)}.`
    : `This month's spend plus the estimate (${formatUsd(o.amountUsd)}) is above the monthly cap of ${formatUsd(o.capUsd)}.`)).join(' ');
}
