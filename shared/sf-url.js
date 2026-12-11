// Org detection (SF-01), production guard decision (SF-02) and URL parsing (SF-03).
// Dual script: no import/export. Pure: no chrome.* and no DOM.
(function (root) {
  'use strict';
  const TW = (root.TW = root.TW || {});

  /** Deep-merge user overrides into the default config. Arrays are replaced, not merged. */
  function mergeConfig(base, overrides) {
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return base;
    const out = Array.isArray(base) ? base.slice() : { ...base };
    for (const [k, v] of Object.entries(overrides)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && !Array.isArray(base[k])) {
        out[k] = mergeConfig(base[k], v);
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  function safeUrl(url) {
    try { return new URL(url); } catch { return null; }
  }

  /**
   * SF-01 Org detection from the TOP frame host only.
   * @param {string} url top frame URL
   * @param {object} [cfg] effective sf-config
   * @returns {{isSalesforce:boolean, orgType:string, host:string}}
   */
  function detectOrg(url, cfg) {
    const c = cfg || TW.sfConfig;
    const u = safeUrl(url);
    if (!u || !/^https?:$/.test(u.protocol)) return { isSalesforce: false, orgType: 'Not Salesforce', host: '' };
    const host = u.hostname.toLowerCase();
    const isSalesforce = c.hostSuffixes.some((s) => host.endsWith(s.toLowerCase()));
    if (!isSalesforce) return { isSalesforce: false, orgType: 'Not Salesforce', host };
    for (const m of c.orgTypeMarkers) {
      if (new RegExp(m.pattern, 'i').test(host)) return { isSalesforce: true, orgType: m.type, host };
    }
    return { isSalesforce: true, orgType: 'Production', host };
  }

  /**
   * SF-02 Production guard: is recording (and data setup) blocked for this org?
   * @param {{orgType:string, host:string}} org
   * @param {string[]} allowlist exact hosts the user confirmed
   */
  function guardFor(org, allowlist) {
    if (org.orgType !== 'Production') return { blocked: false, overridden: false };
    const allowed = (allowlist || []).some((h) => h.trim().toLowerCase() === org.host);
    return { blocked: !allowed, overridden: allowed };
  }

  /** Badge text for SF-01. */
  function badgeLabel(org, guard) {
    if (org.orgType === 'Production') return guard && guard.overridden ? 'Production (allowed)' : 'Production (blocked)';
    return org.orgType;
  }

  /** 15 or 18 character Salesforce id. */
  function isRecordId(s) {
    return typeof s === 'string' && /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/.test(s);
  }

  /**
   * SF-03 URL parsing into page context.
   * @param {string} url
   * @param {object} [cfg]
   */
  function parseSfUrl(url, cfg) {
    const c = cfg || TW.sfConfig;
    const u = safeUrl(url);
    const ctx = {
      pageType: 'other', objectApiName: '', recordId: '', keyPrefix: '', relatedList: '',
      listFilter: '', tab: '', setupNode: '', vfPage: '', isCpqLineEditor: false,
    };
    if (!u) return ctx;
    const path = decodeURIComponent(u.pathname);
    for (const p of c.urlPatterns) {
      const m = new RegExp(p.pattern, 'i').exec(path);
      if (!m) continue;
      ctx.pageType = p.pageType;
      switch (p.pageType) {
        case 'record-view':
        case 'record-edit':
          ctx.objectApiName = m[1]; ctx.recordId = m[2]; break;
        case 'related-list':
          ctx.objectApiName = m[1]; ctx.recordId = m[2]; ctx.relatedList = m[3]; break;
        case 'list-view':
          ctx.objectApiName = m[1]; ctx.listFilter = u.searchParams.get('filterName') || ''; break;
        case 'new-record':
        case 'object-home':
          ctx.objectApiName = m[1]; break;
        case 'custom-tab':
          ctx.tab = m[1]; break;
        case 'setup':
          ctx.setupNode = m[1]; break;
        case 'visualforce':
          ctx.vfPage = m[1]; break;
        default:
          break;
      }
      break;
    }
    if (ctx.recordId && !isRecordId(ctx.recordId)) ctx.recordId = '';
    if (ctx.recordId) ctx.keyPrefix = ctx.recordId.slice(0, 3);
    const vf = ctx.vfPage.toLowerCase();
    const host = u.hostname.toLowerCase();
    if ((vf && c.cpqLineEditorPages.some((p) => p.toLowerCase() === vf)) || host.includes(c.cpqHostMarker)) {
      ctx.isCpqLineEditor = true;
      ctx.pageType = 'cpq-line-editor';
    }
    return ctx;
  }

  TW.sfUrl = { mergeConfig, detectOrg, guardFor, badgeLabel, isRecordId, parseSfUrl };
})(globalThis);
