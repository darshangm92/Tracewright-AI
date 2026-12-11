// REC-10 Page-world script (MAIN world): reports console.error, window errors and unhandled rejections to the
// isolated content script with window.postMessage and a nonce. Registered only while a recording with "Capture
// errors" runs (background/net-errors.js), so normal browsing is never wrapped. It keeps the page's behavior: the
// original console.error still runs, and nothing is thrown or swallowed.
(function () {
  'use strict';
  const FLAG = Symbol.for('tracewright.errors');
  if (window[FLAG]) return;
  Object.defineProperty(window, FLAG, { value: true });
  const MAX = 300;
  const QUEUE_MAX = 20;
  let nonce = '';
  const queue = [];

  function text(v) {
    try {
      if (v instanceof Error) return `${v.name}: ${v.message}`;
      if (typeof v === 'string') return v;
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  }

  function post(m) {
    try { window.postMessage({ __tracewright: 'page-error', nonce, kind: m.kind, message: m.message }, '*'); } catch { /* ignore */ }
  }

  function report(kind, message) {
    const m = { kind, message: String(message || '').slice(0, MAX) };
    if (nonce) post(m);
    else if (queue.length < QUEUE_MAX) queue.push(m);
  }

  window.addEventListener('tracewright-errors-nonce', (e) => {
    if (nonce || !e || typeof e.detail !== 'string') return;
    nonce = e.detail;
    for (const m of queue.splice(0)) post(m);
  });

  const original = console.error;
  console.error = function (...args) {
    try { report('console', args.map(text).join(' ')); } catch { /* ignore */ }
    return original.apply(this, args);
  };
  window.addEventListener('error', (e) => {
    if (e && e.message) report('error', `${e.message}${e.filename ? ` (${String(e.filename).split('?')[0]}:${e.lineno || 0})` : ''}`);
  });
  window.addEventListener('unhandledrejection', (e) => report('rejection', text(e && e.reason)));
  window.dispatchEvent(new CustomEvent('tracewright-errors-ready'));
})();
