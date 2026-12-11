// GEN-09 / TOOL-03 owner decision 65.3: the same underlying model is not an independent reviewer or judge, whatever
// the provider, endpoint, picker entry or provider-qualified id. Rule 7: equivalent models across two providers,
// different models of one provider, different models across providers; plus snapshots (rule 4) and no inference from
// a partial name match (rule 5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalModel, sameUnderlyingModel } from '../shared/model-identity.js';
import { reviewModelFor, reviewerChoices } from '../shared/review.js';
import { compareJudge } from '../shared/compare.js';

const same = (a, b) => assert.equal(sameUnderlyingModel(a, b), true, `${a} and ${b} should be the same model`);
const diff = (a, b) => assert.equal(sameUnderlyingModel(a, b), false, `${a} and ${b} should be different models`);

test('decision 65.3 rule 7 equivalent models across two providers share one canonical identity', () => {
  same('openai/gpt-oss-120b', 'openrouter:openai/gpt-oss-120b'); // Groq and OpenRouter
  same('openai/gpt-oss-20b', 'local:gpt-oss:20b'); // Groq and Ollama (LOCAL_ALIASES)
  same('openrouter:openai/gpt-oss-120b', 'local:gpt-oss:120b');
  same('anthropic:claude-sonnet-4-5', 'openrouter:anthropic/claude-sonnet-4.5'); // OpenRouter writes dots
  same('openai:gpt-5', 'openrouter:openai/gpt-5');
  same('google:gemini-2.5-pro', 'openrouter:google/gemini-2.5-pro');
  same('google:models/gemini-2.5-flash', 'openrouter:google/gemini-2.5-flash');
  same('qwen/qwen3.8-27b', 'openrouter:qwen/qwen3.8-27b'); // Groq vendor ids share OpenRouter's namespace
  assert.equal(canonicalModel('openrouter:openai/gpt-oss-120b'), 'model:openai/gpt-oss-120b');
});

test('decision 65.3 rule 4 versions and snapshots of one model are the same model', () => {
  same('anthropic:claude-sonnet-4-5', 'anthropic:claude-sonnet-4-5-20250929'); // dated snapshot
  same('anthropic:claude-sonnet-4-5', 'anthropic:claude-sonnet-5-5'); // versions of one line
  same('anthropic:claude-3-5-sonnet-latest', 'anthropic:claude-sonnet-5-5'); // older naming, -latest pointer
  same('openai:gpt-4o-2024-08-06', 'openai:gpt-5');
  same('openai:gpt-4o-mini', 'openai:gpt-5-mini');
  same('openai:o3', 'openai:o3-pro');
  same('google:gemini-flash-latest', 'google:gemini-2.5-flash');
  same('google:gemini-2.5-flash-preview-05-20', 'google:gemini-2.5-flash');
  same('google:gemini-1.5-pro-002', 'google:gemini-2.5-pro');
  same('openrouter:openai/gpt-oss-120b:free', 'openai/gpt-oss-120b'); // OpenRouter routing variant
  same('local:llama3.2', 'local:llama3.2:latest'); // Ollama tag (decision 55, kept)
});

test('decision 65.3 rule 7 different models of the same provider are independent', () => {
  diff('anthropic:claude-opus-5-5', 'anthropic:claude-sonnet-5-5');
  diff('anthropic:claude-sonnet-5-5', 'anthropic:claude-haiku-5-5');
  diff('openai/gpt-oss-120b', 'openai/gpt-oss-20b');
  diff('openai:gpt-5', 'openai:gpt-5-mini');
  diff('openai:gpt-5-mini', 'openai:gpt-5-nano');
  diff('openai:o3', 'openai:o4-mini');
  diff('google:gemini-2.5-flash', 'google:gemini-2.5-flash-lite');
  diff('google:gemini-2.5-pro', 'google:gemini-2.5-flash');
  diff('local:llama3.2:3b', 'local:llama3.2:1b');
});

test('decision 65.3 rule 7 different models across providers are independent', () => {
  diff('anthropic:claude-sonnet-5-5', 'openai:gpt-5');
  diff('openai/gpt-oss-120b', 'anthropic:claude-haiku-5-5');
  diff('google:gemini-2.5-pro', 'openrouter:openai/gpt-oss-120b');
  diff('local:llama3.2:3b', 'openai/gpt-oss-20b');
});

test('decision 65.3 rule 5 unknown equivalence is never inferred from a partial name match', () => {
  diff('openrouter:meta-llama/llama-4-scout', 'meta-llama/llama-4-scout-17b-16e-instruct');
  diff('openrouter:mistral/x-123', 'openrouter:mistral/x'); // a -NNN revision is a Gemini rule only
  diff('gemma2-9b-it', 'openrouter:google/gemma-2-9b-it'); // Groq id without a vendor and without an alias
  diff('local:mistral:7b', 'openrouter:mistralai/mistral-7b-instruct'); // no local alias recorded
  diff('local:qwen3:8b', 'openrouter:qwen/qwen3-8b'); // not checked, so not recorded (decision 68)
  diff('openai:gpt-3.5-turbo', 'openai:gpt-5'); // not a recorded line
  assert.equal(canonicalModel('gemma2-9b-it'), 'groq:gemma2-9b-it');
  assert.equal(canonicalModel('local:mistral:7b'), 'local:mistral:7b');
  assert.equal(canonicalModel(''), '');
});

