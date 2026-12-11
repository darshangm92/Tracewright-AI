// TOOL-01 / EXP-09 data setup. Owner decision 40: the model proposes logical records; this module validates them
// against the imported metadata and writes every executable artifact (the `sf data tree` plan and files, the setup
// Apex and the cleanup Apex) from the same validated records. Pure module: no chrome.*; unit-tested ("data tree
// builder", TEST-01).
import { isRequired, boundaries } from './metadata.js';

export const DATA_RECORDS_MAX = 50;
/** Fields that never come from the model: system fields and org-specific ids. */
export const DISALLOWED_FIELDS = ['Id', 'OwnerId', 'RecordTypeId', 'CreatedById', 'CreatedDate', 'LastModifiedById', 'LastModifiedDate', 'SystemModstamp', 'IsDeleted', 'MasterRecordId'];
/** Cleanup marks a record by appending the run alias to the first of these text fields the object has. */
export const MARKER_FIELDS = ['Name', 'LastName', 'Subject', 'Title'];
export const CPQ_NOTE = 'Records created by DML may not match Quote Line Editor calculation. For pricing tests, create lines through the UI or the CPQ Quote API (SBQQ.ServiceRouter with QuoteReader / QuoteCalculator).';

const TEXT = new Set(['string', 'textarea', 'email', 'phone', 'url', 'encryptedstring', 'combobox']);
const DECIMAL = new Set(['double', 'currency', 'percent']);
const PLACEHOLDER = /^<[A-Z]+_\d+>$/;

/** A run alias such as "TW1A2B3C4D": uppercase base 36 of the time, stable for one generation. */
export function runAlias(date = new Date()) {
  return `TW${date.getTime().toString(36).toUpperCase().slice(-8)}`;
}

/** `tree` reference ids and Apex variable names: letters and digits only. */
function alnum(s) {
  return String(s).replace(/[^A-Za-z0-9]/g, '');
}

const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();

/** Dates in the corpus in both recorded forms, as YYYY-MM-DD. */
function corpusDates(text) {
  const out = new Set();
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) out.add(`${m[1]}-${m[2]}-${m[3]}`);
  for (const m of text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) out.add(`${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`);
  return out;
}

/** Numbers in the corpus ("25,000", "$1,500.50", "20%"). */
function corpusNumbers(text) {
  const out = new Set();
  for (const m of text.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)) {
    const n = Number(m[0].replace(/,/g, ''));
    if (Number.isFinite(n)) out.add(n);
  }
  return out;
}

/**
 * Owner decision 40 provenance: what the model was given (recording steps and values, cases, context), masked like
 * the prompt. Values are checked against it.
 * @param {string[]} texts
 */
export function buildCorpus(texts) {
  const text = norm((texts || []).join('\n'));
  return { text, dates: corpusDates(text), numbers: corpusNumbers(text) };
}

