// AUTO-03 Page Object Model: the page classes a recording needs, one per Salesforce page type and object, with the
// steps each one owns. Computed in code and stated in the prompt, so the model does not choose the split. Pure module.
import { sfUrl } from './dual.js';

/** "SBQQ__Quote__c" -> "SbqqQuote", "Opportunity" -> "Opportunity", "my_tab" -> "MyTab". */
export function pascalName(s) {
  const clean = String(s || '').replace(/__c$/i, '').replace(/__(r|mdt|e)$/i, '');
  const parts = clean.split(/[^A-Za-z0-9]+/).filter(Boolean);
  return parts.map((p) => (p === p.toUpperCase() && p.length > 1 ? p.charAt(0) + p.slice(1).toLowerCase() : p.charAt(0).toUpperCase() + p.slice(1))).join('');
}

const SUFFIX = {
  'record-view': 'RecordPage',
  'record-edit': 'RecordPage',
  'related-list': 'RelatedListPage',
  'list-view': 'ListPage',
  'object-home': 'ListPage',
  'new-record': 'NewPage',
};

/** SF-06 Is this event inside the CPQ Quote Line Editor (its frame, or a CPQ screen tag)? */
function inCpqEditor(e, cfg) {
  if (e.cpqScreen || e.cpqAction) return true;
  const fp = e.framePath || [];
  if (fp.some((f) => /sbqq__sb|sbqq/i.test(`${f.selector || ''} ${f.src || ''}`))) return true;
  return !!sfUrl.parseSfUrl(e.url || '', cfg).isCpqLineEditor;
}

/**
 * AUTO-03 The page class for one event.
 * @returns {{className:string, pageType:string, object:string}}
 */
export function pageFor(e, cfg) {
  if (inCpqEditor(e, cfg)) return { className: 'QuoteLineEditorPage', pageType: 'cpq-line-editor', object: 'SBQQ__Quote__c' };
  const p = sfUrl.parseSfUrl(e.url || '', cfg);
  if (p.objectApiName && SUFFIX[p.pageType]) return { className: `${pascalName(p.objectApiName)}${SUFFIX[p.pageType]}`, pageType: p.pageType, object: p.objectApiName };
  if (p.pageType === 'custom-tab' && p.tab) return { className: `${pascalName(p.tab)}TabPage`, pageType: p.pageType, object: '' };
  if (p.pageType === 'setup' && p.setupNode) return { className: `Setup${pascalName(p.setupNode)}Page`, pageType: p.pageType, object: '' };
  if (p.pageType === 'visualforce' && p.vfPage) return { className: `${pascalName(p.vfPage)}Page`, pageType: p.pageType, object: '' };
  return { className: 'AppPage', pageType: p.pageType || 'other', object: '' };
}

/**
 * AUTO-03 The page classes in order of first use, each with the recorded step numbers it owns. Step numbers are the
 * positions in `events` (1-based), the same numbering the automation prompt uses.
 * @param {any[]} events the events sent (after ignored and login steps are removed, within the step cap)
 * @param {any} cfg effective Salesforce config
 * @returns {{className:string, pageType:string, object:string, steps:number[]}[]}
 */
export function pageClasses(events, cfg) {
  const out = new Map();
  let last = null;
  (events || []).forEach((e, i) => {
    // Notes and observations belong to the page the user was on.
    const p = (e.type === 'note' || e.type === 'observe') && last ? last : pageFor(e, cfg);
    last = p;
    if (!out.has(p.className)) out.set(p.className, { ...p, steps: [] });
    out.get(p.className).steps.push(i + 1);
  });
  return [...out.values()];
}

/** AUTO-03 / AUTO-10 Where a page class goes, per language (the reference's layout wins when there is one). */
export function pageFilePath(className, language) {
  switch (language) {
    case 'TypeScript': return `pages/${className}.ts`;
    case 'JavaScript': return `pages/${className}.js`;
    case 'Python': return `pages/${className.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()}.py`;
    case 'Java': return `src/test/java/pages/${className}.java`;
    default: return `Pages/${className}.cs`;
  }
}
