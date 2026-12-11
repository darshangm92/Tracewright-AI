// REC-07 Step editor operations on a recorded event list. Pure module: the worker applies them, the tests run in Node.
import { masking } from './dual.js';

export const STEP_COMMENT_MAX = 500;
export const NOTE_MAX = 1000;
export const STEP_VALUE_MAX = 500;

/** Event types whose recorded value the editor can change, and the field that holds it. */
const VALUE_FIELD = { change: 'value', select: 'label', pickDate: 'value', gridEdit: 'newValue', note: 'text' };

/** REC-07 Whether the editor may change this step's value (assumption 2: a `<MASKED>` value cannot be edited). */
export function canEditValue(e) {
  if (!e || !(e.type in VALUE_FIELD)) return false;
  return !e.masked && e[VALUE_FIELD[e.type]] !== masking.MASKED;
}

/** REC-07 The value the editor shows for a step, or null when it has none. */
export function stepValue(e) {
  if (!e || !(e.type in VALUE_FIELD)) return null;
  return String(e[VALUE_FIELD[e.type]] ?? '');
}

/**
 * REC-07 Apply one editor operation. Never mutates the input.
 * Operations:
 * - `{kind:'delete', id}`
 * - `{kind:'move', id, to}` (to: the new index, clamped)
 * - `{kind:'value', id, value}`
 * - `{kind:'comment', id, text}` (empty text removes the comment)
 * - `{kind:'ignore', id, ignored}`
 * - `{kind:'note', afterId, text, id}` (afterId null or '' inserts at the top; `id` is the new step's id)
 * @param {object[]} events
 * @param {any} op
 * @returns {{ok:true, events:object[], label:string} | {ok:false, error:string}}
 */
export function applyStepEdit(events, op) {
  const list = Array.isArray(events) ? events : [];
  const index = op && op.id != null ? list.findIndex((e) => e.id === op.id) : -1;
  const need = () => ({ ok: /** @type {false} */ (false), error: 'That step no longer exists. Reload the step list.' });
  switch (op && op.kind) {
    case 'delete': {
      if (index < 0) return need();
      return { ok: true, events: list.filter((_, i) => i !== index), label: `Delete step ${index + 1}` };
    }
    case 'move': {
      if (index < 0) return need();
      const to = Math.max(0, Math.min(list.length - 1, Math.round(Number(op.to))));
      if (!Number.isFinite(to) || to === index) return { ok: false, error: 'The step is already there.' };
      const next = list.slice();
      const [e] = next.splice(index, 1);
      next.splice(to, 0, e);
      return { ok: true, events: next, label: `Move step ${index + 1} to ${to + 1}` };
    }
    case 'value': {
      if (index < 0) return need();
      const e = list[index];
      if (!canEditValue(e)) return { ok: false, error: e && e.masked ? 'This value was masked when it was recorded and cannot be edited. Add a comment instead.' : 'This step has no value to edit.' };
      const v = String(op.value ?? '').slice(0, e.type === 'note' ? NOTE_MAX : STEP_VALUE_MAX);
      if (e.type === 'note' && !v.trim()) return { ok: false, error: 'A note cannot be empty. Delete the step instead.' };
      const field = VALUE_FIELD[e.type];
      const changed = { ...e, [field]: v, edited: true };
      if (e.type === 'select') changed.value = v;
      return { ok: true, events: replaceAt(list, index, changed), label: `Edit value of step ${index + 1}` };
    }
    case 'comment': {
      if (index < 0) return need();
      const text = String(op.text ?? '').trim().slice(0, STEP_COMMENT_MAX);
      const e = { ...list[index] };
      if (text) e.comment = text; else delete e.comment;
      return { ok: true, events: replaceAt(list, index, e), label: `${text ? 'Comment on' : 'Remove comment from'} step ${index + 1}` };
    }
    case 'ignore': {
      if (index < 0) return need();
      const e = { ...list[index] };
      if (op.ignored) e.ignored = true; else delete e.ignored;
      return { ok: true, events: replaceAt(list, index, e), label: `${op.ignored ? 'Ignore' : 'Include'} step ${index + 1}` };
    }
    case 'note': {
      const text = String(op.text ?? '').trim().slice(0, NOTE_MAX);
      if (!text) return { ok: false, error: 'Write the note first.' };
      if (!op.id) return { ok: false, error: 'Missing step id.' };
      const at = op.afterId ? list.findIndex((e) => e.id === op.afterId) : -1;
      if (op.afterId && at < 0) return need();
      const prev = at >= 0 ? list[at] : list[0];
      const note = {
        id: op.id, type: 'note', text, ts: prev ? prev.ts : Date.now(), url: prev ? prev.url : '',
        frame: { isTop: true, frameId: 0 }, framePath: [], target: null, manual: true,
      };
      const next = list.slice();
      next.splice(at + 1, 0, note);
      return { ok: true, events: next, label: `Insert note at step ${at + 2}` };
    }
    default:
      return { ok: false, error: 'Unknown step edit.' };
  }
}

function replaceAt(list, i, e) {
  const next = list.slice();
  next[i] = e;
  return next;
}