/** Convert and check one value against its field. */
function typed(f, raw) {
  const v = typeof raw === 'string' ? raw.trim() : raw;
  const s = String(v == null ? '' : v);
  if (TEXT.has(f.type)) {
    if (f.length && s.length > f.length) return { problem: `is ${s.length} characters; the field allows ${f.length}` };
    if (f.type === 'email' && !PLACEHOLDER.test(s) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) return { problem: 'is not an email address' };
    return { value: s, kind: 'string' };
  }
  if (f.type === 'picklist' || f.type === 'multipicklist') {
    const parts = f.type === 'multipicklist' ? s.split(';').map((x) => x.trim()).filter(Boolean) : [s];
    const out = [];
    for (const p of parts) {
      const hit = f.picklistValues.find((x) => x.value === p) || f.picklistValues.find((x) => norm(x.label) === norm(p));
      if (!hit) return { problem: `"${p}" is not an active picklist value` };
      out.push(hit.value);
    }
    return { value: out.join(';'), kind: 'string', picklist: true };
  }
  if (f.type === 'boolean') {
    if (v === true || /^true$/i.test(s)) return { value: true, kind: 'boolean' };
    if (v === false || /^false$/i.test(s)) return { value: false, kind: 'boolean' };
    return { problem: 'is not true or false' };
  }
  if (f.type === 'int') {
    if (!/^-?\d+$/.test(s)) return { problem: 'is not a whole number' };
    return { value: Number(s), kind: 'number' };
  }
  if (DECIMAL.has(f.type)) {
    const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s.replace(/,/g, ''));
    if (!m) return { problem: 'is not a number' };
    if (f.precision != null && f.scale != null && (m[2].replace(/^0+(?=\d)/, '').length > f.precision - f.scale || (m[3] || '').length > f.scale)) return { problem: `does not fit ${f.precision} digits with ${f.scale} decimals` };
    return { value: Number(s.replace(/,/g, '')), kind: 'number', text: s.replace(/,/g, '') };
  }
  if (f.type === 'date') {
    let iso = s;
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
    if (us) iso = `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!d || Number.isNaN(Date.UTC(+d[1], +d[2] - 1, +d[3])) || new Date(Date.UTC(+d[1], +d[2] - 1, +d[3])).getUTCDate() !== +d[3]) return { problem: 'is not a date (YYYY-MM-DD)' };
    return { value: iso, kind: 'date' };
  }
  if (f.type === 'datetime') {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?Z?$/.test(s)) return { problem: 'is not a date and time (YYYY-MM-DDTHH:MM:SSZ)' };
    return { value: s.endsWith('Z') ? s : `${s}Z`, kind: 'datetime' };
  }
  if (f.type === 'reference') return { problem: 'is a lookup; relationships go in "lookups", never as a record id' };
  return { problem: `has type ${f.type || 'unknown'}, which data setup does not write` };
}

/** Owner decision 40: is this value in what the model was given, or a metadata-derived boundary? */
function traced(f, t, raw, corpus) {
  if (t.picklist) return 'metadata';
  const s = String(raw).trim();
  if (PLACEHOLDER.test(s)) return corpus.text.includes(s.toLowerCase()) ? 'input' : '';
  if (t.kind === 'boolean') return corpus.text.includes(norm(f.label)) || corpus.text.includes(norm(f.name)) ? 'input' : '';
  if (t.kind === 'number') {
    if (corpus.numbers.has(t.value)) return 'input';
    const b = boundaries(f).map((x) => Number(x.split(' ')[0]));
    return b.includes(t.value) ? 'boundary' : '';
  }
  if (t.kind === 'date') return corpus.dates.has(t.value) ? 'input' : '';
  if (t.kind === 'datetime') return corpus.dates.has(t.value.slice(0, 10)) ? 'input' : '';
  if (corpus.text.includes(norm(s))) return 'input';
  // A metadata boundary: one character repeated to the field's length.
  if (f.length && s.length === f.length && /^(.)\1*$/.test(s)) return 'boundary';
  return '';
}

/**
 * TOOL-01 / owner decision 40 Validate the model's records.
 * @param {{records?:any[], todos?:string[], notes?:string[]}} answer Appendix A.4
 * @param {{objects:Record<string, {object:{name:string}, fields:any[]}>, corpus:ReturnType<typeof buildCorpus>,
 *          caseIds?:string[], alias:string}} ctx `objects` by API name (imported metadata)
 * @returns {{records:any[], gaps:string[], todos:string[], notes:string[]}}
 */
export function validateDataSetup(answer, ctx) {
  const gaps = [];
  const caseIds = new Set(ctx.caseIds || []);
  const input = Array.isArray(answer && answer.records) ? answer.records.slice(0, DATA_RECORDS_MAX) : [];
  if (answer && Array.isArray(answer.records) && answer.records.length > DATA_RECORDS_MAX) gaps.push(`Only the first ${DATA_RECORDS_MAX} proposed records were checked.`);
  const counters = {};
  const byRef = new Map();
  const recs = [];
  for (const r of input) {
    const sobject = String((r && r.sobject) || '');
    const entry = ctx.objects[sobject];
    const label = `${sobject || 'A record'} "${(r && r.ref) || '?'}"`;
    if (!entry) { gaps.push(`${label}: no imported metadata for ${sobject || 'this object'}. Import its describe output on the Context tab.`); continue; }
    counters[sobject] = (counters[sobject] || 0) + 1;
    const alias = `${alnum(sobject)}Ref${counters[sobject]}`;
    const fieldsByName = new Map(entry.fields.map((f) => [f.name.toLowerCase(), f]));
    const fields = [];
    let rejected = '';
    for (const fv of Array.isArray(r.fields) ? r.fields : []) {
      const f = fieldsByName.get(String(fv && fv.name).toLowerCase());
      const where = `${sobject}.${fv && fv.name}`;
      if (!f) { gaps.push(`${label}: ${where} is not in the imported metadata; left out.`); continue; }
      if (DISALLOWED_FIELDS.includes(f.name)) { gaps.push(`${label}: ${f.name} is set by the org, never by the setup; left out.`); continue; }
      if (!f.createable || f.calculated) { gaps.push(`${label}: ${f.name} cannot be set on create; left out.`); continue; }
      if (String(fv.value).trim() === '<MASKED>') { gaps.push(`${label}: ${f.name} was masked when recorded, so its value is unknown; left out.`); continue; }
      const t = typed(f, fv.value);
      if (t.problem) { gaps.push(`${label}: ${f.name} ${t.problem}; left out.`); continue; }
      const from = traced(f, t, fv.value, ctx.corpus);
      if (!from) { gaps.push(`${label}: the value for ${f.name} does not come from the recording, the cases, the context or a metadata boundary; left out.`); continue; }
      if (fields.some((x) => x.name === f.name)) continue;
      fields.push({ name: f.name, type: f.type, kind: t.kind, value: t.value, text: t.text, from });
    }
    const lookups = [];
    for (const l of Array.isArray(r.lookups) ? r.lookups : []) {
      const f = fieldsByName.get(String(l && l.field).toLowerCase());
      if (!f || f.type !== 'reference' || !f.createable) { gaps.push(`${label}: ${sobject}.${l && l.field} is not a lookup field that can be set; left out.`); continue; }
      lookups.push({ field: f.name, ref: String(l.ref || ''), referenceTo: f.referenceTo, cascadeDelete: !!f.cascadeDelete, required: isRequired(f) });
    }
    const cases = (Array.isArray(r.cases) ? r.cases : []).filter((c) => caseIds.has(c));
    const rec = { ref: String(r.ref || alias), alias, sobject, fields, lookups, cases, entry, rejected };
    recs.push(rec);
    if (r.ref && !byRef.has(String(r.ref))) byRef.set(String(r.ref), rec);
  }
  // Lookups to other proposed records, of the right object; then required fields; repeated until nothing changes.
  for (const rec of recs) {
    rec.lookups = rec.lookups.filter((l) => {
      const target = byRef.get(l.ref);
      if (!target || target === rec) { gaps.push(`${rec.sobject} "${rec.ref}": ${l.field} points to "${l.ref}", which is not a proposed record; left out.`); return false; }
      if (l.referenceTo.length && !l.referenceTo.includes(target.sobject)) { gaps.push(`${rec.sobject} "${rec.ref}": ${l.field} cannot point to a ${target.sobject}; left out.`); return false; }
      l.target = target;
      return true;
    });
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const rec of recs) {
      if (rec.rejected) continue;
      for (const l of rec.lookups) {
        if (l.target.rejected && l.required) { rec.rejected = `its required lookup ${l.field} points to a record that was left out`; changed = true; break; }
      }
      if (rec.rejected) continue;
      const set = new Set([...rec.fields.map((x) => x.name), ...rec.lookups.filter((l) => !l.target.rejected).map((l) => l.field)]);
      const missing = rec.entry.fields.filter((f) => isRequired(f) && !DISALLOWED_FIELDS.includes(f.name) && !set.has(f.name) && !(MARKER_FIELDS.includes(f.name) && TEXT.has(f.type)));
      if (missing.length) { rec.rejected = `required field${missing.length > 1 ? 's' : ''} ${missing.map((f) => f.name).join(', ')} ${missing.length > 1 ? 'have' : 'has'} no traceable value`; changed = true; }
    }
  }
  // Record-level cycles cannot be inserted in any order.
  const order = [];
  const state = new Map();
  const visit = (rec, path) => {
    if (rec.rejected || state.get(rec) === 'done') return;
    if (state.get(rec) === 'open') { for (const p of path) p.rejected = p.rejected || 'its lookups form a cycle'; return; }
    state.set(rec, 'open');
    for (const l of rec.lookups) if (!l.target.rejected) visit(l.target, [...path, rec]);
    state.set(rec, 'done');
    if (!rec.rejected) order.push(rec);
  };
  for (const rec of recs) visit(rec, [rec]);
  // Cleanup markers (owner decision 40: stable aliases; cleanup targets only what the setup created).
  for (const rec of order) {
    if (rec.rejected) continue;
    const marker = MARKER_FIELDS.map((n) => rec.entry.fields.find((f) => f.name === n && f.createable && TEXT.has(f.type))).find(Boolean);
    if (marker) {
      const cur = rec.fields.find((x) => x.name === marker.name);
      const tail = ` ${ctx.alias}`;
      if (cur) {
        const room = marker.length ? marker.length - tail.length : Infinity;
        if (String(cur.value).length > room) gaps.push(`${rec.sobject} "${rec.ref}": ${marker.name} was shortened to make room for the run alias.`);
        cur.value = `${String(cur.value).slice(0, room)}${tail}`;
      } else {
        rec.fields.unshift({ name: marker.name, type: marker.type, kind: 'string', value: ctx.alias, from: 'alias' });
      }
      rec.marker = marker.name;
      continue;
    }
    const parent = rec.lookups.find((l) => l.cascadeDelete && !l.target.rejected && l.target.marker);
    if (parent) { rec.cascadeFrom = parent.target.alias; continue; }
    rec.rejected = 'it has no name field for the run alias and is not deleted with a marked parent, so cleanup could not target it safely';
  }
  // Records that lost a required parent or the parent their cleanup depends on go too (repeated until stable).
  let again = true;
  while (again) {
    again = false;
    for (const rec of order) {
      if (rec.rejected) continue;
      const bad = rec.lookups.find((l) => l.target.rejected && l.required);
      const lostParent = rec.cascadeFrom && rec.lookups.some((l) => l.target.alias === rec.cascadeFrom && l.target.rejected);
      if (bad) { rec.rejected = `its required lookup ${bad.field} points to a record that was left out`; again = true; } else if (lostParent) { rec.rejected = 'its parent record was left out, so cleanup could not target it'; again = true; }
    }
  }
  for (const rec of recs) if (rec.rejected) gaps.push(`${rec.sobject} "${rec.ref}" was left out: ${rec.rejected}.`);
  const kept = order.filter((r) => !r.rejected).map((r) => ({
    ref: r.ref, alias: r.alias, sobject: r.sobject, cases: r.cases, marker: r.marker || '', cascadeFrom: r.cascadeFrom || '',
    fields: r.fields,
    lookups: r.lookups.filter((l) => !l.target.rejected).map((l) => ({ field: l.field, alias: l.target.alias })),
  }));
  const todos = (Array.isArray(answer && answer.todos) ? answer.todos : []).map(String).slice(0, 30);
  const notes = (Array.isArray(answer && answer.notes) ? answer.notes : []).map(String).slice(0, 30);
  return { records: kept, gaps, todos, notes };
}

// ---------------------------------------------------------------------------------------------------------------------
// Artifacts (owner decision 40: all from the same validated records)

function apexString(s) {
  return `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, '\\n')}'`;
}

