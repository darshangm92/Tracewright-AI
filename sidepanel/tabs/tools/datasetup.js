// TOOL-01 data setup generator on the Tools tab, with EXP-09 exports. Owner decision 40: the model proposes logical
// records; code validated them in the worker; this view writes the files from those records (masked, or restored
// locally per decision 16), so the tree files, setup Apex and cleanup Apex always agree. Gaps stay visible.
// Owner decision 45: on Production (even allowlisted) or an unclassified org the files can be generated and
// downloaded, labeled not executable through Tracewright; the worker decides and logs it, this view only shows it.
import { masking } from '../../../shared/dual.js';
import { buildDataArtifacts, dataSetupExecution } from '../../../shared/data-tree.js';
import { buildDataSetupRequest } from '../../../background/datasetup-input.js';
import { estimateCostText } from '../../../background/llm/usage.js';
import { h, setChildren, message, emptyState, announce, downloadText, copyText } from '../../lib/ui.js';
import { state, jobRunning, saveSettings, effectiveSfConfig, keyBlock, keySig } from '../../lib/store.js';
import { startModelJob } from '../../lib/budget.js';

let root = null;
let key = '';
let msg = null;

export function mount(container) {
  root = container;
  render();
}

export function update(changed) {
  if (['recording', 'results', 'dataSetup', 'dataSetupLog', 'job', 'settings', 'metadata', 'keyStatus'].some((k) => changed.has(k))) render();
}

function original() { return state.settings.tools.dataValues === 'original'; }

function render() {
  if (!root) return;
  const r = state.recording;
  const job = state.job;
  const ds = state.dataSetup;
  const k = JSON.stringify([r && r.id, r && r.changedAt, r && r.org, state.results && state.results.id, state.results && state.results.updatedAt, (state.metadata || []).map((m) => m.key), ds && ds.id, job && job.kind === 'dataSetup' && [job.status, job.progress, job.error], jobRunning(), msg, state.settings.tools, state.settings.model, keySig(), (state.dataSetupLog || []).length]);
  if (k === key) return;
  key = k;
  const parts = [h('h2', { text: 'Test data setup' }),
    h('p', { class: 'hint', text: 'Plans the records your cases need, from the recording, the cases and the imported field metadata. The model proposes records; the tool checks every object, field and value against the metadata and what you recorded, then writes an sf data tree plan, setup Apex and cleanup Apex from the same checked records.' })];
  if (!r || !r.events || !r.events.length) {
    parts.push(emptyState('Record a flow first', 'Data setup plans records for a recorded flow and its cases.'));
    setChildren(root, parts);
    return;
  }
  let req = null;
  let why = '';
  try { req = buildDataSetupRequest(state.settings, r, state.results, state.metadata); } catch (e) { why = String(e && e.message); }
  const objs = (state.metadata || []).map((m) => m.object.name);
  parts.push(h('p', { text: objs.length ? `Objects with imported metadata: ${objs.join(', ')}.` : 'No field metadata imported for this org yet.' }));
  if (why) parts.push(message('info', why));
  const exec = dataSetupExecution(r.org, effectiveSfConfig().dataSetup);
  if (!exec.executable) parts.push(message('warning', `Not executable through Tracewright. ${exec.refusal} You can still plan the data and download the files for review.`));
  if (req) parts.push(h('p', { class: 'hint', text: `Model ${req.model}. Estimate: ~${req.estimate.inputTokens.toLocaleString()} in / ~${req.estimate.outputTokens.toLocaleString()} out tokens, cost ${estimateCostText(req.estimate)}.${req.cpq ? ' CPQ: the output carries the Quote Line Editor note.' : ''}` }));
  const block = !req ? 'x' : keyBlock([state.settings.model]) ? keyBlock([state.settings.model]) : jobRunning() ? 'Another job is running.' : '';
  parts.push(h('button', { type: 'button', class: 'btn btn-primary', text: 'Plan test data', disabled: !!block, on: { click: generate } }));
  if (block && block !== 'x') parts.push(h('p', { class: 'hint', text: block }));
  if (job && job.kind === 'dataSetup' && jobRunning()) parts.push(h('p', { class: 'hint', role: 'status', text: job.progress || 'Working...' }));
  if (job && job.kind === 'dataSetup' && job.status === 'failed') parts.push(message('error', job.error || 'Data setup failed.'));
  if (msg) parts.push(message(msg[0], msg[1]));
  if (ds) parts.push(resultView(ds));
  const log = state.dataSetupLog || [];
  if (log.length) {
    parts.push(h('details', {}, h('summary', { text: `Data setup log (${log.length})` }),
      h('ul', {}, log.slice().reverse().map((x) => h('li', { text: `${new Date(x.at).toLocaleString()}: ${x.host || 'unknown host'} (${x.orgType || 'unknown'}${x.overridden ? ', allowlisted' : ''}), ${x.records} record${x.records === 1 ? '' : 's'}, alias ${x.alias}. ${x.executable ? 'Executable.' : `Refused: ${x.refusal}`}` })))));
  }
  setChildren(root, parts);
}

