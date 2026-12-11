// GEN-06 Batching: split the case count into sequential calls and split the code-computed type and priority
// distribution exactly across them, so the batch counts always add up to the totals. Pure module.
import { BATCH_SIZE_MIN, BATCH_SIZE_MAX, BATCH_SIZE_DEFAULT } from './constants.js';

/** GEN-06 Batch size from settings, within bounds. */
export function clampBatchSize(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n <= 0) return BATCH_SIZE_DEFAULT;
  return Math.min(BATCH_SIZE_MAX, Math.max(BATCH_SIZE_MIN, n));
}

/**
 * GEN-06 Order the keys of a count map so each one is spread evenly over the sequence (a Functional case is not
 * followed by all the Negative ones). The first entry goes first on ties, so the happy path leads.
 * @param {Record<string, number>} counts
 * @returns {string[]} one key per unit, length = sum of counts
 */
export function spreadSequence(counts) {
  const keys = Object.keys(counts).filter((k) => counts[k] > 0);
  const total = keys.reduce((a, k) => a + counts[k], 0);
  const used = Object.fromEntries(keys.map((k) => [k, 0]));
  const out = [];
  for (let pos = 1; pos <= total; pos++) {
    let best = null;
    let bestLag = -Infinity;
    for (const k of keys) {
      if (used[k] >= counts[k]) continue;
      const lag = (counts[k] * pos) / total - used[k];
      if (lag > bestLag + 1e-9) { best = k; bestLag = lag; }
    }
    used[best]++;
    out.push(best);
  }
  return out;
}

function tally(list) {
  const out = {};
  for (const k of list) out[k] = (out[k] || 0) + 1;
  return out;
}

/** Keep the key order of the full distribution in a batch's slice. */
function ordered(full, part) {
  const out = {};
  for (const k of Object.keys(full)) if (part[k]) out[k] = part[k];
  return out;
}

/**
 * GEN-06 Plan the batches. One batch when the total fits in the batch size (the prompt is then unchanged).
 * @param {number} total cases requested
 * @param {number} batchSize
 * @param {{byType:Record<string,number>, byPriority:Record<string,number>}} distribution for the whole run
 * @param {number} [startId] first case number of the run
 * @returns {{index:number, firstId:number, count:number, byType:Record<string,number>, byPriority:Record<string,number>}[]}
 */
export function planBatches(total, batchSize, distribution, startId = 1) {
  const size = clampBatchSize(batchSize);
  const n = Math.max(1, Math.ceil(total / size));
  if (n === 1) return [{ index: 0, firstId: startId, count: total, byType: { ...distribution.byType }, byPriority: { ...distribution.byPriority } }];
  const types = spreadSequence(distribution.byType);
  const prios = spreadSequence(distribution.byPriority);
  const out = [];
  for (let i = 0, from = 0; i < n; i++) {
    const count = Math.min(size, total - from);
    out.push({
      index: i,
      firstId: startId + from,
      count,
      byType: ordered(distribution.byType, tally(types.slice(from, from + count))),
      byPriority: ordered(distribution.byPriority, tally(prios.slice(from, from + count))),
    });
    from += count;
  }
  return out;
}