function apexLiteral(f) {
  if (f.kind === 'boolean') return f.value ? 'true' : 'false';
  if (f.kind === 'number') return f.text || String(f.value);
  if (f.kind === 'date') { const [y, m, d] = f.value.split('-').map(Number); return `Date.newInstance(${y}, ${m}, ${d})`; }
  if (f.kind === 'datetime') return `DateTime.valueOfGmt(${apexString(f.value.replace('T', ' ').replace(/(\.\d+)?Z$/, '').padEnd(19, ':00').slice(0, 19))})`;
  return apexString(f.value);
}

function treeValue(f) {
  return f.kind === 'number' ? Number(f.text || f.value) : f.value;
}

/** Group records into tree files: one per object, a new one when a record refers to a record in the same file. */
function chunks(records) {
  const out = [];
  for (const r of records) {
    const last = out[out.length - 1];
    const inLast = last && last.sobject === r.sobject && !r.lookups.some((l) => last.records.some((x) => x.alias === l.alias));
    if (inLast) last.records.push(r);
    else out.push({ sobject: r.sobject, records: [r] });
  }
  const seen = {};
  for (const c of out) {
    seen[c.sobject] = (seen[c.sobject] || 0) + 1;
    c.file = `${c.sobject}${seen[c.sobject] > 1 ? `-${seen[c.sobject]}` : ''}.json`;
  }
  return out;
}

