// Small DOM helpers for the side panel. No framework (CON-02). Text is always set with textContent.

const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'hidden', 'indeterminate', 'open', 'readOnly', 'multiple']);

/**
 * Create an element. attrs: class, text, on:{event: fn}, props in PROPS, everything else as attributes.
 * @param {string} tag
 * @param {Record<string, any>} [attrs]
 * @param {...(Node|string|null|undefined|false|Array<any>)} children
 * @returns {HTMLElement}
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false && !PROPS.has(k)) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (PROPS.has(k)) /** @type {any} */ (el)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
}

/**
 * Replace all children. A focused control marked `data-keep="<key>"` keeps the focus and caret across the rebuild:
 * the new control with the same key is focused again, so typing goes on where it was (the value itself comes from
 * the caller's draft state). Without this, a rebuild while the user types sends the next keys to the page body.
 */
export function setChildren(el, ...children) {
  const active = /** @type {any} */ (document.activeElement);
  const keep = active && active !== el && el.contains(active) ? active.getAttribute('data-keep') : null;
  let sel = null;
  if (keep) { try { sel = active.selectionStart == null ? null : [active.selectionStart, active.selectionEnd, active.selectionDirection]; } catch { sel = null; } }
  el.textContent = '';
  append(el, children);
  if (!keep) return;
  const next = /** @type {any} */ (el.querySelector(`[data-keep="${CSS.escape(keep)}"]`));
  if (!next) return;
  next.focus({ preventScroll: true });
  if (sel) { try { next.setSelectionRange(Math.min(sel[0], next.value.length), Math.min(sel[1], next.value.length), sel[2]); } catch { /* not a text control */ } }
}

let uidN = 0;
export const uid = (p = 'id') => `${p}-${++uidN}`;

/** Labelled field wrapper: label + control + optional hint, with ids wired for screen readers. */
export function field(labelText, control, hintText) {
  const id = control.id || uid('f');
  control.id = id;
  const children = [h('label', { for: id, text: labelText }), control];
  if (hintText) {
    const hid = uid('hint');
    control.setAttribute('aria-describedby', hid);
    children.push(h('span', { class: 'hint', id: hid, text: hintText }));
  }
  return h('div', { class: 'field' }, children);
}

export function checkbox(labelText, checked, onChange, extra = {}) {
  const input = h('input', { type: 'checkbox', checked: !!checked, on: { change: (e) => onChange(e.target.checked) }, ...extra });
  return h('label', { class: 'check' }, input, labelText);
}

export function select(options, value, onChange, extra = {}) {
  const s = h('select', { on: { change: (e) => onChange(e.target.value) }, ...extra },
    options.map((o) => {
      const opt = typeof o === 'string' ? { value: o, label: o } : o;
      return h('option', { value: opt.value, text: opt.label, selected: opt.value === value });
    }));
  return s;
}

export function message(kind, text, list) {
  return h('div', { class: `msg msg-${kind}`, role: kind === 'error' ? 'alert' : null },
    text, list && list.length ? h('ul', {}, list.map((x) => h('li', { text: x }))) : null);
}

export function emptyState(title, text, action) {
  return h('div', { class: 'empty' }, h('strong', { text: title }), h('span', { text }), action ? h('div', { style: 'margin-top:10px' }, action) : null);
}

/** Polite announcement for screen readers. */
export function announce(text) {
  const el = document.getElementById('announcer');
  if (!el) return;
  el.textContent = '';
  setTimeout(() => { el.textContent = text; }, 30);
}

let toastTimer = null;
export function toast(text) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3000);
}

/** Download text as a file (no downloads permission needed in an extension page). */
export function downloadText(filename, text, mime = 'text/plain') {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast(`Downloaded ${filename}`);
}

/** EXP-08 Download a Blob (screenshots) under a file name. */
export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast(`Downloaded ${filename}`);
}

/** EXP-12 Copy to clipboard. */
export async function copyText(text, what = 'Text') {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} copied to the clipboard.`);
  } catch {
    toast('Copy failed. Click inside the panel and try again.');
  }
}

/** Debounce for autosaving text inputs. */
export function debounce(fn, ms = 300) {
  let t = null;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/** Accessible confirmation dialog. Resolves true when confirmed. */
export function confirmDialog(title, text, confirmLabel = 'Confirm', danger = false) {
  return new Promise((resolve) => {
    const titleId = uid('dlg');
    const dlg = h('dialog', { 'aria-labelledby': titleId },
      h('h2', { id: titleId, text: title }),
      h('p', { text }),
      h('div', { class: 'row', style: 'justify-content:flex-end' },
        h('button', { type: 'button', class: 'btn', text: 'Cancel', on: { click: () => close(false) } }),
        h('button', { type: 'button', class: danger ? 'btn btn-danger' : 'btn btn-primary', text: confirmLabel, on: { click: () => close(true) } })));
    function close(v) { dlg.close(); dlg.remove(); resolve(v); }
    dlg.addEventListener('cancel', () => { dlg.remove(); resolve(false); });
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

export function formatDuration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
