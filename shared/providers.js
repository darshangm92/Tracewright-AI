// LLM-13 / owner decision 65 Cloud model providers: Groq (the original), Anthropic (Claude), OpenAI, Google Gemini and
// OpenRouter. Pure module (no chrome.*, no DOM): used by the worker, the panel and the unit tests.
//
// Model ids carry their provider. Groq ids stay bare (`openai/gpt-oss-120b`), so every stored setting, history row and
// pricing row from before decision 65 keeps its meaning. Every other cloud provider's ids are
// `<provider>:<model as that provider names it>`, for example `anthropic:claude-sonnet-5-5`,
// `openrouter:openai/gpt-oss-120b` or `google:gemini-flash-latest`. Local (Ollama) ids are `local:<name>`
// (shared/local-model.js). The endpoints, key headers and model lists are starting values to verify (SPEC A21).

/** The local (Ollama) prefix, repeated here so this module has no imports (shared/local-model.js imports it). */
const LOCAL_PREFIX = 'local:';

/**
 * LLM-13 The cloud providers, in the order Settings lists them.
 * `api`: 'openai' (OpenAI-compatible chat completions) or 'anthropic' (the Messages API).
 * `maxTokensParam`: the name the provider takes for the output limit. `streamUsage`: ask for usage in a streamed answer
 * with `stream_options.include_usage` (Groq sends `x_groq.usage` without it).
 * `permission`: the host permission. Groq's is required in the manifest; the others are optional host permissions,
 * requested when the user saves that provider's key (SEC-05: nothing is reachable until the user chooses it).
 */
export const PROVIDERS = Object.freeze({
  groq: Object.freeze({
    id: 'groq', label: 'Groq', api: 'openai', baseUrl: 'https://api.groq.com/openai/v1', host: 'api.groq.com',
    permission: 'https://api.groq.com/*', required: true, maxTokensParam: 'max_completion_tokens', streamUsage: false,
    placeholder: 'gsk_…', keyHelp: 'Create a key in the Groq console (console.groq.com). It has a free tier.',
  }),
  anthropic: Object.freeze({
    id: 'anthropic', label: 'Anthropic (Claude)', short: 'Anthropic', api: 'anthropic', baseUrl: 'https://api.anthropic.com/v1',
    host: 'api.anthropic.com', permission: 'https://api.anthropic.com/*', required: false, maxTokensParam: 'max_tokens', streamUsage: false,
    placeholder: 'sk-ant-…', keyHelp: 'Create a key in the Claude Console (platform.claude.com).',
  }),
  openai: Object.freeze({
    id: 'openai', label: 'OpenAI', api: 'openai', baseUrl: 'https://api.openai.com/v1', host: 'api.openai.com',
    permission: 'https://api.openai.com/*', required: false, maxTokensParam: 'max_completion_tokens', streamUsage: true,
    placeholder: 'sk-…', keyHelp: 'Create a key in the OpenAI platform (platform.openai.com).',
  }),
  google: Object.freeze({
    id: 'google', label: 'Google Gemini', short: 'Gemini', api: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    host: 'generativelanguage.googleapis.com', permission: 'https://generativelanguage.googleapis.com/*', required: false,
    maxTokensParam: 'max_tokens', streamUsage: true,
    placeholder: 'AIza…', keyHelp: 'Create a key in Google AI Studio (aistudio.google.com).',
  }),
  openrouter: Object.freeze({
    id: 'openrouter', label: 'OpenRouter', api: 'openai', baseUrl: 'https://openrouter.ai/api/v1', host: 'openrouter.ai',
    permission: 'https://openrouter.ai/*', required: false, maxTokensParam: 'max_tokens', streamUsage: true,
    placeholder: 'sk-or-…', keyHelp: 'Create a key on openrouter.ai (Settings, Keys). One key reaches many model vendors.',
  }),
});

