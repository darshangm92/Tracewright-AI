// AUTO-02 / owner decisions 6, 13 and 14: the 9 sample reference scripts in e2e/reference-scripts/ follow the
// AUTO-01 conventions and the locator strategy, and load as references.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FRAMEWORKS, REFERENCE_MAX } from '../shared/constants.js';
import { defaultSettings } from '../shared/settings.js';
import { sfConfig } from '../shared/dual.js';
import { codeIssues } from '../shared/automation.js';
import { nativeFilename } from '../shared/exporters/filenames.js';
import { SELENIUM_HELPERS } from '../background/prompts/automation.js';
import { buildAutomationRequest } from '../background/automate-input.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'e2e', 'reference-scripts');
const FOLDER_LANG = { typescript: 'TypeScript', javascript: 'JavaScript', python: 'Python', java: 'Java', csharp: 'C#' };

/** Every sample: framework, language, file name, content. */
function samples() {
  const out = [];
  for (const folder of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const [framework, langKey] = folder.name.split('-');
    for (const name of readdirSync(path.join(dir, folder.name))) {
      out.push({ framework, language: FOLDER_LANG[langKey], name, content: readFileSync(path.join(dir, folder.name, name), 'utf8') });
    }
  }
  return out;
}

const squash = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean).join('\n');

test('AUTO-02 decision 14 one sample reference script per framework and language, with its AUTO-10 native name', () => {
  const all = samples();
  const pairs = all.map((s) => `${s.framework}:${s.language}`).sort();
  const expected = Object.entries(FRAMEWORKS).flatMap(([fw, f]) => f.languages.map((l) => `${fw}:${l}`)).sort();
  assert.deepEqual(pairs, expected);
  for (const s of all) {
    assert.equal(nativeFilename({ path: s.name, role: 'spec', content: s.content }, s.framework, s.language), s.name, `${s.framework} ${s.language}`);
  }
});

test('AUTO-02 the samples fit the reference limit, use LF line ends and contain no control characters', () => {
  for (const s of samples()) {
    assert.ok(s.content.length < REFERENCE_MAX, s.name);
    assert.doesNotMatch(s.content, /\r/, `${s.name} has CRLF`);
    assert.doesNotMatch(s.content, /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/, `${s.name} has a control character`);
  }
});

test('AUTO-06 decision 7 decision 13 the samples pass the code checks and follow the locator rules', () => {
  for (const s of samples()) {
    const label = `${s.framework} ${s.language}`;
    assert.deepEqual(codeIssues([{ name: s.name, content: s.content }], { unstablePatterns: sfConfig.unstablePatterns }), [], label);
    assert.match(s.content, /TC-001/, `${label}: the case id is in the test name`);
    assert.match(s.content, /NOT YET CONFIRMED on a real org/, `${label}: unconfirmed locators say so`);
    if (s.framework === 'playwright') {
      for (const line of s.content.split('\n').filter((l) => /get_?[bB]y_?[rR]ole\(|GetByRole\(/.test(l))) {
        assert.match(line, /exact: true|exact=True|setExact\(true\)|Exact = true/, `${label}: ${line.trim()}`);
      }
      assert.match(s.content, /visible: true|visible=True|setVisible\(true\)|Visible = true/, `${label}: filters on visibility`);
    } else {
      assert.ok(squash(s.content).includes(squash(SELENIUM_HELPERS[s.language])), `${label}: the two helpers, as the prompt gives them`);
      assert.match(s.content, /normalize-space\(\.\)='Save'/, `${label}: exact text in XPath`);
      assert.doesNotMatch(s.content, /driver_path|executable_path|webdriver\.chrome\.driver|ChromeDriverService/, `${label}: Selenium Manager, no driver path`);
    }
  }
});

test('AUTO-05 the samples log in with SF_FRONTDOOR_URL from the environment; no credentials in code', () => {
  for (const s of samples()) {
    assert.match(s.content, /SF_FRONTDOOR_URL/, s.name);
    assert.match(s.content, /process\.env\.SF_FRONTDOOR_URL|os\.environ\.get\("SF_FRONTDOOR_URL"\)|System\.getenv\("SF_FRONTDOOR_URL"\)|Environment\.GetEnvironmentVariable\("SF_FRONTDOOR_URL"\)/, s.name);
    assert.doesNotMatch(s.content, /SF_PASSWORD|password\s*[:=]\s*["'][^"']+["']/i, s.name);
  }
});

test('AUTO-02 decision 13 each sample loads as a reference: sent verbatim, with the structure-and-style rules', () => {
  for (const s of samples()) {
    const settings = defaultSettings();
    settings.automation = { ...settings.automation, framework: s.framework, language: s.language, loginStrategy: 'reference', references: { [`${s.framework}:${s.language}`]: s.content } };
    const results = { id: 'r', testCases: [{ id: 'TC-001', title: 'Create', type: 'Functional', priority: 'High', steps: [{ step: 1, action: 'a', expected: 'b' }], expectedResult: 'c' }] };
    const req = buildAutomationRequest(settings, { id: 'rec', events: [], snapshots: [] }, results, ['TC-001']);
    assert.equal(req.hasReference, true);
    assert.ok(req.user.includes(`<<<REFERENCE\n${s.content.trim()}\nREFERENCE>>>`), `${s.name} is sent verbatim`);
    assert.match(req.system, /the locator rules below always win/);
    assert.match(req.system, /keep the reference script's existing authentication exactly as it is/);
  }
});
