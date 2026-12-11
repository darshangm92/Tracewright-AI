import { test } from 'node:test';
import assert from 'node:assert/strict';
import { masking } from '../shared/dual.js';

const { isSensitiveField, createMasker, unmaskText, unmaskDeep, luhn } = masking;

test('SEC-02 password inputs and sensitive names, ids or labels are sensitive', () => {
  assert.equal(isSensitiveField({ inputType: 'password' }), true);
  assert.equal(isSensitiveField({ name: 'api_token' }), true);
  assert.equal(isSensitiveField({ label: 'Card Number' }), true);
  assert.equal(isSensitiveField({ label: 'Bank Account Number' }), true);
  assert.equal(isSensitiveField({ id: 'cvv' }), true);
  assert.equal(isSensitiveField({ label: 'Opportunity Name', name: 'Name' }), false);
  assert.equal(isSensitiveField({ label: 'Discount' }, 'discount'), true, 'custom pattern');
  assert.equal(isSensitiveField({ label: 'x' }, '('), false, 'invalid pattern falls back to default');
});

test('SEC-02 detectors replace values with consistent placeholders per run', () => {
  const m = createMasker();
  const out = m.maskText('Contact jane.doe@acme.com or jane.doe@acme.com, then bob@x.org');
  assert.equal(out, 'Contact <EMAIL_1> or <EMAIL_1>, then <EMAIL_2>');
  assert.equal(m.maskText('again jane.doe@acme.com'), 'again <EMAIL_1>');
});

test('SEC-02 phone, card (Luhn), SSN-like and IBAN', () => {
  const m = createMasker();
  assert.equal(m.maskText('Call +1 415-555-0132 now'), 'Call <PHONE_1> now');
  assert.equal(m.maskText('Card 4111 1111 1111 1111'), 'Card <CARD_1>');
  assert.equal(m.maskText('Not a card 4111 1111 1111 1112'), 'Not a card 4111 1111 1111 1112');
  assert.equal(m.maskText('SSN 123-45-6789'), 'SSN <SSN_1>');
  assert.equal(m.maskText('IBAN GB82 WEST 1234 5698 7654 32'), 'IBAN <IBAN_1>');
  assert.equal(luhn('4111111111111111'), true);
});

test('SEC-02 Salesforce session ids and sid= parameters', () => {
  const m = createMasker();
  const sid = '00D5g000000AbCd!AQ4AQJ.x_y-zLong.Token';
  assert.equal(m.maskText(`token ${sid} end`), 'token <SESSION_1> end');
  assert.equal(m.maskText('https://x.my.salesforce.com/secur/frontdoor.jsp?sid=abc123&retURL=/'), 'https://x.my.salesforce.com/secur/frontdoor.jsp?sid=<SID_1>&retURL=/');
});

test('SEC-02 record ids, dates and amounts are not masked', () => {
  const m = createMasker();
  const text = 'Record 006Hn00000AbCdEIAV, prefix 006, close date 2026-12-31, 12/31/2026, amount 25000, qty 10';
  assert.equal(m.maskText(text), text);
});

test('SEC-02 detectors can be turned off', () => {
  const m = createMasker({ detectors: ['PHONE'] });
  assert.equal(m.maskText('a@b.co 415-555-0132'), 'a@b.co <PHONE_1>');
});

test('SEC-02 maskDeep masks nested strings', () => {
  const m = createMasker();
  assert.deepEqual(m.maskDeep({ a: ['x@y.com', 1], b: { c: 'x@y.com' } }), { a: ['<EMAIL_1>', 1], b: { c: '<EMAIL_1>' } });
});

test('SEC-02 / owner decision 11: placeholders can be restored locally; <MASKED> never can', () => {
  const m = createMasker();
  const sent = m.maskText('Email jane@acme.com, phone 415-555-0132, password <MASKED>');
  const map = m.mapping();
  assert.deepEqual(map, [{ placeholder: '<EMAIL_1>', value: 'jane@acme.com' }, { placeholder: '<PHONE_1>', value: '415-555-0132' }]);
  assert.equal(unmaskText(sent, map), 'Email jane@acme.com, phone 415-555-0132, password <MASKED>');
  assert.deepEqual(unmaskDeep({ a: ['<EMAIL_1>'], n: 1 }, map), { a: ['jane@acme.com'], n: 1 });
  assert.equal(unmaskText('<EMAIL_1>', []), '<EMAIL_1>');
});
