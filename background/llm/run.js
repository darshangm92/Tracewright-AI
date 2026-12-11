// Owner decision 34 and the shared model-call wrapper: one user-initiated operation is one "run". Every model call
// of every job goes through run.call(), so budget enforcement, usage recording, streaming progress, retries (inside
// callModel), cancellation and model metadata behave the same everywhere. Pure of chrome.*: storage is injected.
import { LlmError } from './groq.js';
import { streamCounters } from './sse.js';
import { providerOf, providerInfo } from '../../shared/providers.js';
import {
  estimateTokens, priceFor, costUsd, sumCost, budgetCheck, runAllowance, budgetStop, budgetText,
} from './usage.js';

/**
 * GEN-11 / owner decision 34 Start a run: check the estimate against the caps before any call.
 * @param {{
 *   settings:any, apiKey?:string, keys?:Record<string,string>, keyMessages?:Record<string,string>, monthSpentUsd:number,
 *   estimate:{inputTokens:number, outputTokens:number, costUsd:number|null, priceKnown:boolean},
 *   approval?:{confirmed?:boolean}|null,
 *   callModel:Function, caps?:any, recordUsage:(rec:object)=>Promise<void>, keyMessage?:string, extensionOrigin?:string,
 *   progress?:(s:string, data?:object)=>void, signal?:AbortSignal, now?:()=>number, throttleMs?:number,
 * }} o
 */