/**
 * Owner decision 45 Whether the data setup for a recording's org may be executed through Tracewright: only when the
 * org is identified as non-Production (`dataSetup.executableOrgTypes` in sf-config). Production is refused even when
 * allowlisted; an org that is not classified is refused until it is. No bypass.
 * @param {{orgType?:string, overridden?:boolean}|null} org the recording's org (SF-01)
 * @param {{executableOrgTypes?:string[]}} [cfg]
 * @returns {{executable:boolean, refusal:string}}
 */
export function dataSetupExecution(org, cfg) {
  const t = (org && org.orgType) || '';
  const allowed = (cfg && cfg.executableOrgTypes) || ['Sandbox', 'Developer', 'Scratch', 'Trailhead'];
  if (t === 'Production') {
    return { executable: false, refusal: `The recording's org is Production${org && org.overridden ? ' (its host is allowlisted for recording)' : ''}. Owner decision 45: data setup is never executed on Production, even when the host is allowlisted.` };
  }
  if (!allowed.includes(t)) {
    return { executable: false, refusal: `The recording's org could not be identified as non-Production (org type: ${t || 'unknown'}). Data setup is not executable until the org is identified as a sandbox, Developer, scratch or Trailhead org.` };
  }
  return { executable: true, refusal: '' };
}