async function generate() {
  let req;
  try { req = buildDataSetupRequest(state.settings, state.recording, state.results, state.metadata); } catch (e) { msg = ['error', String(e && e.message)]; key = ''; render(); return; }
  const res = await startModelJob('dataSetup', {}, req.estimate, `Plan test data with ${req.model}`);
  msg = res.ok ? null : ['error', res.error || 'Data setup could not start.'];
  if (res.ok) announce('Planning test data.');
  key = '';
  render();
}

function resultView(ds) {
  const restore = original();
  const records = restore ? masking.unmaskDeep(ds.records, ds.maskMap || []) : ds.records;
  const show = (x) => (restore ? masking.unmaskDeep(x, ds.maskMap || []) : x);
  const { files } = buildDataArtifacts(records, {
    alias: ds.alias, cpq: ds.cpq, gaps: show(ds.gaps), todos: show(ds.todos), notes: show(ds.notes),
    executable: ds.executable === true, refusal: ds.refusal, apexGuard: ds.apexGuard,
    generatedFor: { host: ds.host, orgType: ds.orgType, at: new Date(ds.createdAt).toISOString() },
  });
  const placeholders = !restore && JSON.stringify(ds.records).match(/<[A-Z]+_\d+>/);
  const radio = (value, labelText) => h('label', { class: 'check' },
    h('input', { type: 'radio', name: 'data-values', value, checked: state.settings.tools.dataValues === value, on: { change: () => saveSettings({ tools: { dataValues: value } }) } }), labelText);
  return h('section', { class: 'data-setup', 'aria-label': 'Data setup result' },
    h('h3', { text: `Run alias ${ds.alias}` }),
    ds.executable === true ? null : message('warning', `Not executable through Tracewright: ${ds.refusal} The files are for review only; they carry no run commands, and the Apex stops in any production org.`),
    h('p', { class: 'hint', text: `${ds.records.length} of ${ds.proposed} proposed record${ds.proposed === 1 ? '' : 's'} passed the checks. Drafted by ${ds.model}; files written by code. Cost ${ds.costUsd == null ? 'unknown' : `$${ds.costUsd.toFixed(4)}`}.` }),
    ds.records.length ? h('ul', {}, ds.records.map((x) => h('li', { text: `${x.alias} (${x.sobject})${x.cases.length ? `: supports ${x.cases.join(', ')}` : ''}${x.cascadeFrom ? `; deleted with ${x.cascadeFrom}` : ''}` }))) : null,
    ds.gaps.length ? message('warning', `Left out by the checks (${ds.gaps.length})`, show(ds.gaps)) : null,
    ds.todos.length ? message('info', 'To do by hand', show(ds.todos)) : null,
    h('fieldset', {}, h('legend', { text: 'Values in the files' }),
      h('div', { class: 'radio-col' }, radio('masked', 'Masked values (default)'), radio('original', 'Original values (local only)'))),
    placeholders ? message('warning', 'The files hold placeholders such as <EMAIL_1>. Salesforce rejects them as data: choose "Original values" before importing.') : null,
    ds.executable === true ? h('p', { class: 'hint', text: 'Save every file in one folder. Use the tree import or the setup Apex, not both; cleanup.apex deletes only records marked with the run alias. The Apex files stop in a production org on their own. The tree import file cannot check which org it goes into: it is not Production-safe by itself, so verify the target org first with the command in README.txt (owner decision 47).' }) : null,
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-small', text: 'Download all files', on: { click: () => { for (const f of files) downloadText(f.path, f.content, f.kind === 'plan' || f.kind === 'data' ? 'application/json' : 'text/plain'); } } })),
    files.map((f) => h('section', { class: 'file', 'aria-label': f.path },
      h('div', { class: 'file-head' },
        h('span', {}, h('span', { class: 'file-name', text: f.path }), h('span', { class: 'tag', text: f.kind }), ds.executable === true ? null : h('span', { class: 'tag tag-warn', text: 'review only' })),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn btn-small', text: 'Download', 'aria-label': `Download ${f.path}`, on: { click: () => downloadText(f.path, f.content, f.kind === 'plan' || f.kind === 'data' ? 'application/json' : 'text/plain') } }),
          h('button', { type: 'button', class: 'btn btn-small', text: 'Copy', 'aria-label': `Copy ${f.path}`, on: { click: () => copyText(f.content, f.path) } }))),
      h('pre', { class: 'code', tabindex: '0', 'aria-label': `Contents of ${f.path}` }, h('code', { text: f.content })))));
}
