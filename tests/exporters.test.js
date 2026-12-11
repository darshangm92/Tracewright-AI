import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testCasesToCsv, guardCell, csvCell, CSV_COLUMNS } from '../shared/exporters/csv.js';
import { testCasesToTxt, wrap } from '../shared/exporters/txt.js';
import { testCasesToMarkdown, mdCell } from '../shared/exporters/md.js';
import { exportFilename, slugPart } from '../shared/exporters/filenames.js';
import { golden, sampleSuite } from './helpers.js';

test('EXP-01 CSV: BOM, CRLF, every cell quoted, all columns (golden)', () => {
  const csv = testCasesToCsv(sampleSuite().testCases);
  assert.ok(csv.startsWith('﻿"ID","Title"'));
  assert.ok(csv.includes('\r\n'));
  assert.equal(CSV_COLUMNS.length, 16);
  golden('testcases.csv', csv);
});

test('SEC-06 / EXP-01 CSV injection: cells starting with = + - @ tab CR get a quote prefix', () => {
  for (const v of ['=SUM(A1)', '+1', '-5', '@x', '\tx', '\rx']) assert.equal(guardCell(v)[0], "'", JSON.stringify(v));
  assert.equal(guardCell('Safe'), 'Safe');
  assert.equal(guardCell(''), '');
  assert.equal(csvCell('a "q"\r\nb'), '"a ""q""\nb"');
  const csv = testCasesToCsv(sampleSuite().testCases);
  assert.ok(csv.includes(`"'=SUM(A1) formula-like title | with a pipe"`));
  assert.ok(csv.includes(`"'-5 discount\n@mention"`));
  assert.ok(csv.includes(`"'+ The record is not saved`));
});

test('EXP-03 TXT: 100-character wrap (golden)', () => {
  const txt = testCasesToTxt(sampleSuite());
  for (const line of txt.split('\n')) assert.ok(line.length <= 100, `line too long (${line.length}): ${line}`);
  golden('testcases.txt', txt);
});

test('EXP-03 wrap splits words that are longer than the width', () => {
  assert.equal(wrap('a '.repeat(3) + 'x'.repeat(12), 5, 2), 'a a a\n  xxx\n  xxx\n  xxx\n  xxx');
});

test('EXP-04 Markdown: summary, context, step tables, escaped cells (golden)', () => {
  const md = testCasesToMarkdown(sampleSuite());
  assert.match(md, /^# Test cases: Opportunity \(record-view\)/);
  assert.match(md, /## Salesforce context/);
  assert.match(md, /\| 1 \| Click "New" on the Opportunities list view \|/);
  assert.equal(mdCell('a|b\nc'), 'a\\|b<br>c');
  golden('testcases.md', md);
});

test('EXP-04 Markdown includes automation files with safe fences when present', () => {
  const md = testCasesToMarkdown({ ...sampleSuite(), automation: { files: [{ path: 'a.spec.ts', content: 'const s = ```x```;' }] } });
  assert.match(md, /````\nconst s = ```x```;\n````/);
});

test('EXP-11 filenames: tracewright-<artifact>-<object-or-page>-<YYYYMMDD-HHmm>.<ext>, lowercase, safe', () => {
  const d = new Date(2026, 11, 3, 9, 5);
  assert.equal(exportFilename('testcases', 'SBQQ__Quote__c', 'csv', d), 'tracewright-testcases-sbqq-quote-c-20261203-0905.csv');
  assert.equal(exportFilename('Test Cases!', '', 'MD', d), 'tracewright-test-cases-page-20261203-0905.md');
  assert.equal(exportFilename('testcases', '../../etc/passwd', 't.x/t', d), 'tracewright-testcases-etc-passwd-20261203-0905.txt');
  assert.equal(slugPart('x'.repeat(60)).length, 40);
});
