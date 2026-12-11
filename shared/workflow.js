// Release 7.1 workflow clarity (SPEC section 18): UX-03 tab indicators and Next step (owner decision 61), UX-04 key
// pill (owner decision 62), UX-05 recording option chips. Pure module: the panel renders it.

import { CLOUD_PROVIDERS, PROVIDERS, providerShort } from './providers.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * UX-03 / owner decision 61 The small count or state on each flow tab, with its accessible name. Generate, Tools and
 * Settings show nothing. `text` is what the tab shows ('' shows nothing), `label` the tab's full accessible name.
 * - Record: the number of recorded steps ("Steps (n)").
 * - Context: ✓ when a user story or user-entered (imported) field metadata exists, otherwise a dot. The default
 *   Core Lightning pack alone never marks it complete.
 * - Results: the number of test cases.
 * - Automation: the number of files in the latest completed run, otherwise a dot.
 * @param {{recording:any, results:any, automation:any, metadataCount:number}} s
 * @returns {Record<string, {text:string, label:string}>}
 */
export function tabIndicators(s) {
  const steps = s.recording && Array.isArray(s.recording.events) ? s.recording.events.length : 0;
  const story = !!(s.recording && s.recording.story && String(s.recording.story.text || '').trim());
  const context = story || s.metadataCount > 0;
  const cases = s.results && Array.isArray(s.results.testCases) ? s.results.testCases.length : 0;
  const files = s.automation && Array.isArray(s.automation.files) ? s.automation.files.length : 0;
  return {
    record: steps ? { text: String(steps), label: `Record, ${plural(steps, 'step', 'steps')}` } : { text: '', label: 'Record, no steps yet' },
    context: context
      ? { text: '✓', label: `Context, ${[story ? 'user story' : '', s.metadataCount > 0 ? 'field metadata' : ''].filter(Boolean).join(' and ')} added` }
      : { text: '•', label: 'Context, no user story or field metadata yet' },
    generate: { text: '', label: 'Generate' },
    results: cases ? { text: String(cases), label: `Results, ${plural(cases, 'case', 'cases')}` } : { text: '', label: 'Results, no cases yet' },
    automation: files ? { text: String(files), label: `Automation, ${plural(files, 'script file', 'script files')}` } : { text: '•', label: 'Automation, no scripts yet' },
    tools: { text: '', label: 'Tools' },
    settings: { text: '', label: 'Settings' },
  };
}

/**
 * UX-03 The Next step buttons at the end of a flow tab, or [] when there is none yet. The first is the primary one.
 * - Record, after a recording is stopped: "Check context" and "Generate now".
 * - Context: "Go to Generate".
 * - Results, with cases: "Generate scripts".
 * @param {string} tab
 * @param {{recording:any, results:any}} s
 * @returns {{label:string, target:string, primary:boolean}[]}
 */
export function nextSteps(tab, s) {
  const r = s.recording;
  if (tab === 'record') {
    if (!r || r.active || !r.events || !r.events.length) return [];
    return [{ label: 'Check context', target: 'context', primary: true }, { label: 'Generate now', target: 'generate', primary: false }];
  }
  if (tab === 'context') return [{ label: 'Go to Generate', target: 'generate', primary: true }];
  if (tab === 'results') {
    return s.results && s.results.testCases && s.results.testCases.length ? [{ label: 'Generate scripts', target: 'automation', primary: true }] : [];
  }
  return [];
}

/**
 * UX-04 / owner decisions 62 and 65 The header key pill (supersedes SPEC section 5.1). Red only for "Key rejected"
 * and "Locked"; "Add API key" and "Local model" are neutral. `target` is where a click goes: 'settings' or
 * 'settings-local' (Settings > Local model). The top-level flags are Groq's key; `providers` has every provider's
 * (LLM-13). One saved key names its provider ("Groq key: saved"); more read "2 API keys saved".
 * @param {{saved:boolean, locked?:boolean, rejected?:boolean, local:boolean,
 *          providers?:Record<string,{saved?:boolean, locked?:boolean, rejected?:boolean}>}} k
 * @returns {{text:string, tone:'ok'|'neutral'|'error', target:'settings'|'settings-local', label:string}}
 */
export function keyPill(k) {
  const all = CLOUD_PROVIDERS.map((p) => {
    const s = p === 'groq' ? { saved: k.saved, locked: k.locked, rejected: k.rejected, ...((k.providers && k.providers.groq) || {}) } : (k.providers && k.providers[p]) || {};
    return { p, label: PROVIDERS[p].label, short: providerShort(p), ...s };
  }).filter((x) => x.saved);
  const locked = all.find((x) => x.locked);
  if (locked) return { text: `${locked.short} key: locked`, tone: 'error', target: 'settings', label: `${locked.label} key locked. Open Settings to unlock it.` };
  const rejected = all.find((x) => x.rejected);
  if (rejected) return { text: 'Key rejected', tone: 'error', target: 'settings', label: `${rejected.label} rejected the saved key. Open Settings to check it.` };
  const local = k.local ? ' · Local model' : '';
  if (all.length === 1) {
    const one = all[0];
    return { text: `${one.short} key: saved${local}`, tone: 'ok', target: 'settings', label: `${one.label} key saved${k.local ? ' and a local model is ready' : ''}. Open Settings.` };
  }
  if (all.length > 1) {
    return { text: `${all.length} API keys saved${local}`, tone: 'ok', target: 'settings', label: `API keys saved: ${all.map((x) => x.label).join(', ')}${k.local ? '; a local model is ready' : ''}. Open Settings.` };
  }
  if (k.local) return { text: 'Local model', tone: 'neutral', target: 'settings-local', label: 'Local model ready, no API key. Open Settings, Local model.' };
  return { text: 'Add API key', tone: 'neutral', target: 'settings', label: 'No API key. Open Settings to add one.' };
}

/**
 * UX-05 The chips in the "Recording options" summary: the current values.
 * @param {{masking:{maskAllTyped:boolean}, capture:{screenshots:boolean, errors:boolean}}} settings
 */
export function optionChips(settings) {
  return [
    settings.masking.maskAllTyped ? 'Mask: all typed' : 'Mask: sensitive fields',
    settings.capture.screenshots ? 'Screenshots on' : 'Screenshots off',
    settings.capture.errors ? 'Errors on' : 'Errors off',
  ];
}

/**
 * UX-05 Is "Recording options" open? The user's last choice wins; until there is one, open only until the first
 * recording is made.
 * @param {boolean|undefined} remembered panel state
 * @param {boolean} recordedBefore a recording was made (milestone, or a current recording with steps)
 */
export function optionsOpen(remembered, recordedBefore) {
  return typeof remembered === 'boolean' ? remembered : !recordedBefore;
}
