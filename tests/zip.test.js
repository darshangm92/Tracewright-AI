// Phase 6 zip export (owner decision 48, item 1): the zip writer, safe paths, and the script archive (AUTO-03, AUTO-10,
// EXP-07, decisions 16 and 35).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 as zlibCrc32 } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { crc32, safeZipPath, zipFiles } from '../shared/zip.js';
import { scriptArchive, scriptZipName, filesForMode } from '../shared/automation.js';
import { readZip } from './zip-reader.js';
import { golden } from './helpers.js';

const DATE = new Date(2026, 11, 5, 13, 45, 30);

test('Phase 6 zip export: CRC-32 matches the check value and Node zlib', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
  for (const n of [1, 7, 1000, 70000]) {
    const b = new Uint8Array(randomBytes(n));
    assert.equal(crc32(b), zlibCrc32(b), `length ${n}`);
  }
});

test('Phase 6 zip export: paths cannot leave the archive folder or break on Windows', () => {
  const NUL = String.fromCharCode(0);
  const cases = [
    ['tests/opportunity.spec.ts', 'tests/opportunity.spec.ts'],
    ['../../etc/passwd', 'etc/passwd'],
    ['..\\..\\Windows\\x.ts', 'Windows/x.ts'],
    ['C:\\Users\\me\\x.ts', 'Users/me/x.ts'],
    ['/abs/x.ts', 'abs/x.ts'],
    ['a/./b/../c.ts', 'a/b/c.ts'],
    ['tests/a?b*<c>|d:"e".ts', 'tests/abcde.ts'],
    [`tests/a${NUL}b.ts`, 'tests/ab.ts'],
    ['dir. /x.ts', 'dir/x.ts'],
    ['con/nul.txt', '_con/_nul.txt'],
    ['données/é.txt', 'données/é.txt'],
    ['..', ''],
    ['', ''],
  ];
  for (const [input, want] of cases) assert.equal(safeZipPath(input), want, JSON.stringify(input));
});

test('Phase 6 zip export: entries, folders, UTF-8 names and DOS time read back exactly', () => {
  const zip = zipFiles([
    { path: 'tests/opportunity.spec.ts', data: "test('x', () => {});\n" },
    { path: 'pages/sub/Page.ts', data: 'export class Page {}\n' },
    { path: 'données/é.txt', data: 'café ✓\n' },
    { path: 'bin.dat', data: new Uint8Array([0, 255, 10, 13]) },
    { path: 'README.txt', data: '' },
  ], { date: DATE });
  const entries = readZip(zip);
  assert.deepEqual(entries.map((e) => e.path), ['tests/', 'tests/opportunity.spec.ts', 'pages/', 'pages/sub/', 'pages/sub/Page.ts', 'données/', 'données/é.txt', 'bin.dat', 'README.txt']);
  for (const e of entries) {
    assert.equal(e.flags, 0x0800, `${e.path} UTF-8 flag`);
    assert.equal(e.method, 0);
    assert.equal(e.externalAttrs, e.dir ? 0x10 : 0);
    assert.equal(e.time, (13 << 11) | (45 << 5) | 15);
    assert.equal(e.date, ((2026 - 1980) << 9) | (12 << 5) | 5);
  }
  const byPath = Object.fromEntries(entries.map((e) => [e.path, e]));
  assert.equal(byPath['données/é.txt'].text, 'café ✓\n');
  assert.deepEqual([...byPath['bin.dat'].data], [0, 255, 10, 13]);
  assert.equal(byPath['README.txt'].data.length, 0);
});

test('Phase 6 zip export: an empty archive is valid; unsafe and duplicate paths are refused', () => {
  const empty = zipFiles([], { date: DATE });
  assert.equal(empty.length, 22);
  assert.deepEqual(readZip(empty), []);
  assert.throws(() => zipFiles([{ path: '../x.ts', data: '' }]), /Unsafe path/);
  assert.throws(() => zipFiles([{ path: '/x.ts', data: '' }]), /Unsafe path/);
  assert.throws(() => zipFiles([{ path: '', data: '' }]), /Unsafe path/);
  assert.throws(() => zipFiles([{ path: 'A.txt', data: '' }, { path: 'a.txt', data: '' }]), /Duplicate path/);
});