/** LLM-13 Cloud provider ids in Settings order. */
export const CLOUD_PROVIDERS = Object.freeze(['groq', 'anthropic', 'openai', 'google', 'openrouter']);
/** LLM-13 Providers whose model ids carry a `<provider>:` prefix (every cloud provider but Groq). */
const PREFIXED = CLOUD_PROVIDERS.filter((p) => p !== 'groq');
const PREFIX_RE = new RegExp(`^(${PREFIXED.join('|')}):(.+)$`);

/**
 * LLM-13 Starting model lists for providers that have one (verify, SPEC A21). The others list their models after
 * the key is saved (Test key or Refresh model list).
 */
export const PROVIDER_DEFAULT_MODELS = Object.freeze({
  anthropic: Object.freeze(['anthropic:claude-opus-5-5', 'anthropic:claude-sonnet-5-5', 'anthropic:claude-haiku-5-5']),
});

/** LLM-13 The provider of a model id: 'local', one of CLOUD_PROVIDERS, or '' for an empty id. Bare ids are Groq's. */
export function providerOf(id) {
  const s = String(id || '').trim();
  if (!s) return '';
  if (s.toLowerCase().startsWith(LOCAL_PREFIX)) return 'local';
  const m = PREFIX_RE.exec(s);
  return m ? m[1] : 'groq';
}

/** LLM-13 The model name the provider's API takes (`anthropic:claude-x` gives `claude-x`; Groq ids are unchanged). */
export function providerModelName(id) {
  const s = String(id || '').trim();
  const m = PREFIX_RE.exec(s);
  if (m) return m[2];
  return s.toLowerCase().startsWith(LOCAL_PREFIX) ? s.slice(LOCAL_PREFIX.length) : s;
}

/** LLM-13 The model id for a provider's model name. Google's `models/` resource prefix is dropped. */
export function toModelId(provider, name) {
  let n = String(name || '').trim();
  if (provider === 'google') n = n.replace(/^models\//, '');
  return provider === 'groq' ? n : `${provider}:${n}`;
}

/** LLM-13 The provider record of a cloud provider id, or null. */
export function providerInfo(provider) {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, provider) ? PROVIDERS[provider] : null;
}

/** LLM-13 A short provider name for messages and labels ("Anthropic", "OpenAI", "Gemini"...). */
export function providerShort(provider) {
  const p = providerInfo(provider);
  return p ? p.short || p.label : provider === 'local' ? 'Ollama' : String(provider || '');
}

/**
 * LLM-12 / LLM-13 The base URL for a cloud provider. The development override (dev mode on, an http://localhost URL)
 * replaces every cloud provider's URL, so the E2E mock server answers them all.
 */
export function providerBaseUrl(provider, settings) {
  const o = devOverride(settings);
  if (o) return o;
  const p = providerInfo(provider);
  return p ? p.baseUrl : '';
}

/** LLM-12 The development base URL override, or '' when it does not apply. */
export function devOverride(settings) {
  const dev = settings && settings.dev;
  if (dev && dev.enabled && typeof dev.baseUrl === 'string' && /^http:\/\/localhost(:\d+)?(\/|$)/.test(dev.baseUrl)) {
    return dev.baseUrl.replace(/\/+$/, '');
  }
  return '';
}

/**
 * SEC-05 / LLM-13 The optional host permission a provider needs before its first request, or null: Groq's is
 * required, and with the development override every request goes to localhost (also required).
 */
export function hostPermissionFor(provider, settings) {
  const p = providerInfo(provider);
  if (!p || p.required || devOverride(settings)) return null;
  return p.permission;
}

/** LLM-13 The optional host permissions of every provider (the manifest lists exactly these; checked by a test). */
export function optionalProviderPermissions() {
  return CLOUD_PROVIDERS.map((p) => PROVIDERS[p]).filter((p) => !p.required).map((p) => p.permission);
}

