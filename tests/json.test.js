import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripThink, extractJsonText, repairJson, salvageArrayItems, parseModelJson } from '../background/llm/json.js';

test('LLM-04 strips <think> blocks', () => {
  assert.equal(stripThink('<think>reasoning {not json}</think>{"a":1}'), '{"a":1}');
  assert.equal(stripThink('<THINK>x</THINK>\n<think>y</think> ok'), 'ok');
  assert.equal(stripThink('<think>never closed {"a":1}'), '{"a":1}');
});

test('LLM-07 extracts from the first { to the last }', () => {
  assert.equal(extractJsonText('Here you go:\n```json\n{"a":{"b":1}}\n```'), '{"a":{"b":1}}');
  assert.equal(extractJsonText('no json'), '');
});

test('LLM-07 repairs trailing commas', () => {
  assert.deepEqual(JSON.parse(repairJson('{"a":[1,2,],"b":{"c":1,},}')), { a: [1, 2], b: { c: 1 } });
});

test('LLM-07 repairs raw newlines and tabs inside strings', () => {
  assert.deepEqual(JSON.parse(repairJson('{"a":"line1\nline2\tx"}')), { a: 'line1\nline2\tx' });
});

test('LLM-07 repairs unescaped inner quotes', () => {
  assert.deepEqual(JSON.parse(repairJson('{"expected":"Toast "Saved" appears","b":1}')), { expected: 'Toast "Saved" appears', b: 1 });
  assert.deepEqual(JSON.parse(repairJson('{"a":"He said "hi", then left","b":2}')), { a: 'He said "hi", then left', b: 2 });
});

test('LLM-07 repairs missing commas between values', () => {
  assert.deepEqual(JSON.parse(repairJson('{"a":1\n"b":2}')), { a: 1, b: 2 });
  assert.deepEqual(JSON.parse(repairJson('[{"a":1}{"a":2}]')), [{ a: 1 }, { a: 2 }]);
  assert.deepEqual(JSON.parse(repairJson('{"a":"x"\n"b":[1 2]}')), { a: 'x', b: [1, 2] });
});

test('LLM-07 valid JSON is unchanged by repair', () => {
  const src = '{"a":"q\\"uote","b":[true,false,null,-1.5e3],"c":{}}';
  assert.equal(repairJson(src), src);
});

test('LLM-07 never invents content for truncated JSON', () => {
  const r = parseModelJson('{"testCases":[{"id":"TC-001"},{"id":"TC-00');
  assert.equal(r.ok, false);
});

test('LLM-07 salvages only complete items from a truncated array', () => {
  const text = '{"summary":"s","testCases":[{"id":"TC-001","t":"a {b}"},{"id":"TC-002","x":"}"},{"id":"TC-003","t":"cut';
  assert.deepEqual(salvageArrayItems(text, 'testCases'), [{ id: 'TC-001', t: 'a {b}' }, { id: 'TC-002', x: '}' }]);
  assert.deepEqual(salvageArrayItems('{"other":[]}', 'testCases'), []);
});

test('LLM-07 full pipeline: think + fences + repair', () => {
  const r = parseModelJson('<think>plan</think>```json\n{"testCases":[{"id":"TC-001",}],}\n```');
  assert.equal(r.ok, true);
  assert.equal(r.repaired, true);
  assert.deepEqual(r.value, { testCases: [{ id: 'TC-001' }] });
});
