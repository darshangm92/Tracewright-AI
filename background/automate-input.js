// AUTO-01, AUTO-02, AUTO-05, AUTO-09, owner decision 16: assemble the automation input from settings, the recording
// and the selected cases. Pure: shared by the automate job and the Automation tab estimate.
import { FRAMEWORKS, AUTOMATION_TOKENS_BASE, AUTOMATION_TOKENS_PER_CASE } from '../shared/constants.js';
import { masking } from '../shared/dual.js';
import { effectiveSfConfig } from '../shared/settings.js';
import { splitLoginSteps } from '../shared/automation.js';
import { buildAutomationPrompt, formatCases } from './prompts/automation.js';
import { generationContext } from './generate-input.js';
import { estimateRun } from './llm/usage.js';

/** Effective Salesforce config (shared with test case generation, owner decision 17). */
export const effectiveConfig = effectiveSfConfig;

/** AUTO-01 The framework and language to generate, falling back to the defaults when the stored pair is invalid. */
export function automationTarget(settings) {
  const a = settings.automation || {};
  const framework = FRAMEWORKS[a.framework] ? a.framework : 'playwright';
  const langs = FRAMEWORKS[framework].languages;
  const language = langs.includes(a.language) ? a.language : langs[0];
  return { framework, language };
}

/** AUTO-02 The saved reference script for a framework and language. */
export function referenceKey(framework, language) {
  return `${framework}:${language}`;
}

/** AUTO-09 Expected output tokens: a base for imports and helpers plus a share per case. */
export function expectedAutomationTokens(caseCount) {
  return AUTOMATION_TOKENS_BASE + AUTOMATION_TOKENS_PER_CASE * caseCount;
}

/**
 * AUTO-01..07 / SEC-02 / decision 16 / LLM-08 Build the masked automation messages and the pre-flight estimate.
 * The masker continues the generation run's mapping, so a value keeps its placeholder from the test cases.
 * @param {any} settings merged settings
 * @param {any} recording current recording
 * @param {any} results current test case results
 * @param {string[]} caseIds selected case ids
 * @param {{dataDriven?:boolean}} [over] AUTO-04 / decision 32 fallback: generate again without data-driven
 */
export function buildAutomationRequest(settings, recording, results, caseIds, over = {}) {
  const { framework, language } = automationTarget(settings);
  const cfg = effectiveConfig(settings);
  const wanted = new Set(caseIds || []);
  const cases = ((results && results.testCases) || []).filter((c) => wanted.has(c.id));
  const reference = String(((settings.automation || {}).references || {})[referenceKey(framework, language)] || '');
  const split = splitLoginSteps((recording && recording.events) || [], cfg.login);
  const snaps = (recording && recording.snapshots) || [];
  const context = generationContext(recording) || (results && results.context) || null;
  const prompt = buildAutomationPrompt({
    framework,
    language,
    cases,
    events: split.kept,
    loginStepsRemoved: split.removed.length,
    context,
    snapshot: snaps[snaps.length - 1] || null,
    reference,
    loginStrategy: (settings.automation || {}).loginStrategy || 'frontdoor',
    sfConfig: cfg,
    // AUTO-03 / AUTO-04 options.
    structure: (settings.automation || {}).structure === 'pom' ? 'pom' : 'single',
    dataDriven: over.dataDriven != null ? over.dataDriven : !!(settings.automation || {}).dataDriven,
    recordedOn: recording && recording.startedAt ? new Date(recording.startedAt).toISOString().slice(0, 10) : '',
  });
  const masker = masking.createMasker({ detectors: settings.masking.detectors, seed: (results && results.maskMap) || [] });
  const user = masker.maskText(prompt.user);
  const estimate = estimateRun({
    system: prompt.system,
    user,
    expectedOutput: expectedAutomationTokens(cases.length),
    model: settings.model,
    pricing: settings.pricing,
    tpmLimits: settings.tpmLimits,
  });
  return {
    framework,
    language,
    system: prompt.system,
    user,
    cases,
    caseIds: prompt.caseIds,
    hasReference: prompt.hasReference,
    loginStepsRemoved: split.removed.length,
    loginValues: split.typedValues,
    stepGaps: prompt.stepGaps,
    excludedEvents: prompt.excludedEvents,
    context,
    unstablePatterns: cfg.unstablePatterns,
    estimate,
    // Owner decision 16: kept locally with the scripts to restore values in "Original values" mode; never sent.
    maskMap: masker.mapping(),
    maskedValues: masker.mapping().length - ((results && results.maskMap) || []).length,
    recordingMismatch: !!(results && recording && results.recordingId && recording.id && results.recordingId !== recording.id),
    // AUTO-03 / AUTO-04 (owner decision 32): what code decided, for the run and the checks.
    structure: prompt.structure,
    pages: prompt.pages,
    dataDriven: prompt.dataDriven,
    groups: prompt.groups,
    // Owner decision 32: one case's own text (masked like the prompt), for expected-result columns.
    caseText: (id) => masker.maskText(formatCases(cases.filter((c) => c.id === id))),
  };
}
