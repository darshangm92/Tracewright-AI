// TOOL-03 Model comparison. Owner decision 42: code computes the objective measures (schema validity, provenance
// failures, coverage, prohibited-pattern counts); one independent judge scores quality only, with the same rubric
// for every suite, model names hidden and the order shuffled. Pure module.
import { titleSimilarity } from './title-match.js';
import { sameModel, sameModelElsewhere, modelLabel } from './local-model.js';

export const COMPARE_MODELS_MIN = 2;
export const COMPARE_MODELS_MAX = 3;
export const JUDGE_ORDER = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];

/**
 * Owner decisions 42 and 55 The judge: never a compared model (by provider-and-model identity). "auto" takes the first of gpt-oss-120b and gpt-oss-20b, then
 * any other available model, that is not compared. `model` is null when there is none: the panel stops and asks.
 * @returns {{model:string|null, auto:boolean, error:string}}
 */
export function compareJudge(setting, compared, available) {
  // Owner decision 55: "compared" means the same provider-and-model identity, not the same displayed id.
  const comparedSet = { has: (m) => (compared || []).some((c) => sameModel(c, m)) };
  const avail = new Set(available);
  if (setting && setting !== 'auto') {
    if (comparedSet.has(setting)) {
      // Decision 65.3: the same underlying model through another provider, version or snapshot is not independent.
      const twin = (compared || []).find((c) => sameModel(c, setting));
      const why = !sameModelElsewhere(twin, setting) ? 'is one of the compared models' : `is the same underlying model as the compared model ${modelLabel(twin)} (another provider, version or snapshot)`;
      return { model: null, auto: false, error: `The judge ${modelLabel(setting)} ${why}. Choose a model that is not compared.` };
    }
    if (!avail.has(setting)) return { model: null, auto: false, error: `The judge ${setting} is not in your model list. Refresh the list in Settings or choose another judge.` };
    return { model: setting, auto: false, error: '' };
  }
  const pick = [...JUDGE_ORDER, ...available].find((m) => avail.has(m) && !comparedSet.has(m));
  return pick ? { model: pick, auto: true, error: '' } : { model: null, auto: true, error: 'No independent judge is available: every configured model is being compared. Compare fewer models, or add a model in Settings, then choose it as the judge.' };
}

/** Phrases that make a manual step or result unverifiable. */
export const PROHIBITED = [
  { id: 'etc', label: '"etc."', re: /\betc\b\.?/gi },
  { id: 'asExpected', label: '"as expected"', re: /\bas expected\b/gi },
  { id: 'works', label: '"works correctly / properly / fine"', re: /\bworks? (?:correctly|properly|fine|as intended)\b/gi },
  { id: 'placeholder', label: 'TBD or TODO', re: /\b(?:TBD|TODO)\b/g },
  { id: 'verifyAll', label: '"verify everything / all"', re: /\bverify (?:everything|all(?: fields)?)\b/gi },
  { id: 'lorem', label: 'lorem ipsum', re: /lorem ipsum/gi },
];

function caseText(c) {
  return [c.title, c.expectedResult, ...(c.preconditions || []), ...(c.testData || []), ...(c.steps || []).flatMap((s) => [s.action, s.expected])].join('\n');
}

/** Quoted on-screen names and values in step actions ("Click \"Save\"", Enter "Acme"). */
function quoted(text) {
  return [...String(text).matchAll(/"([^"]{1,80})"/g)].map((m) => m[1].trim()).filter(Boolean);
}

/**
 * Owner decision 42 The objective measures of one suite, computed in code.
 * @param {{testCases:any[], warnings?:string[]}} suite
 * @param {{requested:number, coverage:string[], criteria?:string[], corpus:string}} o `corpus` is what the model was
 *   given (masked recording steps, snapshot labels and values, metadata labels), lowercased by this function
 */
export function suiteMeasures(suite, o) {
  const cases = suite.testCases || [];
  const corpus = String(o.corpus || '').toLowerCase();
  const dropped = (suite.warnings || []).filter((w) => /Dropped /.test(w)).length;
  const unsupported = [];
  for (const c of cases) {
    for (const s of c.steps || []) for (const q of quoted(s.action)) if (!corpus.includes(q.toLowerCase())) unsupported.push(`${c.id}: "${q}"`);
  }
  const types = new Set(cases.map((c) => c.type));
  const missingTypes = (o.coverage || []).filter((t) => !types.has(t));
  const criteria = o.criteria || [];
  const coveredCriteria = criteria.filter((id) => cases.some((c) => (c.acceptanceCriteria || []).includes(id)));
  const patterns = {};
  let patternTotal = 0;
  for (const p of PROHIBITED) {
    const n = cases.reduce((sum, c) => sum + (caseText(c).match(p.re) || []).length, 0);
    if (n) { patterns[p.label] = n; patternTotal += n; }
  }
  let nearDuplicates = 0;
  for (let i = 0; i < cases.length; i++) for (let j = i + 1; j < cases.length; j++) if (titleSimilarity(cases[i].title, cases[j].title) >= 0.8) nearDuplicates++;
  return {
    requested: o.requested,
    valid: cases.length,
    dropped,
    schemaValid: dropped === 0 && cases.length > 0,
    unsupportedValues: unsupported.length,
    unsupportedExamples: unsupported.slice(0, 5),
    typesCovered: [...types].sort(),
    missingTypes,
    criteriaCovered: coveredCriteria.length,
    criteriaTotal: criteria.length,
    prohibited: patterns,
    prohibitedTotal: patternTotal,
    nearDuplicates,
  };
}

/** Owner decision 42 Neutral labels (Suite A, B, C) and a shuffled judging order; `random` is injectable for tests. */
export function judgingOrder(n, random = Math.random) {
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  return order;
}

export const suiteLabel = (i) => `Suite ${String.fromCharCode(65 + i)}`;