/** Owner decision 45 / A18 The check every generated Apex file runs first: it stops in any org that is not a sandbox,
 * scratch org or an allowed Organization type, so the files refuse Production wherever they are run. */
export function apexOrgGuard(guard) {
  const types = ((guard && guard.allowedOrganizationTypes) || ['Developer Edition']).map(apexString).join(', ');
  return [
    '// Owner decision 45: refuse to run in a production org (checked by the org itself; A18).',
    'Organization twOrg = [SELECT IsSandbox, OrganizationType FROM Organization LIMIT 1];',
    `System.assert(twOrg.IsSandbox || new Set<String>{${types}}.contains(twOrg.OrganizationType), 'Tracewright data setup refused: this org is not a sandbox, scratch or Developer Edition org (owner decision 45).');`,
  ];
}

/**
 * TOOL-01 / EXP-09 Every artifact from the validated records. Owner decision 45: without `executable: true` (set by
 * the worker from the recording's org) the files are labeled "not executable through Tracewright" and carry no run
 * commands; the Apex always checks the org it runs in.
 * @param {any[]} records from validateDataSetup (masked or restored, decision 16)
 * @param {{alias:string, cpq?:boolean, gaps?:string[], todos?:string[], notes?:string[], targetOrg?:string,
 *          executable?:boolean, refusal?:string, apexGuard?:any}} o
 * @returns {{files:{path:string, kind:'plan'|'data'|'apex'|'text', content:string}[], commands:string[]}}
 */
export function buildDataArtifacts(records, o) {
  const alias = o.alias;
  const org = o.targetOrg || '<alias>';
  const executable = o.executable === true;
  const notExec = `// NOT EXECUTABLE THROUGH TRACEWRIGHT: ${o.refusal || 'the org was not identified as non-Production'} For review only (owner decision 45).`;
  const files = [];
  if (!records.length) {
    files.push({ path: 'README.txt', kind: 'text', content: dataSetupText({ ...o, records, commands: [] }) });
    return { files, commands: [] };
  }
  const groups = chunks(records);
  const refsIn = (c) => c.records.some((r) => r.lookups.length);
  const plan = groups.map((c) => ({ sobject: c.sobject, saveRefs: true, resolveRefs: refsIn(c), files: [c.file] }));
  files.push({ path: 'plan.json', kind: 'plan', content: JSON.stringify(plan, null, 2) + '\n' });
  for (const c of groups) {
    const recs = c.records.map((r) => {
      const out = { attributes: { type: r.sobject, referenceId: r.alias } };
      for (const f of r.fields) out[f.name] = treeValue(f);
      for (const l of r.lookups) out[l.field] = `@${l.alias}`;
      return out;
    });
    files.push({ path: c.file, kind: 'data', content: JSON.stringify({ records: recs }, null, 2) + '\n' });
  }
  const vars = new Map(records.map((r, i) => [r.alias, `r${i + 1}`]));
  const setup = [
    ...(executable ? [] : [notExec]),
    `// Tracewright data setup, run alias ${alias}. Generated by code from validated records (owner decision 40).`,
    ...(executable ? [`// Run: sf apex run --file setup.apex --target-org ${org}`, '// Use this or the tree import, not both. Cleanup: cleanup.apex deletes only records marked with the run alias.'] : []),
  ];
  if (o.cpq) setup.push(`// CPQ: ${CPQ_NOTE}`);
  setup.push('', ...apexOrgGuard(o.apexGuard));
  for (const r of records) {
    const v = vars.get(r.alias);
    const assigns = [...r.fields.map((f) => `${f.name} = ${apexLiteral(f)}`), ...r.lookups.map((l) => `${l.field} = ${vars.get(l.alias)}.Id`)];
    setup.push('', `// ${r.alias}${r.cases.length ? ` (supports ${r.cases.join(', ')})` : ''}`, `${r.sobject} ${v} = new ${r.sobject}(${assigns.join(', ')});`, `insert ${v};`);
  }
  setup.push('', `System.debug('Tracewright setup ${alias}: ${records.length} record${records.length === 1 ? '' : 's'} created.');`);
  files.push({ path: 'setup.apex', kind: 'apex', content: setup.join('\n') + '\n' });
  // Cleanup in reverse dependency order, by object, only through the alias marker.
  const cleanup = [
    ...(executable ? [] : [notExec]),
    `// Tracewright data cleanup, run alias ${alias}: deletes only records whose name field ends with the alias.`,
    ...(executable ? [`// Run: sf apex run --file cleanup.apex --target-org ${org}`] : []),
    '',
    ...apexOrgGuard(o.apexGuard),
  ];
  const done = new Set();
  for (const r of [...records].reverse()) {
    if (!r.marker) continue;
    const key = `${r.sobject}.${r.marker}`;
    if (done.has(key)) continue;
    done.add(key);
    cleanup.push(`delete [SELECT Id FROM ${r.sobject} WHERE ${r.marker} LIKE ${apexString(`%${alias}`)}];`);
  }
  const cascaded = records.filter((r) => r.cascadeFrom);
  if (cascaded.length) cleanup.push(`// Deleted with their parent record: ${cascaded.map((r) => r.alias).join(', ')}.`);
  files.push({ path: 'cleanup.apex', kind: 'apex', content: cleanup.join('\n') + '\n' });
  const commands = executable ? [
    `sf data import tree --plan plan.json --target-org ${org}`,
    `sf apex run --file setup.apex --target-org ${org}`,
    `sf apex run --file cleanup.apex --target-org ${org}`,
    `sf data query --query "SELECT IsSandbox, OrganizationType FROM Organization" --target-org ${org}`,
  ] : [];
  files.push({ path: 'README.txt', kind: 'text', content: dataSetupText({ ...o, records, commands }) });
  return { files, commands };
}

