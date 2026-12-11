// GEN-09 / TOOL-03 owner decision 65.3: the provider-independent canonical identity of a model, for the reviewer and
// judge independence rules (decisions 30, 42, 55). Pure module; this file is the maintained alias mapping (rule 6).
//
// The same underlying model reached through different providers, endpoints, picker entries or provider-qualified ids
// is one model. A canonical identity is built in four recorded steps, never from a partial name match (rule 5):
//   1. Vendor name: each provider's id is written as `<vendor>/<model>`, using that provider's own namespace rule
//      (VENDOR_RULES, GROQ_ALIASES, LOCAL_ALIASES). Ids whose vendor is not known keep their provider
//      (`groq:gemma2-9b-it`, `local:mistral:7b`): they are only ever equal to themselves.
//   2. Vendor spelling: OpenRouter writes Anthropic versions with dots (`claude-sonnet-4.5`), Anthropic with dashes.
//   3. Snapshots (rule 4): dated snapshots, `-latest` pointers, Gemini revisions and previews, and OpenRouter routing
//      variants (`:free`, `:nitro`...) name the same model (SNAPSHOT_SUFFIXES).
//   4. Model lines (rule 4): versions of one model line are one model unless SPEC section 17 records them as
//      independent (MODEL_LINES). A name that matches no line keeps its exact vendor name.
// Equivalences to add or exceptions to record go here, with a test in tests/model-identity.test.js.

/**
 * Step 1 for local (Ollama) models: names confirmed to be the same weights as a vendor model (owner decision 68).
 * Checked 2026-12-11 against the ollama.com library pages and the OpenRouter model pages. A `:latest` entry is the
 * tag each library page marks as latest. Tags not listed here (llama4, qwen3:8b, gemma3:270m...) stay unmatched.
 */
export const LOCAL_ALIASES = Object.freeze({
  'gpt-oss:120b': 'openai/gpt-oss-120b',
  'gpt-oss:20b': 'openai/gpt-oss-20b',
  'llama3.3:70b': 'meta-llama/llama-3.3-70b-instruct',
  'llama3.3:latest': 'meta-llama/llama-3.3-70b-instruct',
  'llama3.1:8b': 'meta-llama/llama-3.1-8b-instruct',
  'llama3.1:latest': 'meta-llama/llama-3.1-8b-instruct',
  'llama3.1:70b': 'meta-llama/llama-3.1-70b-instruct',
  'llama3.2:3b': 'meta-llama/llama-3.2-3b-instruct',
  'llama3.2:latest': 'meta-llama/llama-3.2-3b-instruct',
  'gemma3:1b': 'google/gemma-3-1b-it',
  'gemma3:4b': 'google/gemma-3-4b-it',
  'gemma3:latest': 'google/gemma-3-4b-it',
  'gemma3:12b': 'google/gemma-3-12b-it',
  'gemma3:27b': 'google/gemma-3-27b-it',
  'qwen3:30b': 'qwen/qwen3-30b-a3b',
  'qwen3:32b': 'qwen/qwen3-32b',
});

/**
 * Step 1 for Groq ids without a vendor (owner decision 68): Groq's Meta models, checked 2026-12-11 against Groq's
 * models page (Meta, "Llama 3.3 70B" and "Llama 3.1 8B") and the OpenRouter model pages.
 */
export const GROQ_ALIASES = Object.freeze({
  'llama-3.3-70b-versatile': 'meta-llama/llama-3.3-70b-instruct',
  'llama-3.1-8b-instant': 'meta-llama/llama-3.1-8b-instruct',
});

/** OpenRouter's routing variants: the same model with another routing or price tier. */
const OPENROUTER_VARIANT = /:(free|nitro|floor|online|extended|thinking|beta)$/;

/**
 * Step 3: suffixes that name a snapshot or pointer of the same model. Applied in order, each at most once. `vendor`
 * limits a suffix to the vendor whose naming convention it is.
 */
export const SNAPSHOT_SUFFIXES = Object.freeze([
  { re: /-\d{4}-\d{2}-\d{2}$/ }, // dated snapshot: gpt-4o-2024-08-06
  { re: /-\d{8}$/ }, // dated snapshot: claude-sonnet-4-5-20250929
  { re: /-latest$/ }, // moving pointer to the newest snapshot: claude-3-7-sonnet-latest, gemini-flash-latest
  { re: /-preview(-\d{2}-\d{2})?$/, vendor: 'google' }, // gemini-2.5-flash-preview-05-20
  { re: /-exp(-\d{2}-\d{2}|-\d{4})?$/, vendor: 'google' }, // experimental build of a version
  { re: /-\d{3}$/, vendor: 'google' }, // revision: gemini-1.5-pro-002
]);

/**
 * Step 4: model lines whose versions are one model (rule 4). `re` is matched against the whole vendor name after
 * steps 1 to 3; `line` builds the canonical name from the match. Sizes and tiers (mini, nano, lite, 20b, 120b) are
 * different models, so they are different lines.
 */
