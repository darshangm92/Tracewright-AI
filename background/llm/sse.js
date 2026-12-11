// LLM-06 Server-sent events from Groq's streamed chat completions. Pure: no fetch, no chrome.*.
// The caller feeds decoded text in whatever pieces the network delivers; lines may be split anywhere.

/**
 * LLM-06 A streaming parser. `feed(text)` takes the next piece of the body; `end()` flushes a last line without a
 * newline. `state` holds the joined content, the finish reason, the usage from the final chunk (`usage`, then
 * `x_groq.usage`), an error sent inside the stream, and whether `[DONE]` arrived.
 */
export function createSseParser() {
  const state = { text: '', finishReason: null, usage: null, error: null, done: false, chunks: 0 };
  let buf = '';

  function line(raw) {
    const l = raw.replace(/\r$/, '');
    if (!l.startsWith('data:')) return; // comments (": ping"), event names and blank separators
    const data = l.slice(5).trim();
    if (!data) return;
    if (data === '[DONE]') { state.done = true; return; }
    let obj;
    try { obj = JSON.parse(data); } catch { return; } // a malformed event is skipped, never guessed
    state.chunks++;
    if (obj && obj.error) {
      state.error = { message: String(obj.error.message || 'Stream error'), code: obj.error.code || '' };
      return;
    }
    const choice = obj && Array.isArray(obj.choices) ? obj.choices[0] : null;
    if (choice) {
      const piece = choice.delta && typeof choice.delta.content === 'string' ? choice.delta.content : '';
      if (piece) state.text += piece;
      if (choice.finish_reason) state.finishReason = choice.finish_reason;
    }
    const u = (obj && obj.usage && obj.usage.prompt_tokens != null ? obj.usage : null) || (obj && obj.x_groq && obj.x_groq.usage) || null;
    if (u) state.usage = u;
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

/** LLM-06 Usage in the client's shape from a raw Groq usage object, or null. */
export function normalizeUsage(raw) {
  if (!raw) return null;
  return {
    inputTokens: raw.prompt_tokens || 0,
    outputTokens: raw.completion_tokens || 0,
    reasoningTokens: (raw.completion_tokens_details && raw.completion_tokens_details.reasoning_tokens) || 0,
    estimated: false,
  };
}

/** GEN-12 Live counters for a partial answer: characters and the test case ids seen so far. */
export function streamCounters(text) {
  const t = String(text || '');
  const ids = t.match(/"id"\s*:\s*"TC-/g);
  const files = t.match(/"path"\s*:\s*"/g);
  return { chars: t.length, cases: ids ? ids.length : 0, files: files ? files.length : 0 };
}