/** EXP-09 The text file: run commands, records, TODOs, gaps, notes, the CPQ note. */
export function dataSetupText(o) {
  const lines = [`TRACEWRIGHT DATA SETUP (run alias ${o.alias})`, ''];
  if (o.records && o.records.length && o.executable !== true) {
    // Owner decision 45: labeled, no run commands.
    lines.push('NOT EXECUTABLE THROUGH TRACEWRIGHT', `- ${o.refusal || 'The org was not identified as non-Production.'}`, '- These files are for review only. Tracewright gives no run commands for them, and the Apex files stop in any org that is not a sandbox, scratch or Developer Edition org.', '');
  } else if (o.commands && o.commands.length) {
    lines.push('RUN COMMANDS (save every file in one folder, then run one of the first two):',
      `- Check the org first: ${o.commands[3]} (IsSandbox must be true, or OrganizationType Developer Edition). Mandatory before a tree import (owner decision 47): the tree file cannot check the org itself and is not Production-safe on its own; the Apex files check it themselves.`,
      `- Tree import: ${o.commands[0]}`, `- Or Apex: ${o.commands[1]}`, `- Cleanup afterwards: ${o.commands[2]}`, '');
  } else {
    lines.push('No record passed the checks, so no setup or cleanup was generated. See the gaps below.', '');
  }
  // Owner decision 45: the audit line (where the setup was generated for, and whether it may be executed).
  if (o.generatedFor) lines.push(`GENERATED FOR: ${o.generatedFor.host || 'unknown host'} (${o.generatedFor.orgType || 'unknown org type'}), ${o.generatedFor.at}. Executable through Tracewright: ${o.executable === true ? 'yes' : `no (${o.refusal})`}`, '');
  if (o.records && o.records.length) {
    lines.push('RECORDS');
    for (const r of o.records) lines.push(`- ${r.alias} (${r.sobject})${r.cases && r.cases.length ? `: supports ${r.cases.join(', ')}` : ''}${r.cascadeFrom ? `; deleted with ${r.cascadeFrom}` : ''}`);
    lines.push('');
  }
  const section = (title, list) => { if (list && list.length) lines.push(title, ...list.map((x) => `- ${x}`), ''); };
  section('TODO', o.todos);
  section('GAPS (left out by the checks)', o.gaps);
  section('NOTES', o.notes);
  if (o.cpq) lines.push('CPQ', `- ${CPQ_NOTE}`, '');
  return lines.join('\n');
}
