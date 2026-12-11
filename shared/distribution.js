// GEN-04 Distribution of cases by coverage type and priority, computed in code. Pure module.
import { COVERAGE_TYPES, PRIORITIES } from './constants.js';

const PRIORITY_WEIGHTS = { High: 0.4, Medium: 0.4, Low: 0.2 };

/** Largest-remainder apportionment of `total` over weights. Ties go to the earlier entry. */
export function apportion(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const exact = weights.map((w) => (total * w) / sum);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => ({ i, r: x - Math.floor(x) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k].i]++;
  return out;
}

/**
 * GEN-04 Distribution by type (even split, Functional first for the happy path) and by priority
 * (High 40%, Medium 40%, Low 20%, renormalized over the selected priorities).
 * @param {number} total
 * @param {string[]} types selected coverage types
 * @param {string[]} priorities selected priorities
 * @returns {{byType: Record<string, number>, byPriority: Record<string, number>}}
 */
export function computeDistribution(total, types, priorities) {
  const t = COVERAGE_TYPES.filter((x) => types.includes(x));
  const p = PRIORITIES.filter((x) => priorities.includes(x));
  if (!t.length) t.push('Functional');
  if (!p.length) p.push('High');
  const typeCounts = apportion(total, t.map(() => 1));
  const prioCounts = apportion(total, p.map((x) => PRIORITY_WEIGHTS[x]));
  const byType = {};
  t.forEach((x, i) => { if (typeCounts[i] > 0) byType[x] = typeCounts[i]; });
  const byPriority = {};
  p.forEach((x, i) => { if (prioCounts[i] > 0) byPriority[x] = prioCounts[i]; });
  return { byType, byPriority };
}
