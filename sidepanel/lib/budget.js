// GEN-11 / owner decision 34: every model-backed button starts its job through here. The estimate is checked against
// the caps before the job starts: a confirmation dialog, or the block message. The worker checks again and enforces
// the caps on actual usage between calls.
import { budgetCheck, budgetText, monthSpent, formatUsd } from '../../background/llm/usage.js';
import { h, uid, announce } from './ui.js';
import { state, startJob } from './store.js';

/** Accessible dialog with a title, paragraphs and two buttons. Resolves true on confirm. */
function ask(title, paragraphs, confirmLabel) {
  return new Promise((resolve) => {
    const titleId = uid('dlg');
    const dlg = h('dialog', { 'aria-labelledby': titleId, class: 'budget-dialog' },
      h('h2', { id: titleId, text: title }),
      paragraphs.map((p) => h('p', { text: p })),
      h('div', { class: 'row', style: 'justify-content:flex-end' },
        h('button', { type: 'button', class: 'btn', text: 'Cancel', on: { click: () => close(false) } }),
        h('button', { type: 'button', class: 'btn btn-primary', text: confirmLabel, on: { click: () => close(true) } })));
    function close(v) { dlg.close(); dlg.remove(); resolve(v); }
    dlg.addEventListener('cancel', () => { dlg.remove(); resolve(false); });
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

/**
 * GEN-11 / decision 34 Check an operation's estimate against the caps.
 * @param {{inputTokens:number, outputTokens:number, costUsd:number|null, priceKnown:boolean}} estimate the whole
 *   operation (every batch of a generation together)
 * @param {string} what "Generate 25 test cases", for the dialog
 * @returns {Promise<{ok:boolean, approval?:{confirmed:boolean}, error?:string}>}
 */
export async function checkBudget(estimate, what) {
  const s = state.settings;
  const spent = monthSpent(state.usage);
  // Decision 56: only an estimate for local models only (from the model ids) can skip the caps.
  const check = budgetCheck({ estimateUsd: estimate && estimate.priceKnown ? estimate.costUsd : null, local: !!(estimate && estimate.local === true), monthSpentUsd: spent, budget: s.budget });
  if (check.status === 'ok') return { ok: true, approval: { confirmed: false } };
  if (check.status === 'unpriced') {
    // Decision 34: asks even when the over-cap action is "block".
    const ok = await ask('Cost cannot be checked', [`${what}.`, budgetText(check, estimate)], 'Run anyway');
    return ok ? { ok: true, approval: { confirmed: true } } : { ok: false, error: 'Cancelled: the cost could not be checked against the budget.' };
  }
  const text = budgetText(check, estimate);
  if (check.action === 'block') {
    const error = `${text} Blocked by your budget setting. Raise the cap in Settings, or make the run smaller.`;
    announce(error);
    return { ok: false, error };
  }
  const ok = await ask('Over budget', [`${what} (estimated ${formatUsd(estimate.costUsd)}).`, text, `This month so far: ${formatUsd(spent)}.`], 'Run anyway');
  return ok ? { ok: true, approval: { confirmed: true } } : { ok: false, error: 'Cancelled: over budget.' };
}

/**
 * Start a model-backed job after the budget check. Params get `budget` (the approval) for the worker.
 * @returns {Promise<{ok:boolean, error?:string, jobId?:string}>}
 */
export async function startModelJob(kind, params, estimate, what) {
  const b = await checkBudget(estimate, what);
  if (!b.ok) return { ok: false, error: b.error };
  return startJob(kind, { ...params, budget: b.approval });
}
