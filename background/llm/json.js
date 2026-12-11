// LLM-04 think-block stripping and LLM-07 JSON extract, repair and salvage. Pure module.

/** LLM-04 Strip <think>...</think> blocks (and a dangling unclosed one at the start). */
export function stripThink(text) {
  let s = String(text || '');
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, '');
  s = s.replace(/^\s*<think>[\s\S]*$/i, (m) => (m.includes('{') ? m.slice(m.indexOf('{')) : ''));
  return s.trim();
}

/** LLM-07 Take the text from the first '{' to the last '}'. */
export function extractJsonText(text) {
  const s = String(text || '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a === -1 || b === -1 || b < a) return '';
  return s.slice(a, b + 1);
}

const VALUE_START = /["{[\-0-9tfn]/;

function skipWs(s, i) {
  let j = i;
  while (j < s.length && /\s/.test(s[j])) j++;
  return j;
}

/** Does position j start something valid after a comma (a key, a value)? */
function validAfterComma(s, j) {
  const ch = s[j];
  if (ch === undefined) return true;
  // '}' or ']' after the comma is a trailing comma, which the repair pass removes.
  if (ch === '"' || ch === '{' || ch === '[' || ch === '}' || ch === ']' || ch === '-' || /\d/.test(ch)) return true;
  return /^(true|false|null)\b/.test(s.slice(j, j + 5));
}

/**
 * Decide whether the quote at index i closes the current string.
 * Keys close at ':'; values close at ',' (followed by valid JSON), '}', ']', end of input,
 * or a newline followed by another string (a missing comma between lines).
 */
function closesString(s, i, isKey) {
  const j = skipWs(s, i + 1);
  const nx = s[j];
  if (nx === undefined) return true;
  if (isKey) return nx === ':' || nx === '}' || nx === ',';
  if (nx === '}' || nx === ']') return true;
  if (nx === ',') return validAfterComma(s, skipWs(s, j + 1));
  if (nx === ':') return false;
  if ((nx === '"' || nx === '{' || nx === '[') && /\n/.test(s.slice(i + 1, j))) return true;
  return false;
}

/**
 * LLM-07 Repair pass: trailing commas, raw newlines and control characters inside strings,
 * unescaped inner quotes, missing commas between values. Never adds content to close truncated JSON.
 * @param {string} src
 * @returns {string}
 */
export function repairJson(src) {
  const s = String(src);
  let out = '';
  let inStr = false;
  // Stack of container types, and whether the last token outside strings completed a value.
  const stack = [];
  let lastWasValue = false;
  let expectingKey = false; // inside an object, after '{' or ',' (we're at a key position)
  let isKey = false;
  const nextNonWs = (i) => skipWs(s, i);

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (ch === '\\') {
        const nx = s[i + 1];
        if (nx !== undefined && '"\\/bfnrtu'.includes(nx)) { out += ch + nx; i++; }
        else out += '\\\\';
        continue;
      }
      if (ch === '"') {
        if (closesString(s, i, isKey)) {
          inStr = false;
          out += '"';
          lastWasValue = !isKey;
          continue;
        }
        out += '\\"';
        continue;
      }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { out += '\\r'; continue; }
      if (ch === '\t') { out += '\\t'; continue; }
      if (ch.charCodeAt(0) < 0x20) { out += '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'); continue; }
      out += ch;
      continue;
    }

    if (/\s/.test(ch)) { out += ch; continue; }

    if (ch === ',') {
      // Trailing comma: drop if next non-ws closes a container.
      const j = nextNonWs(i + 1);
      if (s[j] === '}' || s[j] === ']') continue;
      out += ch;
      lastWasValue = false;
      expectingKey = stack[stack.length - 1] === '{';
      continue;
    }

    // Missing comma between two values.
    if (lastWasValue && VALUE_START.test(ch)) {
      out = out.replace(/(\s*)$/, ',$1');
      expectingKey = stack[stack.length - 1] === '{';
      lastWasValue = false;
    }

    if (ch === '"') {
      inStr = true;
      isKey = expectingKey && stack[stack.length - 1] === '{';
      out += ch;
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch);
      expectingKey = ch === '{';
      lastWasValue = false;
      out += ch;
      continue;
    }
    if (ch === '}' || ch === ']') {
      stack.pop();
      lastWasValue = true;
      expectingKey = false;
      out += ch;
      continue;
    }
    if (ch === ':') { expectingKey = false; lastWasValue = false; out += ch; continue; }

    // Literals: numbers, true, false, null.
    const m = /^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(s.slice(i));
    if (m) {
      out += m[0];
      i += m[0].length - 1;
      lastWasValue = true;
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * LLM-07 Salvage complete items of a top-level array property from truncated JSON.
 * Only fully closed objects are returned. Nothing is invented.
 * @param {string} text
 * @param {string} key e.g. "testCases"
 * @returns {object[]}
 */
export function salvageArrayItems(text, key) {
  const s = String(text || '');
  const k = s.indexOf(`"${key}"`);
  if (k === -1) return [];
  const start = s.indexOf('[', k);
  if (start === -1) return [];
  const items = [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  let objStart = -1;
  for (let i = start + 1; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') { if (depth === 0) objStart = i; depth++; continue; }
    if (ch === '}') {
      depth--;
      if (depth === 0 && objStart !== -1) {
        const chunk = s.slice(objStart, i + 1);
        const parsed = tryParse(chunk);
        if (parsed.ok) items.push(parsed.value);
        objStart = -1;
      }
      continue;
    }
    if (ch === ']' && depth === 0) break;
  }
  return items;
}

function tryParse(text) {
  try { return { ok: true, value: JSON.parse(text) }; } catch (e) {
    try { return { ok: true, value: JSON.parse(repairJson(text)), repaired: true }; } catch { return { ok: false, error: e }; }
  }
}

/**
 * LLM-07 Full pipeline: strip think, extract, parse, repair.
 * @param {string} raw
 * @returns {{ok:boolean, value?:any, repaired?:boolean, error?:string}}
 */
export function parseModelJson(raw) {
  const text = extractJsonText(stripThink(raw));
  if (!text) return { ok: false, error: 'No JSON object found in the model response.' };
  try { return { ok: true, value: JSON.parse(text), repaired: false }; } catch { /* repair below */ }
  try { return { ok: true, value: JSON.parse(repairJson(text)), repaired: true }; } catch (e) {
    return { ok: false, error: 'The model response is not valid JSON: ' + /** @type {Error} */ (e).message };
  }
}
