// SF-08 Field metadata: parse `sf sobject describe --json`, derive test rules, choose what is sent. Pure module.

export const METADATA_FIELDS_MAX = 120; // per object, owner decision 23 (the SF-05 cap)
export const METADATA_FILE_MAX = 5 * 1024 * 1024; // plan assumption 12
export const RULES_TEXT_MAX = 6000; // pasted validation rules and price rules, each
export const PICKLIST_VALUES_MAX = 30; // plan assumption 13

const TEXT_TYPES = new Set(['string', 'textarea', 'email', 'phone', 'url', 'encryptedstring']);
const NUMBER_TYPES = new Set(['double', 'currency', 'percent']);
const PICKLIST_TYPES = new Set(['picklist', 'multipicklist', 'combobox']);

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * SF-08 / A8 Parse describe output. Accepts the CLI shape `{status, result: {name, label, fields}}` and a plain REST
 * describe `{name, label, fields}`, as text or as an object. Keeps the properties SF-08 lists; picklists keep active
 * values only.
 * @param {string|object} input
 * @returns {{ok:true, object:{name:string, label:string}, fields:object[]} | {ok:false, error:string}}
 */
export function parseDescribe(input) {
  let data = input;
  if (typeof input === 'string') {
    if (input.length > METADATA_FILE_MAX) return { ok: false, error: 'The file is larger than 5 MB. Describe one object at a time.' };
    try { data = JSON.parse(input); } catch { return { ok: false, error: 'This is not valid JSON. Paste the output of "sf sobject describe --sobject <Name> --target-org <alias> --json".' }; }
  }
  if (data && typeof data === 'object' && data.result && typeof data.result === 'object') {
    if (data.status && data.status !== 0) return { ok: false, error: `The describe command failed (status ${data.status}). Run it again and paste the new output.` };
    data = data.result;
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.fields)) {
    return { ok: false, error: 'No "fields" list was found. Paste the output of "sf sobject describe --sobject <Name> --target-org <alias> --json".' };
  }
  const name = typeof data.name === 'string' ? data.name : '';
  if (!name) return { ok: false, error: 'The describe output has no object name.' };
  const fields = [];
  for (const f of data.fields) {
    if (!f || typeof f.name !== 'string' || !f.name) continue;
    fields.push({
      name: f.name,
      label: typeof f.label === 'string' ? f.label : f.name,
      type: typeof f.type === 'string' ? f.type.toLowerCase() : '',
      length: num(f.length),
      nillable: f.nillable !== false,
      createable: !!f.createable,
      updateable: !!f.updateable,
      defaultedOnCreate: !!f.defaultedOnCreate,
      calculated: !!f.calculated,
      picklistValues: Array.isArray(f.picklistValues)
        ? f.picklistValues.filter((p) => p && p.active !== false && typeof p.value === 'string').map((p) => ({ value: p.value, label: typeof p.label === 'string' ? p.label : p.value }))
        : [],
      precision: num(f.precision),
      scale: num(f.scale),
      referenceTo: Array.isArray(f.referenceTo) ? f.referenceTo.filter((r) => typeof r === 'string') : [],
      // TOOL-01 / owner decision 40: a child deleted with its parent needs no cleanup line of its own.
      cascadeDelete: !!f.cascadeDelete,
    });
  }
  return { ok: true, object: { name, label: typeof data.label === 'string' ? data.label : name }, fields };
}

/** SF-08 Required on create: `!nillable && createable && !defaultedOnCreate`. */
export function isRequired(f) {
  return !f.nillable && f.createable && !f.defaultedOnCreate;
}

/**
 * SF-08 / plan assumption 13 Boundary values computed in code (the model does not compute them).
 * Text of length L: L and L + 1 characters. Number with precision p and scale s: the largest value with p - s integer
 * digits and s decimals, the first value with one integer digit too many, and a value with s + 1 decimals.
 * @returns {string[]}
 */
export function boundaries(f) {
  if (TEXT_TYPES.has(f.type) && f.length > 0) {
    return [`${f.length} characters (maximum)`, `${f.length + 1} characters (one over the maximum)`];
  }
  if (NUMBER_TYPES.has(f.type) && f.precision > 0 && f.scale != null && f.scale >= 0 && f.precision >= f.scale) {
    const intDigits = f.precision - f.scale;
    const max = (intDigits ? '9'.repeat(intDigits) : '0') + (f.scale ? '.' + '9'.repeat(f.scale) : '');
    const over = '1' + '0'.repeat(intDigits);
    const extra = '1.' + '1'.repeat(f.scale + 1);
    return [`${max} (largest value)`, `${over} (one integer digit too many)`, `${extra} (${f.scale + 1} decimal${f.scale + 1 > 1 ? 's' : ''}, one more than allowed)`];
  }
  return [];
}

/** SF-08 The derived rules for one field, as short phrases. */
export function fieldRules(f) {
  const rules = [];
  if (isRequired(f)) rules.push('required on create');
  if (f.calculated) rules.push('calculated (formula or roll-up): read-only, assert its value, never edit it');
  else if (!f.createable && !f.updateable) rules.push('read-only');
  else if (f.createable && !f.updateable) rules.push('set on create only, not editable afterwards');
  const b = boundaries(f);
  if (b.length) rules.push('boundaries: ' + b.join('; '));
  if (PICKLIST_TYPES.has(f.type) && f.picklistValues.length) {
    const vals = f.picklistValues.slice(0, PICKLIST_VALUES_MAX).map((p) => p.label);
    const more = f.picklistValues.length - vals.length;
    rules.push(`${f.type === 'multipicklist' ? 'multi-select values' : 'values'}: ${vals.join(', ')}${more > 0 ? ` (+${more} more)` : ''}`);
  }
  if (f.type === 'reference' && f.referenceTo.length) rules.push(`lookup to ${f.referenceTo.join(' or ')}`);
  return rules;
}