export function createRun(o) {
  // LLM-10 / LLM-13: each cloud call needs its own provider's key; a run of local models works without any (checked
  // per call). `apiKey` and `keyMessage` are Groq's (the shape before decision 65).
  const keys = o.keys || { groq: o.apiKey || '' };
  const keyMessages = o.keyMessages || (o.keyMessage ? { groq: o.keyMessage } : {});
  const settings = o.settings;
  const progress = o.progress || (() => {});
  const now = o.now || Date.now;
  const throttleMs = o.throttleMs == null ? 250 : o.throttleMs;
  const estimateUsd = o.estimate && o.estimate.priceKnown ? o.estimate.costUsd : null;
  const confirmed = !!(o.approval && o.approval.confirmed);
  // Decision 56: the estimate says whether every call of the run is on a local model (from the model ids).
  const check = budgetCheck({ estimateUsd, local: !!(o.estimate && o.estimate.local === true), monthSpentUsd: o.monthSpentUsd, budget: settings.budget });
  const localExempt = check.exempt === 'local';
  if (check.status === 'unpriced' && !confirmed) {
    throw new LlmError('budget', `${budgetText(check, o.estimate)} Confirm the run in the panel to go on.`);
  }
  if (check.status === 'over') {
    if (check.action === 'block') throw new LlmError('budget', `${budgetText(check)} The run was blocked. Raise the cap in Settings, or make the run smaller.`);
    if (!confirmed) throw new LlmError('budget', `${budgetText(check)} Confirm the run in the panel to go on.`);
  }
  const allowance = runAllowance(check, { estimateUsd, monthSpentUsd: o.monthSpentUsd, confirmed });
  const calls = [];
  let runSpent = 0; // null once any call has no price (decision 34: unknown, never zero)
  let monthSpent = o.monthSpentUsd || 0;

  /**
   * One model call inside the run.
   * @param {{task:string, model:string, system:string, user:string, json?:boolean, label?:string,
   *          data?:object}} req `label` prefixes progress ("Batch 2 of 3"); `data` is merged into progress numbers.
   */
  async function call(req) {
    const provider = providerOf(req.model);
    const local = provider === 'local';
    const apiKey = local ? '' : keys[provider] || '';
    if (!local && !apiKey) {
      const info = providerInfo(provider);
      throw new LlmError('no_key', keyMessages[provider] || `No ${info ? info.label : 'provider'} API key. Add it in Settings.`);
    }
    // Decision 56: a run that skipped the caps as local fails closed if a call would leave this computer.
    if (localExempt && !local) {
      throw new LlmError('budget', `This run was checked as a local-model run at $0, but ${req.model} is not a local model, so the call was not made. Start the operation again to check it against your budget.`);
    }
    // Owner decision 49: a local call costs $0, so the spend limits never stop it.
    if (calls.length && !local) {
      const stop = budgetStop(allowance, { runSpentUsd: runSpent, monthSpentUsd: monthSpent });
      if (stop) throw new LlmError('budget', stop);
    }
    const label = req.label || 'Answer';
    let last = 0;
    const onDelta = (d) => {
      const t = now();
      if (t - last < throttleMs) return;
      last = t;
      const c = streamCounters(d.text);
      const parts = [`${c.chars.toLocaleString('en-US')} characters`];
      if (req.task === 'testcases' && c.cases) parts.push(`${c.cases} case${c.cases === 1 ? '' : 's'}`);
      if (req.task === 'automation' && c.files) parts.push(`${c.files} file${c.files === 1 ? '' : 's'}`);
      progress(`${label}: receiving, ${parts.join(', ')}...`, { ...(req.data || {}), chars: c.chars, cases: c.cases, files: c.files });
    };
    const res = await o.callModel(
      { task: req.task, model: req.model, system: req.system, user: req.user, json: req.json !== false, stream: settings.stream !== false, signal: o.signal },
      { apiKey, extensionOrigin: o.extensionOrigin, settings, caps: o.caps, onStatus: (s) => progress(s, req.data || null), onDelta },
    );
    // LLM-06: usage from the answer; if absent, the LLM-08 estimate (flagged as estimated).
    const usage = res.usage || { inputTokens: estimateTokens(req.system) + estimateTokens(req.user), outputTokens: estimateTokens(res.text), reasoningTokens: 0, estimated: true };
    const price = priceFor(req.model, settings.pricing);
    const cost = costUsd(usage.inputTokens, usage.outputTokens, price);
    // Owner decision 49: a local call is recorded at a known $0 and marked local, apart from cloud usage.
    await o.recordUsage({ model: req.model, provider, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, reasoningTokens: usage.reasoningTokens, durationMs: res.durationMs, costUsd: cost, ...(local ? { local: true } : {}) });
    runSpent = sumCost(runSpent, cost);
    if (cost != null) monthSpent += cost;
    const record = {
      task: req.task, label: req.label || '', model: req.model, provider, at: now(), durationMs: res.durationMs,
      inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, reasoningTokens: usage.reasoningTokens || 0,
      estimated: !!usage.estimated, costUsd: cost, priceVerified: !!(price && price.verified), streamed: !!res.streamed,
      ...(local ? { local: true } : {}),
    };
    calls.push(record);
    return { ...res, usage, costUsd: cost, priceVerified: record.priceVerified, record };
  }

  /** The run's totals: summed usage, cost (null when any call had no price), every call for usage reporting. */
  function summary() {
    const usage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, estimated: false };
    let cost = 0;
    let durationMs = 0;
    for (const c of calls) {
      usage.inputTokens += c.inputTokens;
      usage.outputTokens += c.outputTokens;
      usage.reasoningTokens += c.reasoningTokens;
      usage.estimated = usage.estimated || c.estimated;
      cost = sumCost(cost, c.costUsd);
      durationMs += c.durationMs || 0;
    }
    return { usage, costUsd: cost, priceVerified: calls.length > 0 && calls.every((c) => c.priceVerified), durationMs, calls: calls.slice() };
  }

  return { call, summary, check, allowance, settings };
}

/**
 * Owner decision 34 Merge a later run's totals into an earlier object's (appended cases, retried batches, accepted
 * regenerations): usage adds up, unknown cost stays unknown, every call is kept.
 */
export function addRunTotals(target, s) {
  const u = target.usage || { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, estimated: false };
  return {
    usage: {
      inputTokens: (u.inputTokens || 0) + s.usage.inputTokens,
      outputTokens: (u.outputTokens || 0) + s.usage.outputTokens,
      reasoningTokens: (u.reasoningTokens || 0) + s.usage.reasoningTokens,
      estimated: !!(u.estimated || s.usage.estimated),
    },
    costUsd: sumCost(target.costUsd === undefined ? 0 : target.costUsd, s.costUsd),
    priceVerified: target.priceVerified !== false && s.priceVerified,
    durationMs: (target.durationMs || 0) + s.durationMs,
    calls: [...(target.calls || []), ...s.calls],
  };
}
