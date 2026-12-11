// LLM-13 / owner decision 65 Anthropic (Claude) Messages API: request body, headers, answer and stream parsing. Pure:
// no fetch, no chrome.*. callModel (groq.js) runs the request, the retries and the error mapping for every provider;
// this module only translates. Starting values to verify (SPEC A21): the API version header, the browser-access
// header an extension origin needs, and the event names below.
import { outputCapFor } from './usage.js';
import { providerModelName } from '../../shared/providers.js';

/** LLM-13 The Messages API version Tracewright is written against. */
export const ANTHROPIC_VERSION = '2023-06-01';

/**
 * LLM-13 Request headers. The service worker's POST carries `Origin: chrome-extension://<id>` (SPEC A20), and the API
 * refuses browser origins unless the request says it accepts that the key is used from a browser: the key is the
 * user's own and stays in this browser (SEC-01), which is the case the header is for.
 * @param {string} apiKey
 */
export function anthropicHeaders(apiKey) {
  return {
    'Content-Type': 'application/json',
    'x-api-key': apiKey,
    'anthropic-version': ANTHROPIC_VERSION,
    'anthropic-dangerous-direct-browser-access': 'true',
  };
}

/**
 * LLM-01 / LLM-03 / LLM-13 The Messages API body: one system prompt, one user message (the same masked text every
 * provider gets). `temperature` is 0 to 1 on this API, so the setting is capped at 1. There is no JSON mode: the
 * prompts ask for JSON and LLM-07 extracts and repairs it. `max_tokens` is required.
 * @param {{model:string, system:string, user:string}} req
 * @param {{temperature?:number, maxTokens?:number, outputCaps?:object[]}} opts
 * @param {{unsupported?:string[]}} [caps]
 */
export function buildAnthropicBody(req, opts, caps) {
  const cap = outputCapFor(req.model, opts.outputCaps);
  const body = {
    model: providerModelName(req.model),
    max_tokens: Math.min(cap, opts.maxTokens || cap),
    system: req.system,
    messages: [{ role: 'user', content: req.user }],
    temperature: Math.min(1, Math.max(0, opts.temperature ?? 0.2)),
  };
  for (const p of (caps && caps.unsupported) || []) if (p !== 'max_tokens') delete body[p];
  return body;
}

/** LLM-09 Usage in the client's raw shape (as normalizeUsage reads it) from an Anthropic usage object. */
export function anthropicUsage(u, previous) {
  if (!u && !previous) return null;
  const p = previous || { prompt_tokens: 0, completion_tokens: 0 };
  if (!u) return p;
  // Cached prompt tokens are input tokens too (Tracewright does not ask for caching; counted if the API reports them).
  const input = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  return {
    prompt_tokens: Math.max(p.prompt_tokens, input),
    completion_tokens: Math.max(p.completion_tokens, u.output_tokens || 0),
  };
}

/**
 * LLM-13 A Messages API answer to `{text, truncated, usageRaw}`: the text blocks joined (any other block, such as
 * thinking, is left out), truncated when the model stopped at max_tokens.
 * @param {any} payload
 * @returns {{text:string, truncated:boolean, usageRaw:any}|null} null when the answer has no content array
 */
export function parseAnthropicMessage(payload) {
  if (!payload || !Array.isArray(payload.content)) return null;
  const text = payload.content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('');
  return { text, truncated: payload.stop_reason === 'max_tokens', usageRaw: anthropicUsage(payload.usage) };
}

/**
 * LLM-06 / LLM-13 A streaming parser for the Messages API's server-sent events, with the same `state` as the
 * OpenAI-style parser in sse.js, so callModel reads both alike: `text`, `finishReason` ('length' for max_tokens),
 * `usage` (raw, see anthropicUsage), `error` (an `error` event), `done` (message_stop).
 */
export function createAnthropicSseParser() {
  const state = { text: '', finishReason: null, usage: null, error: null, done: false, chunks: 0 };
  let buf = '';

  function line(raw) {
    const l = raw.replace(/\r$/, '');
    if (!l.startsWith('data:')) return; // "event:" lines repeat the type that the data carries
    const data = l.slice(5).trim();
    if (!data) return;
    let obj;
    try { obj = JSON.parse(data); } catch { return; } // a malformed event is skipped, never guessed
    state.chunks++;
    switch (obj && obj.type) {
      case 'message_start':
        state.usage = anthropicUsage(obj.message && obj.message.usage, state.usage);
        break;
      case 'content_block_delta':
        if (obj.delta && obj.delta.type === 'text_delta' && typeof obj.delta.text === 'string') state.text += obj.delta.text;
        break;
      case 'message_delta':
        if (obj.delta && obj.delta.stop_reason) state.finishReason = obj.delta.stop_reason === 'max_tokens' ? 'length' : obj.delta.stop_reason;
        state.usage = anthropicUsage(obj.usage, state.usage);
        break;
      case 'message_stop':
        state.done = true;
        break;
      case 'error':
        state.error = { message: String((obj.error && obj.error.message) || 'Stream error'), code: (obj.error && obj.error.type) || '' };
        break;
      default: break; // ping, content_block_start, content_block_stop
    }
  }

  return {
    state,
    /** @param {string} text */
    feed(text) {
      buf += text;
      let i = buf.indexOf('\n');
      while (i >= 0) {
        line(buf.slice(0, i));
        buf = buf.slice(i + 1);
        i = buf.indexOf('\n');
      }
    },
    end() {
      if (buf) { line(buf); buf = ''; }
    },
  };
}