/**
 * SF-08 / owner decision 23 Choose the fields to send: observed in the recording, then required on create, then
 * selected by the user; at most `cap` per object, the rest dropped in that priority order.
 * @param {object[]} fields parsed fields
 * @param {{observedNames?:Iterable<string>, observedLabels?:Iterable<string>, selected?:Iterable<string>, cap?:number}} opts
 *        names are API names (case-insensitive), labels are on-screen labels (case-insensitive)
 * @returns {{fields:{field:object, reason:'observed'|'required'|'selected'}[], dropped:string[], notSent:number}}
 */
export function selectFields(fields, opts = {}) {
  const cap = opts.cap || METADATA_FIELDS_MAX;
  const lower = (it) => new Set(Array.from(it || [], (x) => String(x).toLowerCase()));
  const names = lower(opts.observedNames);
  const labels = lower(opts.observedLabels);
  const selected = lower(opts.selected);
  const tiers = { observed: [], required: [], selected: [] };
  for (const f of fields || []) {
    if (names.has(f.name.toLowerCase()) || labels.has(String(f.label).toLowerCase())) tiers.observed.push(f);
    else if (isRequired(f)) tiers.required.push(f);
    else if (selected.has(f.name.toLowerCase())) tiers.selected.push(f);
  }
  const ordered = [
    ...tiers.observed.map((field) => ({ field, reason: /** @type {const} */ ('observed') })),
    ...tiers.required.map((field) => ({ field, reason: /** @type {const} */ ('required') })),
    ...tiers.selected.map((field) => ({ field, reason: /** @type {const} */ ('selected') })),
  ];
  const kept = ordered.slice(0, cap);
  return {
    fields: kept,
    dropped: ordered.slice(cap).map((x) => x.field.name),
    notSent: (fields || []).length - kept.length,
  };
}

function typeText(f) {
  if (TEXT_TYPES.has(f.type) && f.length) return `${f.type} ${f.length}`;
  if (NUMBER_TYPES.has(f.type) && f.precision) return `${f.type} ${f.precision},${f.scale || 0}`;
  return f.type || 'unknown';
}

/**
 * SF-08 Prompt block for one object.
 * @param {{object:{name:string, label:string}, fields:object[], validationRules?:string, priceRules?:string}} entry
 * @param {{observedNames?:Iterable<string>, observedLabels?:Iterable<string>, selected?:Iterable<string>}} opts
 * @returns {{text:string, sent:number, dropped:string[], notSent:number}}
 */
export function formatMetadataBlock(entry, opts = {}) {
  const pick = selectFields(entry.fields, opts);
  const out = [`### ${entry.object.label} (${entry.object.name}): ${pick.fields.length} of ${entry.fields.length} fields`];
  out.push('Field label (API name, type): rules');
  for (const { field: f } of pick.fields) {
    const rules = fieldRules(f);
    out.push(`- ${f.label} (${f.name}, ${typeText(f)})${rules.length ? ': ' + rules.join('; ') : ''}`);
  }
  const vr = String(entry.validationRules || '').trim().slice(0, RULES_TEXT_MAX);
  const pr = String(entry.priceRules || '').trim().slice(0, RULES_TEXT_MAX);
  if (vr) out.push('Validation rules (pasted by the tester):', vr);
  if (pr) out.push('Price rules (pasted by the tester):', pr);
  return { text: out.join('\n'), sent: pick.fields.length, dropped: pick.dropped, notSent: pick.notSent };
}

/** Owner decision 27: event types that edit, populate or assert a field. */
const FIELD_EVENTS = new Set(['change', 'select', 'check', 'pickDate', 'gridEdit', 'assert', 'upload']);
/** Clicks on these roles populate a field (picklists, lookups, checkboxes). */
const FIELD_CLICK_ROLES = new Set(['combobox', 'checkbox', 'switch', 'radio']);

/**
 * SF-08 / owner decision 27 Fields the tester interacted with: edited, populated or asserted, or named by a recorded
 * field error. A field that only appeared on a page (snapshot) is not observed.
 * Names come from the recorded `data-target-selection-name` (`sfdc:RecordField.<Object>.<Field>`, this object only)
 * and the CPQ `field` attribute of a grid edit; labels from the control's label or accessible name.
 * @returns {{names:Set<string>, labels:Set<string>}}
 */
export function observedFields(recording, objectName) {
  const names = new Set();
  const labels = new Set();
  const obj = String(objectName || '').toLowerCase();
  for (const e of (recording && recording.events) || []) {
    const t = e.target;
    const touches = FIELD_EVENTS.has(e.type) || (e.type === 'click' && t && FIELD_CLICK_ROLES.has(t.role));
    if (touches && t) {
      if (t.label) labels.add(t.label);
      if (t.accessibleName) labels.add(t.accessibleName);
      const m = /^sfdc:RecordField\.([^.]+)\.(.+)$/.exec(t.selectionName || '');
      if (m && (!obj || m[1].toLowerCase() === obj)) names.add(m[2]);
    }
    if (e.type === 'gridEdit') {
      if (e.column) labels.add(e.column);
      if (e.columnField) names.add(e.columnField);
    }
    if (e.type === 'observe' && e.kind === 'fieldError' && e.field) labels.add(e.field);
  }
  return { names, labels };
}
