// GEN-07 inline edit of every field, inside the case card. Drafts live in module state, so a panel re-render does not
// wipe what the user typed. Save validates (Appendix A.1), masks the case again (owner decision 11) and keeps one
// undo level (updateResults).
import { COVERAGE_TYPES, PRIORITIES } from '../../../shared/constants.js';
import { caseToForm, formToCase, validateCase, remaskCase } from '../../../shared/case-edit.js';
import { h, setChildren, field, select, checkbox, message, announce, uid } from '../../lib/ui.js';
import { state, updateResults } from '../../lib/store.js';

/** caseId -> form draft */
const drafts = new Map();

export function isEditing(caseId) { return drafts.has(caseId); }
export function startEditing(c) { drafts.set(c.id, caseToForm(c)); }
export function stopEditing(caseId) { drafts.delete(caseId); }
export function clearDrafts() { drafts.clear(); }

/**
 * GEN-07 The edit form for one case (as the card shows it).
 * @param {any} shown the case as displayed (original values when "Show original values locally" is on)
 * @param {{onDone:()=>void, criterionIds:string[]}} opts
 */
export function caseEditor(shown, opts) {
  const f = drafts.get(shown.id) || caseToForm(shown);
  drafts.set(shown.id, f);
  const root = h('div', { class: 'case-editor', role: 'group', 'aria-label': `Edit ${shown.id}` });
  const err = h('div', { 'aria-live': 'assertive' });
  const text = (key, labelText, hint, rows) => {
    const el = rows
      ? h('textarea', { rows: String(rows), value: f[key], on: { input: (e) => { f[key] = e.target.value; } } })
      : h('input', { type: 'text', value: f[key], on: { input: (e) => { f[key] = e.target.value; } } });
    return field(labelText, el, hint);
  };
  const steps = h('div', { class: 'step-rows' });
  const drawSteps = () => {
    setChildren(steps, f.steps.map((s, i) => {
      const n = i + 1;
      const move = (d) => {
        const j = i + d;
        if (j < 0 || j >= f.steps.length) return;
        [f.steps[i], f.steps[j]] = [f.steps[j], f.steps[i]];
        drawSteps();
        const btn = steps.querySelector(`[data-step-move="${j}:${d}"]`) || steps.querySelector(`[data-step-move="${j}:${-d}"]`);
        if (btn) btn.focus();
        announce(`Step ${n} moved to position ${j + 1}.`);
      };
      return h('div', { class: 'step-row', role: 'group', 'aria-label': `Step ${n}` },
        field(`Step ${n} action`, h('textarea', { rows: '2', value: s.action, on: { input: (e) => { s.action = e.target.value; } } })),
        field(`Step ${n} expected result`, h('textarea', { rows: '2', value: s.expected, on: { input: (e) => { s.expected = e.target.value; } } })),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn btn-small', text: 'Move up', 'aria-label': `Move step ${n} up`, 'data-step-move': `${i}:-1`, disabled: i === 0, on: { click: () => move(-1) } }),
          h('button', { type: 'button', class: 'btn btn-small', text: 'Move down', 'aria-label': `Move step ${n} down`, 'data-step-move': `${i}:1`, disabled: i === f.steps.length - 1, on: { click: () => move(1) } }),
          h('button', { type: 'button', class: 'btn btn-small btn-danger', text: 'Delete step', 'aria-label': `Delete step ${n}`, on: { click: () => { f.steps.splice(i, 1); drawSteps(); announce(`Step ${n} deleted.`); } } })));
    }));
  };
  drawSteps();
  const save = async () => {
    const r = state.results;
    const original = r.testCases.find((x) => x.id === shown.id);
    if (!original) { setChildren(err, message('error', `${shown.id} is no longer in the results.`)); return; }
    const edited = formToCase(f, shown);
    const errors = validateCase(edited, opts.criterionIds);
    if (errors.length) { setChildren(err, message('error', 'Fix these before saving:', errors)); return; }
    // Owner decision 11: stored cases stay masked; typed values a detector matches get placeholders.
    const masked = remaskCase(edited, r.maskMap || [], state.settings.masking.detectors);
    await updateResults((cur) => ({
      ...cur,
      testCases: cur.testCases.map((x) => (x.id === shown.id ? { ...masked.testCase, edited: true } : x)),
      maskMap: masked.maskMap,
      updatedAt: Date.now(),
      changeLog: [...(cur.changeLog || []), { at: Date.now(), kind: 'edit', caseId: shown.id, text: `${shown.id} edited.` }],
    }));
    drafts.delete(shown.id);
    announce(`${shown.id} saved.`);
    opts.onDone();
  };
  const cancel = () => { drafts.delete(shown.id); announce('Edit cancelled.'); opts.onDone(); };
  const typeSel = select(COVERAGE_TYPES, f.type, (v) => { f.type = v; });
  const prioSel = select(PRIORITIES, f.priority, (v) => { f.priority = v; });
  const formId = uid('edit');
  setChildren(root,
    h('h4', { id: formId, text: `Edit ${shown.id}` }),
    text('title', 'Title'),
    h('div', { class: 'grid-2' }, field('Type', typeSel), field('Priority', prioSel)),
    h('div', { class: 'grid-2' }, text('module', 'Module'), text('sfObject', 'Salesforce object')),
    text('tags', 'Tags', 'Comma-separated.'),
    text('acceptanceCriteria', 'Acceptance criteria', opts.criterionIds.length ? `Comma-separated: ${opts.criterionIds.join(', ')}.` : 'This run has no acceptance criteria.'),
    text('userContext', 'User context'),
    text('preconditions', 'Preconditions', 'One per line.', 2),
    text('dataSetup', 'Data setup', 'One per line.', 2),
    text('testData', 'Test data', 'One per line, for example: Opportunity Name = Acme', 2),
    h('h4', { text: 'Steps' }),
    steps,
    h('button', { type: 'button', class: 'btn btn-small', text: 'Add step', on: { click: () => { f.steps.push({ action: '', expected: '' }); drawSteps(); const last = steps.querySelector('.step-row:last-child textarea'); if (last) last.focus(); } } }),
    text('expectedResult', 'Expected result', '', 2),
    checkbox('Automation candidate', f.automationCandidate, (v) => { f.automationCandidate = v; }),
    text('automationReason', 'Automation reason'),
    err,
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn btn-primary', text: 'Save', on: { click: save } }),
      h('button', { type: 'button', class: 'btn', text: 'Cancel', on: { click: cancel } })));
  return root;
}