export const MODEL_LINES = Object.freeze([
  // Anthropic: claude-<line>-<version> (claude-sonnet-4-5) and the older claude-<version>-<line> (claude-3-5-sonnet).
  { re: /^anthropic\/claude-([a-z]+)-\d+(-\d+)?$/, line: (m) => `anthropic/claude-${m[1]}` },
  { re: /^anthropic\/claude-\d+(-\d+)?-([a-z]+)$/, line: (m) => `anthropic/claude-${m[2]}` },
  // OpenAI GPT: gpt-4o, gpt-4.1, gpt-5, gpt-5.1 (and -pro, the same model with more compute); mini and nano apart.
  { re: /^openai\/(gpt|chatgpt)-\d+(\.\d+)?o?(-pro|-chat)?$/, line: () => 'openai/gpt' },
  { re: /^openai\/gpt-\d+(\.\d+)?o?-(mini|nano)$/, line: (m) => `openai/gpt-${m[2]}` },
  // OpenAI o-series reasoning models: o1, o3, o3-pro; o3-mini and o4-mini apart.
  { re: /^openai\/o\d+(-pro)?$/, line: () => 'openai/o' },
  { re: /^openai\/o\d+-mini$/, line: () => 'openai/o-mini' },
  // Google Gemini: gemini-2.5-pro, gemini-pro (the -latest pointer); flash and flash-lite apart.
  { re: /^google\/gemini-(\d+(\.\d+)?-)?(pro|flash|flash-lite)$/, line: (m) => `google/gemini-${m[3]}` },
  // Google Gemma by size: gemma-2-27b-it and gemma-3-27b-it.
  { re: /^google\/gemma-\d+-(\d+b)(-it)?$/, line: (m) => `google/gemma-${m[1]}` },
  // Meta Llama by size (decision 67): llama-3.1-70b-instruct and llama-3.3-70b-instruct. Llama 4 names
  // (llama-4-scout, llama-4-maverick) match no line and stay exact.
  { re: /^meta-llama\/llama-\d+(\.\d+)?-(\d+b)(-instruct)?$/, line: (m) => `meta-llama/llama-${m[2]}` },
  // Qwen by size, a mixture-of-experts size kept apart (decision 67): qwen3-32b and qwen-2.5-32b-instruct;
  // qwen3-30b-a3b is its own line.
  { re: /^qwen\/qwen-?\d+(\.\d+)?-(\d+(\.\d+)?b(-a\d+(\.\d+)?b)?)(-instruct)?$/, line: (m) => `qwen/qwen-${m[2]}` },
]);

/**
 * Step 1: each provider's namespace. Returns `<vendor>/<model>`, or null when the vendor is not known.
 * - Anthropic, OpenAI and Google serve only their own models.
 * - OpenRouter ids are already `<vendor>/<model>`.
 * - Groq ids that carry a vendor (`openai/gpt-oss-120b`, `qwen/...`) use the same vendor namespace as OpenRouter;
 *   Groq ids without one have a vendor name only when GROQ_ALIASES records it.
 */
const VENDOR_RULES = {
  anthropic: (n) => `anthropic/${n}`,
  openai: (n) => `openai/${n}`,
  google: (n) => `google/${n.replace(/^models\//, '')}`,
  openrouter: (n) => (n.includes('/') ? n.replace(OPENROUTER_VARIANT, '') : null),
  groq: (n) => (n.includes('/') ? n : GROQ_ALIASES[n] || null),
};

/** The provider prefix of an id (kept here, not imported, so the alias map has no dependencies). */
function split(id) {
  const raw = String(id || '').trim().toLowerCase();
  const m = /^(local|anthropic|openai|google|openrouter):(.+)$/.exec(raw);
  return m ? { provider: m[1], name: m[2] } : { provider: raw ? 'groq' : '', name: raw };
}

/** Ollama's own name normalization: default registry and `library/` dropped, `:latest` for a name without a tag. */
function ollamaName(name) {
  let n = name.replace(/^registry\.ollama\.ai\//, '').replace(/^library\//, '');
  const slash = n.lastIndexOf('/');
  if (!n.slice(slash + 1).includes(':')) n += ':latest';
  return n;
}

/**
 * GEN-09 / TOOL-03 owner decision 65.3 The canonical identity of a model id ('' for an empty id). Two ids with the
 * same canonical identity are the same model: one may not review or judge the other.
 * @param {string} id
 * @returns {string}
 */
export function canonicalModel(id) {
  const { provider, name } = split(id);
  if (!provider) return '';
  let vendor;
  if (provider === 'local') {
    const n = ollamaName(name);
    vendor = LOCAL_ALIASES[n] || LOCAL_ALIASES[n.replace(/:latest$/, '')] || null;
    if (!vendor) return `local:${n}`;
  } else {
    vendor = VENDOR_RULES[provider](name);
    if (!vendor) return `${provider}:${name}`;
  }
  // Step 2: Anthropic version dots (OpenRouter) as dashes.
  if (vendor.startsWith('anthropic/')) vendor = vendor.replace(/(\d)\.(\d)/g, '$1-$2');
  // Step 3: snapshots and pointers.
  const v = vendor.slice(0, vendor.indexOf('/'));
  for (const sfx of SNAPSHOT_SUFFIXES) if (!sfx.vendor || sfx.vendor === v) vendor = vendor.replace(sfx.re, '');
  // Step 4: model lines.
  for (const l of MODEL_LINES) {
    const m = l.re.exec(vendor);
    if (m) return `model:${l.line(m)}`;
  }
  return `model:${vendor}`;
}

/** GEN-09 / TOOL-03 owner decision 65.3 Are two ids the same underlying model (so neither is independent of the other)? */
export function sameUnderlyingModel(a, b) {
  const x = canonicalModel(a);
  return !!x && x === canonicalModel(b);
}
