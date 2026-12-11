// GEN-08 side-by-side diff of a regenerated case (stacked below 520 px, CON-07). Changed fields are marked in text as
// well as by the left border (never color alone).
import { diffCases } from '../../../shared/case-edit.js';
import { h, message } from '../../lib/ui.js';

/**
 * @param {any} before the current case (as displayed)
 * @param {any} after the proposal (as displayed)
 * @param {{title:string, note?:string, warnings?:string[], onAccept:()=>void, onReject:()=>void}} o
 */
export function caseDiff(before, after, o) {
  const rows = diffCases(before, after);
  const changed = rows.filter((r) => r.changed);
  const same = rows.filter((r) => !r.changed && (r.before || r.after));
  return h('section', { class: 'section diff-section', 'aria-label': o.title },
    h('h2', { text: o.title }),
    o.note ? h('p', {}, h('strong', { text: 'Change asked: ' }), o.note) : null,
    o.warnings && o.warnings.length ? message('warning', 'Notes', o.warnings) : null,
    h('p', { role: 'status', text: changed.length ? `${changed.length} field${changed.length === 1 ? '' : 's'} changed.` : 'No field changed.' }),
    h('div', { class: 'diff' }, changed.map((r) => h('div', { class: 'diff-row changed' },
      h('div', { class: 'diff-tag', text: `${r.label}: changed` }),
      h('div', { class: 'diff-cols' },
        h('div', {}, h('div', { class: 'hint', text: 'Current' }), h('pre', { text: r.before || '(empty)' })),
        h('div', {}, h('div', { class: 'hint', text: 'Proposed' }), h('pre', { text: r.after || '(empty)' })))))),
    same.length ? h('details', {}, h('summary', { text: `${same.length} unchanged field${same.length === 1 ? '' : 's'}` }),
      h('div', { class: 'diff' }, same.map((r) => h('div', { class: 'diff-row' }, h('div', { class: 'diff-tag', text: `${r.label}: unchanged` }), h('pre', { text: r.before }))))) : null,
    h('div', { class: 'row', style: 'margin-top:8px' },
      h('button', { type: 'button', class: 'btn btn-primary', text: 'Accept', on: { click: o.onAccept } }),
      h('button', { type: 'button', class: 'btn', text: 'Reject', on: { click: o.onReject } })));
}
