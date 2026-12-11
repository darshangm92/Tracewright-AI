// REC-06 auto observations: pure helpers that classify page nodes against `sfConfig.observe` and read toast text and
// variant, dialog titles, page error summaries and field error text. The DOM wiring is in content.js.
//
// Dual script: no import/export. Runs as a classic content script and as an ES module (shared/dual.js).
(function (root) {
  'use strict';
  const TW = (root.TW = root.TW || {});

  /** REC-06 observation kinds, in the order nodes are checked. */
  const OBS_KINDS = ['toast', 'spinner', 'modal', 'errorSummary', 'fieldError'];
  const OBS_TEXT_MAX = 300;
  const TOAST_VARIANTS = ['success', 'error', 'warning', 'info'];

  function clean(s, max) {
    const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    const m = max || OBS_TEXT_MAX;
    return t.length > m ? t.slice(0, m) : t;
  }

  function textOf(el) {
    if (!el) return '';
    return clean(el.innerText != null ? el.innerText : el.textContent);
  }

  /** REC-06 The selectors configured for each kind (`observe.errorSummarySelectors` for page errors, decision 15). */
  function selectorsFor(cfg, kind) {
    const o = (cfg && cfg.observe) || {};
    if (kind === 'errorSummary') return o.errorSummarySelectors || [];
    return o[kind] || [];
  }

  function safeMatches(el, sel) {
    try { return !!(el.matches && el.matches(sel)); } catch { return false; }
  }

  function safeAll(node, sel) {
    try { return node.querySelectorAll ? Array.from(node.querySelectorAll(sel)) : []; } catch { return []; }
  }

  function contains(a, b) {
    return a !== b && !!(a.contains && a.contains(b));
  }

  /**
   * REC-06 Elements matching any selector, in or under an added node. Nested matches are collapsed to the outermost
   * one, so a `.forceToastMessage` that wraps a `.slds-notify_toast` is one toast.
   */
  function findMatches(node, selectors) {
    const found = [];
    for (const sel of selectors || []) {
      if (safeMatches(node, sel) && !found.includes(node)) found.push(node);
      for (const el of safeAll(node, sel)) if (!found.includes(el)) found.push(el);
    }
    return found.filter((el) => !found.some((other) => contains(other, el)));
  }

  /**
   * REC-06 Observations an added node starts: [{kind, el, selector}]. A node can hold several kinds (a dialog that
   * already shows a field error). Every selector comes from config.
   */
  function classify(node, cfg) {
    const out = [];
    for (const kind of OBS_KINDS) {
      const sels = selectorsFor(cfg, kind);
      for (const el of findMatches(node, sels)) {
        out.push({ kind, el, selector: sels.find((s) => safeMatches(el, s)) || sels[0] });
      }
    }
    return out;
  }

  /** REC-06 / decision 15 Toast variant from `observe.toastSelectors`, on the toast element or inside it; '' if none. */
  function toastVariant(el, cfg) {
    const map = (cfg && cfg.observe && cfg.observe.toastSelectors) || {};
    for (const variant of TOAST_VARIANTS) {
      for (const sel of map[variant] || []) {
        if (safeMatches(el, sel) || safeAll(el, sel).length) return variant;
      }
    }
    return '';
  }

  /**
   * REC-06 Toast message: the first `observe.toastText` element inside the toast, else the toast's own text. A message
   * element that is still empty means "not rendered yet" (''), never the close button's text.
   */
  function toastText(el, cfg) {
    const sels = (cfg && cfg.observe && cfg.observe.toastText) || [];
    let holder = false;
    for (const sel of sels) {
      const hit = safeAll(el, sel)[0];
      if (!hit) continue;
      holder = true;
      const t = textOf(hit);
      if (t) return t;
    }
    return holder ? '' : textOf(el);
  }

  /** REC-06 Dialog title: aria-labelledby, then aria-label, then the first heading inside it (ARIA, not Salesforce). */
  function modalTitle(el) {
    const ids = String((el.getAttribute && el.getAttribute('aria-labelledby')) || '').trim();
    if (ids) {
      const rootNode = el.getRootNode ? el.getRootNode() : null;
      const parts = ids.split(/\s+/).map((id) => {
        const ref = rootNode && rootNode.getElementById ? rootNode.getElementById(id) : safeAll(rootNode || el, `[id="${id.replace(/"/g, '\\"')}"]`)[0];
        return textOf(ref);
      }).filter(Boolean);
      if (parts.length) return clean(parts.join(' '));
    }
    const al = el.getAttribute && el.getAttribute('aria-label');
    if (al && al.trim()) return clean(al);
    const h = safeAll(el, 'h1,h2,h3,[role="heading"]')[0];
    return textOf(h);
  }

  /**
   * REC-06 Label of the field a field-level error belongs to: walk up from the error text to the first ancestor
   * holding a label from `field.label` (the same selectors the record snapshot uses), at most 6 levels.
   */
  function fieldLabelFor(el, cfg) {
    const labels = (cfg && cfg.field && cfg.field.label) || ['label'];
    let node = el.parentElement;
    for (let i = 0; node && i < 6; i++, node = node.parentElement) {
      for (const sel of labels) {
        const l = safeAll(node, sel).find((x) => x !== el && !contains(el, x));
        const t = clean(textOf(l).replace(/^\*\s*/, ''), 80);
        if (t) return t;
      }
    }
    return '';
  }

  /**
   * REC-06 Read an observation from its element. Returns null while the text is not rendered yet (Lightning fills
   * toasts and dialogs after inserting them); the caller retries.
   */
  function readObservation(kind, el, cfg) {
    if (kind === 'toast') {
      const text = toastText(el, cfg);
      return text ? { kind, text, variant: toastVariant(el, cfg) } : null;
    }
    if (kind === 'modal') {
      const title = modalTitle(el);
      return title ? { kind, title } : null;
    }
    if (kind === 'errorSummary') {
      const text = textOf(el);
      return text ? { kind, text } : null;
    }
    if (kind === 'fieldError') {
      const text = textOf(el);
      return text ? { kind, text, field: fieldLabelFor(el, cfg) } : null;
    }
    return null;
  }

  /** REC-06 Validate an `observe` event from a content script before it is stored (worker side). */
  function normalizeObservation(e) {
    if (!e || e.type !== 'observe' || !OBS_KINDS.includes(e.kind)) return null;
    const out = { ...e, auto: true, target: null };
    for (const k of ['text', 'title', 'field', 'selector']) if (k in out) out[k] = clean(out[k]);
    if ('variant' in out && !TOAST_VARIANTS.includes(out.variant)) out.variant = '';
    if (e.kind === 'spinner') out.durationMs = Math.max(0, Math.round(Number(e.durationMs) || 0));
    return out;
  }

  TW.observe = {
    OBS_KINDS, TOAST_VARIANTS, OBS_TEXT_MAX,
    selectorsFor, findMatches, classify, toastVariant, toastText, modalTitle, fieldLabelFor, readObservation,
    normalizeObservation,
  };
})(globalThis);