test('decision 68 recorded open-weight aliases: Groq ids without a vendor and Ollama names match the vendor model', () => {
  // Groq's two Meta ids (GROQ_ALIASES), OpenRouter and Ollama (LOCAL_ALIASES).
  same('llama-3.3-70b-versatile', 'openrouter:meta-llama/llama-3.3-70b-instruct');
  same('llama-3.3-70b-versatile', 'local:llama3.3:70b');
  same('local:llama3.3', 'local:llama3.3:70b'); // the bare name is the tag marked latest
  same('llama-3.1-8b-instant', 'openrouter:meta-llama/llama-3.1-8b-instruct');
  same('llama-3.1-8b-instant', 'local:llama3.1');
  same('local:llama3.2', 'openrouter:meta-llama/llama-3.2-3b-instruct');
  same('local:gemma3:27b', 'openrouter:google/gemma-3-27b-it');
  same('local:gemma3', 'google:gemma-3-4b-it');
  same('local:qwen3:32b', 'openrouter:qwen/qwen3-32b');
  same('local:qwen3:30b', 'openrouter:qwen/qwen3-30b-a3b');
  // Decision 67 applied to Llama and Qwen: versions of one size are one model; sizes stay apart.
  same('llama-3.3-70b-versatile', 'openrouter:meta-llama/llama-3.1-70b-instruct');
  same('local:llama3.1:70b', 'llama-3.3-70b-versatile');
  same('openrouter:qwen/qwen-2.5-32b-instruct', 'local:qwen3:32b');
  diff('llama-3.3-70b-versatile', 'llama-3.1-8b-instant');
  diff('local:llama3.2:3b', 'local:llama3.1:8b');
  diff('local:gemma3:27b', 'local:gemma3:12b');
  diff('local:qwen3:30b', 'local:qwen3:32b'); // a mixture-of-experts size is its own line
  diff('qwen/qwen3.8-27b', 'local:qwen3:32b');
  diff('openrouter:meta-llama/llama-4-scout', 'openrouter:meta-llama/llama-4-maverick');
  assert.equal(canonicalModel('llama-3.3-70b-versatile'), 'model:meta-llama/llama-70b');
  assert.equal(canonicalModel('local:qwen3:30b'), 'model:qwen/qwen-30b-a3b');
  // A Llama run on Groq is not reviewed by the same Llama through Ollama; the automatic choice skips it.
  const avail = ['llama-3.3-70b-versatile', 'local:llama3.3:70b', 'openai/gpt-oss-20b'];
  assert.equal(reviewModelFor('local:llama3.3:70b', 'llama-3.3-70b-versatile', avail).reason, 'same');
  assert.deepEqual(reviewerChoices(avail, 'llama-3.3-70b-versatile'), ['openai/gpt-oss-20b']);
});

test('GEN-09 decision 65.3 rule 3 the reviewer through another provider is refused with the reason; nothing substituted', () => {
  const avail = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'openrouter:openai/gpt-oss-120b', 'anthropic:claude-haiku-5-5'];
  const r = reviewModelFor('openrouter:openai/gpt-oss-120b', 'openai/gpt-oss-120b', avail);
  assert.equal(r.model, null);
  assert.equal(r.reason, 'same');
  assert.match(r.error, /^openai\/gpt-oss-120b \(OpenRouter\) is the same underlying model as openai\/gpt-oss-120b, which generated these cases \(through another provider, version or snapshot\)/);
  assert.deepEqual(reviewerChoices(avail, 'openai/gpt-oss-120b'), ['openai/gpt-oss-20b', 'anthropic:claude-haiku-5-5']);
  // Automatic: a local gpt-oss:120b run is reviewed by gpt-oss-20b, never by Groq's gpt-oss-120b.
  assert.equal(reviewModelFor('auto', 'local:gpt-oss:120b', avail).model, 'openai/gpt-oss-20b');
  // Automatic for a Claude run skips other versions of the same line.
  assert.equal(reviewModelFor('auto', 'anthropic:claude-sonnet-5-5', ['anthropic:claude-sonnet-4-5', 'anthropic:claude-sonnet-5-5', 'anthropic:claude-haiku-5-5']).model, 'anthropic:claude-haiku-5-5');
});

test('TOOL-03 decisions 42 65.3 the judge may not be a compared model through another provider', () => {
  const avail = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'openrouter:openai/gpt-oss-20b', 'anthropic:claude-haiku-5-5'];
  const j = compareJudge('openrouter:openai/gpt-oss-20b', ['openai/gpt-oss-20b', 'anthropic:claude-haiku-5-5'], avail);
  assert.equal(j.model, null);
  assert.equal(j.error, 'The judge openai/gpt-oss-20b (OpenRouter) is the same underlying model as the compared model openai/gpt-oss-20b (another provider, version or snapshot). Choose a model that is not compared.');
  // Automatic: the first model that is no compared model under any provider.
  assert.equal(compareJudge('auto', ['openai/gpt-oss-120b', 'anthropic:claude-haiku-5-5'], ['openrouter:openai/gpt-oss-120b', 'anthropic:claude-haiku-5-5', 'openai/gpt-oss-20b']).model, 'openai/gpt-oss-20b');
});