/**
 * SEC-01 / LLM-13 Where a provider's key lives. Groq keeps the names it had before decision 65, so saved keys,
 * encrypted keys and the "Key rejected" state (decision 62) carry over.
 * @returns {{plain:string, enc:string, state:string}}
 */
export function keyStorageNames(provider) {
  if (provider === 'groq') return { plain: 'groqKey', enc: 'groqKeyEnc', state: 'keyState' };
  return { plain: `${provider}Key`, enc: `${provider}KeyEnc`, state: `${provider}KeyState` };
}

/** SEC-01 Is this storage name one of the key names (any provider)? The panel refreshes the key status on a change. */
export function isKeyStorageName(name) {
  return CLOUD_PROVIDERS.some((p) => Object.values(keyStorageNames(p)).includes(name));
}

/** LLM-13 The cloud providers a list of model ids uses (no duplicates; local models need no key). */
export function providersOf(models) {
  return [...new Set((models || []).map(providerOf).filter((p) => p && p !== 'local'))];
}

/**
 * LLM-10 / LLM-13 The providers whose key is missing for these models, in order.
 * @param {string[]} models
 * @param {Record<string, {saved?:boolean}>} keys key status per provider
 */
export function missingKeys(models, keys) {
  return providersOf(models).filter((p) => !(keys && keys[p] && keys[p].saved));
}

/**
 * LLM-10 / LLM-13 Why an operation with these models cannot start for lack of a key, or ''.
 * @param {string[]} models
 * @param {Record<string, {saved?:boolean}>} keys
 */
export function keyBlockText(models, keys) {
  const missing = missingKeys(models, keys);
  if (!missing.length) return '';
  const names = missing.map((p) => (providerInfo(p) ? providerInfo(p).label : p));
  return missing.length === 1 ? `Add your ${names[0]} API key in Settings first.` : `Add your API keys in Settings first: ${names.join(', ')}.`;
}

/**
 * LLM-02 / LLM-13 A provider's model list answer to the chat models Tracewright can use, as model ids, sorted.
 * - OpenAI lists every model it has (images, audio, embeddings...): only GPT, o-series and ChatGPT chat models stay.
 * - Google lists `models/<name>`: Gemini and Gemma text models stay.
 * - OpenRouter: models whose output includes text.
 * - Anthropic: every model it lists is a chat model.
 * @param {string} provider
 * @param {any} json
 * @returns {{id:string}[]}
 */
export function providerChatModels(provider, json) {
  const data = json && Array.isArray(json.data) ? json.data : [];
  const keep = {
    openai: (m) => /^(gpt-|o\d|chatgpt-)/i.test(m.id) && !/(audio|realtime|transcribe|tts|image|search|instruct|embedding|moderation|codex|computer-use|deep-research|dall-e|whisper|sora)/i.test(m.id),
    google: (m) => /^(models\/)?(gemini|gemma)/i.test(m.id) && !/(embedding|image|tts|live|native-audio|aqa|imagen|veo|robotics|computer-use)/i.test(m.id),
    openrouter: (m) => {
      const a = m.architecture || {};
      const out = Array.isArray(a.output_modalities) ? a.output_modalities : null;
      const inp = Array.isArray(a.input_modalities) ? a.input_modalities : null;
      return (!out || out.includes('text')) && (!inp || inp.includes('text'));
    },
    anthropic: (m) => !m.type || m.type === 'model',
  }[provider] || (() => true);
  const ids = data.filter((m) => m && typeof m.id === 'string' && m.id.trim() && keep(m)).map((m) => toModelId(provider, m.id));
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b)).map((id) => ({ id }));
}

/**
 * LLM-13 The models a provider offers in pickers: its refreshed list, else its starting list.
 * @param {string} provider
 * @param {{models?:{id:string}[]}|null|undefined} cache
 */
export function providerModels(provider, cache) {
  if (cache && Array.isArray(cache.models) && cache.models.length) return cache.models.map((m) => m.id);
  return (PROVIDER_DEFAULT_MODELS[provider] || []).slice();
}
