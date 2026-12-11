// GEN-05 normalization, validation and renumbering of model output; GEN-07 case helpers. Pure module.
import { COVERAGE_TYPES, PRIORITIES } from './constants.js';
import { validate, TEST_CASE_SCHEMA, TEST_SUITE_SCHEMA } from './schema.js';

const toStr = (v) => (v == null ? '' : typeof v === 'string' ? v.trim() : typeof v === 'object' ? JSON.stringify(v) : String(v));

function toStrArray(v) {
  if (v == null || v === '') return [];
  if (Array.isArray(v)) return v.map(toStr).filter(Boolean);
  if (typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k} = ${toStr(x)}`);
  return [toStr(v)].filter(Boolean);
}

function canonicalEnum(v, allowed) {
  const s = toStr(v).toLowerCase();
  return allowed.find((a) => a.toLowerCase() === s) || toStr(v);
}

function toBool(v) {
  if (typeof v === 'boolean') return v;
  const s = toStr(v).toLowerCase();
  if (['true', 'yes', 'y', '1'].includes(s)) return true;
  if (['false', 'no', 'n', '0'].includes(s)) return false;
  return v;
}

/**
 * GEN-05 Normalize shape differences that do not change meaning (enum case, string vs array,
 * step strings). Never invents content: missing required fields stay missing and fail validation.
 * @param {any} raw
 */
export function normalizeTestCase(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const c = { ...raw };
  for (const k of ['id', 'title', 'module', 'sfObject', 'userContext', 'expectedResult']) {
    if (k in c) c[k] = toStr(c[k]);
  }
  if ('type' in c) c.type = canonicalEnum(c.type, COVERAGE_TYPES);
  if ('priority' in c) c.priority = canonicalEnum(c.priority, PRIORITIES);
  for (const k of ['tags', 'acceptanceCriteria', 'preconditions', 'dataSetup', 'testData']) c[k] = toStrArray(c[k]);
  if (!('module' in c)) c.module = '';
  if (!('sfObject' in c)) c.sfObject = '';
  if (!('userContext' in c)) c.userContext = '';
  if (Array.isArray(c.steps)) {
    c.steps = c.steps.map((s, i) => {
      if (typeof s === 'string') return { step: i + 1, action: s.trim(), expected: '' };
      if (!s || typeof s !== 'object') return s;
      return { step: i + 1, action: toStr(s.action), expected: toStr(s.expected) };
    });
  }
  if (c.automationCandidate === undefined) c.automationCandidate = { value: false, reason: '' };
  else if (typeof c.automationCandidate !== 'object' || c.automationCandidate === null) {
    c.automationCandidate = { value: toBool(c.automationCandidate), reason: '' };
  } else {
    c.automationCandidate = { value: toBool(c.automationCandidate.value), reason: toStr(c.automationCandidate.reason) };
  }
  return c;
}

/** Format TC-001 style ids. */
export function formatId(n) {
  return 'TC-' + String(n).padStart(3, '0');
}

/**
 * GEN-05 Validate, drop invalid cases (with warnings), renumber when ids are not consecutive,
 * warn when fewer cases than requested or the response was truncated.
 * @param {any} parsed parsed model JSON
 * @param {{requested:number, truncated?:boolean, startId?:number}} opts
 * @returns {{summary:string, testCases:object[], warnings:string[]}}
 */
export function processSuite(parsed, opts) {
  const warnings = [];
  const startId = opts.startId || 1;
  const suiteErrors = validate(parsed, TEST_SUITE_SCHEMA);
  if (suiteErrors.length) {
    return { summary: '', testCases: [], warnings: ['The response does not match the test case format: ' + suiteErrors.slice(0, 3).join('; ')] };
  }
  const valid = [];
  parsed.testCases.forEach((raw, i) => {
    const c = normalizeTestCase(raw);
    const errs = validate(c, TEST_CASE_SCHEMA);
    if (errs.length) {
      const label = c && c.id ? c.id : `case #${i + 1}`;
      warnings.push(`Dropped ${label}: ${errs.slice(0, 2).join('; ')}`);
    } else {
      valid.push(c);
    }
  });
  const consecutive = valid.every((c, i) => c.id === formatId(startId + i));
  if (!consecutive) {
    valid.forEach((c, i) => { c.id = formatId(startId + i); });
    if (valid.length) warnings.push('Case IDs were not consecutive and have been renumbered.');
  }
  if (opts.truncated) warnings.push('The response was cut off at the output limit. Some cases may be missing.');
  if (valid.length < opts.requested) warnings.push(`Received ${valid.length} of ${opts.requested} requested cases.`);
  return { summary: toStr(parsed.summary), testCases: valid, warnings };
}

/** GEN-07 Duplicate a case with the next free id. */
export function duplicateCase(cases, id) {
  const src = cases.find((c) => c.id === id);
  if (!src) return cases;
  const copy = structuredClone(src);
  copy.id = nextId(cases);
  copy.title = src.title + ' (copy)';
  copy.edited = true;
  const idx = cases.indexOf(src);
  return [...cases.slice(0, idx + 1), copy, ...cases.slice(idx + 1)];
}

/** Next free TC id after the highest existing one. */
export function nextId(cases) {
  const max = cases.reduce((m, c) => Math.max(m, Number(String(c.id).replace(/\D/g, '')) || 0), 0);
  return formatId(max + 1);
}

/**
 * Owner decision 10: exports follow the selection when there is one, otherwise the current filter.
 * @param {object[]} cases all cases, in display order
 * @param {string[]} selectedIds
 * @param {object} filters as for filterCases
 * @returns {{cases: object[], scope: 'selected'|'filtered'|'all'}}
 */
export function exportSelection(cases, selectedIds, filters) {
  const sel = new Set(selectedIds || []);
  const picked = cases.filter((c) => sel.has(c.id));
  if (picked.length) return { cases: picked, scope: 'selected' };
  const f = filters || {};
  const active = Object.values(f).some((v) => v && String(v).trim());
  return { cases: active ? filterCases(cases, f) : cases.slice(), scope: active ? 'filtered' : 'all' };
}

/** GEN-07 Filter cases for the Results view. */
export function filterCases(cases, f) {
  const q = (f.search || '').trim().toLowerCase();
  return cases.filter((c) => {
    if (f.priority && c.priority !== f.priority) return false;
    if (f.type && c.type !== f.type) return false;
    if (f.module && c.module !== f.module) return false;
    if (f.sfObject && c.sfObject !== f.sfObject) return false;
    // GEN-07 filter by acceptance criterion.
    if (f.criterion && !(c.acceptanceCriteria || []).includes(f.criterion)) return false;
    if (f.tag && !(c.tags || []).includes(f.tag)) return false;
    if (q) {
      const hay = [c.id, c.title, c.module, c.sfObject, c.expectedResult, ...(c.tags || []), ...(c.steps || []).map((s) => s.action + ' ' + s.expected)].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
