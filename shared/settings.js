// Settings defaults and merge. Pure module (storage access lives in the callers).
import {
  DEFAULT_MODEL, DEFAULT_OUTPUT_CAPS, DEFAULT_PRICING, DEFAULT_COVERAGE, PRIORITIES, MAX_CASES_DEFAULT, TIMEOUT_DEFAULT_S,
  FRAMEWORKS, BATCH_SIZE_DEFAULT,
} from './constants.js';
import { sfConfig, sfUrl, masking } from './dual.js';
import { DEFAULT_LOCAL_URL } from './local-model.js';

/** Defaults for every setting. Section 5.3: every setting is saved automatically. */
export function defaultSettings() {
  return {
    model: DEFAULT_MODEL,
    temperature: 0.2,
    reasoningEffort: 'medium',
    maxTokens: null,
    timeoutSec: TIMEOUT_DEFAULT_S,
    outputCaps: structuredClone(DEFAULT_OUTPUT_CAPS),
    pricing: structuredClone(DEFAULT_PRICING),
    tpmLimits: {},
    // LLM-06 / GEN-12 stream every model job (falls back per model when streaming is refused).
    stream: true,
    // GEN-09 / owner decision 30: 'auto' picks a different model from the generator; or a model id.
    reviewModel: 'auto',
    // GEN-11 / owner decision 34: caps in USD (empty = no cap) and what happens above one.
    budget: { perRunUsd: null, monthlyUsd: null, action: 'confirm' },
    rememberKey: true,
    productionAllowlist: [],
    masking: {
      sensitiveFieldPattern: masking.DEFAULT_SENSITIVE_FIELD_PATTERN,
      detectors: masking.ALL_DETECTORS.slice(),
      maskAllTyped: false,
    },
    unstablePatterns: sfConfig.unstablePatterns.slice(),
    sfConfigOverrides: {},
    generation: {
      language: 'US English',
      maxCases: MAX_CASES_DEFAULT,
      coverage: DEFAULT_COVERAGE.slice(),
      priorities: PRIORITIES.slice(),
      detail: 'standard',
      promptMode: 'default',
      customPrompt: '',
      systemPromptOverride: '',
      // GEN-06 batch size; GEN-03 preview section toggles and whether the preview was shown once.
      batchSize: BATCH_SIZE_DEFAULT,
      sections: { snapshot: true, metadata: true, packs: true, errors: true },
      previewSeen: false,
    },
    // Owner decision 11: masked values are restored locally; exports stay masked unless the user turns that off.
    results: { showOriginal: true, keepMaskedInExports: true },
    // SF-09 / TOOL-04: edited built-in bodies by id, and custom packs ({id, name, body}).
    packs: { selected: ['core-lightning'], overrides: {}, custom: [] },
    // AUTO-01, AUTO-02, AUTO-05, owner decision 16. `references` is keyed "<framework>:<language>".
    automation: {
      framework: 'playwright',
      language: FRAMEWORKS.playwright.languages[0],
      loginStrategy: 'frontdoor',
      valueMode: 'masked',
      references: {},
      // AUTO-03 'single' file or 'pom' (page objects + one spec); AUTO-04 data-driven (owner decision 32).
      structure: 'single',
      dataDriven: false,
    },
    // REC-09 / REC-10 / owner decision 38: both off by default. `grantedForScreenshots` remembers that the optional
    // <all_urls> permission was granted for screenshots, so turning them off removes it again.
    capture: { screenshots: false, errors: false, screenshotMaxMb: 200, screenshotMaxDays: 30, grantedForScreenshots: false },
    // TOOL-01 values in data setup files (owner decision 16 applied to data setup); TOOL-03 comparison judge.
    tools: { dataValues: 'masked', compareJudge: 'auto' },
    // EXP-02 the user's own test management CSV profiles (the presets live in shared/exporters/tm-profiles.js).
    exportProfiles: [],
    // EXP-02 the profile chosen on the Results tab.
    exportProfileId: 'xray-cloud',
    allUrlsGranted: false,
    dev: { enabled: false, baseUrl: '' },
    // LLM-10 / owner decisions 2, 49, 50: the optional local model (Ollama on this computer), off by default.
    local: { enabled: false, url: DEFAULT_LOCAL_URL },
    // UX-02 / owner decision 60: the getting-started card was dismissed, or shown again from Settings > Help.
    onboarding: { dismissed: false, reopened: false },
  };
}

/**
 * Owner decision 66 rule 5: which editable tables differ from the starting values, so Reset can say what it would
 * replace. Row order counts (the first matching output cap wins).
 * @param {any} settings
 * @returns {string[]} table names, in the order Settings shows them
 */
export function editedLimitTables(settings) {
  const d = defaultSettings();
  const s = settings || {};
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const out = [];
  if (!same(s.outputCaps, d.outputCaps)) out.push('Output caps');
  if (Object.keys(s.tpmLimits || {}).length) out.push('Tokens-per-minute limits');
  if (!same(s.pricing, d.pricing)) out.push('Pricing');
  return out;
}

/** Merge stored settings over defaults (one level deep for nested groups). */
export function mergeSettings(stored) {
  const d = defaultSettings();
  if (!stored || typeof stored !== 'object') return d;
  const out = { ...d, ...stored };
  for (const k of ['masking', 'generation', 'packs', 'dev', 'results', 'automation', 'budget', 'capture', 'tools', 'local', 'onboarding']) {
    out[k] = { ...d[k], ...(stored[k] || {}) };
  }
  return out;
}

/**
 * Effective Salesforce config: defaults, the user's JSON overrides, then the editable unstable list. Pure version of
 * the worker and panel helpers, used where both need the same answer (AUTO-05 / decision 17 login detection).
 */
export function effectiveSfConfig(settings) {
  const merged = sfUrl.mergeConfig(sfConfig, (settings && settings.sfConfigOverrides) || {});
  const unstable = settings && settings.unstablePatterns && settings.unstablePatterns.length ? settings.unstablePatterns : merged.unstablePatterns;
  return { ...merged, unstablePatterns: unstable };
}