function pomRun() {
  return {
    id: 'run-1',
    framework: 'playwright',
    frameworkLabel: 'Playwright',
    language: 'TypeScript',
    structure: 'pom',
    model: 'openai/gpt-oss-120b',
    caseIds: ['TC-001', 'TC-002', 'TC-003'],
    missingCases: ['TC-003'],
    files: [
      { path: 'tests/opportunity.spec.ts', name: 'opportunity.spec.ts', role: 'spec', content: "// TODO: The Stage picklist values were not recorded\nawait page.getByLabel('Contact Email', { exact: true }).fill('<EMAIL_1>');\n" },
      { path: 'pages/OpportunityNewPage.ts', name: 'OpportunityNewPage.ts', role: 'page', content: 'export class OpportunityNewPage {}\n' },
      { path: 'data/opportunity-g1.json', name: 'opportunity-g1.json', role: 'data', content: '[{"caseId":"TC-001","discount":"-5 discount","formula":"=SUM(1,2)","note":"@home, \\"quoted\\"\\nline 2"}]\n' },
      { path: '../../evil/helper.ts', name: 'helper.ts', role: 'setup', content: 'export const x = 1;\n' },
    ],
    gaps: ['The Stage picklist values were not recorded'],
    recordingGaps: ['Step 4: the Save button is in a closed shadow root'],
    assumptions: ['The user is logged in through SF_FRONTDOOR_URL'],
    deviations: [],
    issues: [{ file: 'opportunity.spec.ts', line: 2, text: 'fixed sleep' }],
    maskMap: [{ placeholder: '<EMAIL_1>', value: 'jane.doe@example.com' }],
  };
}

test('Phase 6 zip export AUTO-03 AUTO-10 EXP-07 decision 16 decision 35: folders from the paths, native names, exact data, README', () => {
  const run = pomRun();
  const masked = scriptArchive(run, filesForMode(run, 'masked'), { valueMode: 'masked' });
  assert.deepEqual(masked.entries.map((e) => e.path), ['tests/opportunity.spec.ts', 'pages/OpportunityNewPage.ts', 'data/opportunity-g1.json', 'evil/helper.ts', 'README.txt']);
  assert.deepEqual(masked.renamed, ['../../evil/helper.ts -> evil/helper.ts']);
  // Decision 35: the data file is byte-for-byte the run's file (no spreadsheet prefix, no re-encoding).
  assert.equal(masked.entries[2].data, run.files[2].content);
  assert.match(masked.entries[0].data, /<EMAIL_1>/);
  golden('script-archive-readme.txt', masked.readme);

  // Decision 16: original values restored locally, and the README says so.
  const original = scriptArchive(run, filesForMode(run, 'original'), { valueMode: 'original' });
  assert.match(original.entries[0].data, /jane\.doe@example\.com/);
  assert.match(original.readme, /^Values: original values restored on this computer/m);
  assert.doesNotMatch(masked.readme, /jane\.doe/);

  // The archive itself reads back with every entry intact.
  const read = readZip(zipFiles(masked.entries, { date: DATE }));
  assert.deepEqual(read.filter((e) => !e.dir).map((e) => [e.path, e.text]), masked.entries.map((e) => [e.path, e.data]));
});

test('Phase 6 zip export: Python native names keep the folder; a run README is not overwritten; no gaps is stated', () => {
  const run = { framework: 'selenium', language: 'Python', files: [
    { path: 'tests/opportunity.py', name: 'test_opportunity.py', role: 'spec', content: 'def test_x():\n    pass\n' },
    { path: 'README.txt', name: 'README.txt', role: 'setup', content: 'own readme\n' },
    { path: 'tests/Opportunity.py', name: 'test_opportunity.py', role: 'spec', content: '# same name\n' },
  ], gaps: [] };
  const a = scriptArchive(run, run.files);
  assert.deepEqual(a.entries.map((e) => e.path), ['tests/test_opportunity.py', 'README.txt', 'tests/test_opportunity-2.py', 'TRACEWRIGHT-README.txt']);
  assert.match(a.readme, /Gaps \(each is also a TODO comment in the code\)\n- None reported\./);
  assert.doesNotThrow(() => zipFiles(a.entries));
});

test('Phase 6 zip export EXP-11: archive file name', () => {
  assert.equal(scriptZipName({ framework: 'playwright', language: 'TypeScript' }, DATE), 'tracewright-scripts-playwright-typescript-20261205-1345.zip');
  assert.equal(scriptZipName({ framework: 'selenium', language: 'C#' }, DATE), 'tracewright-scripts-selenium-csharp-20261205-1345.zip');
});
