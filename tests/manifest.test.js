import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_NAME, CONTENT_FILES } from '../shared/constants.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'));

test('CON-01 Manifest V3, minimum Chrome 116, module service worker', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.minimum_chrome_version, '116');
  assert.equal(manifest.background.type, 'module');
  assert.equal(manifest.name, APP_NAME, 'manifest name matches APP_NAME');
});

test('SEC-05 LLM-10 LLM-13 exact permission list and narrow host permissions', () => {
  assert.deepEqual([...manifest.permissions].sort(), ['activeTab', 'scripting', 'sidePanel', 'storage', 'tabs', 'unlimitedStorage', 'webRequest']);
  assert.deepEqual(manifest.host_permissions, [
    'https://api.groq.com/*', 'https://*.force.com/*', 'https://*.salesforce.com/*', 'https://*.salesforce-setup.com/*',
    'https://*.visualforce.com/*', 'https://*.site.com/*', 'http://localhost/*', 'http://127.0.0.1/*',
  ]);
  // LLM-10 / owner decision 50: the IPv6 loopback for a local model is optional, asked for only when the user enters it.
  // LLM-13 / decision 65: each added cloud provider's host is optional, asked for when its key is saved.
  assert.deepEqual(manifest.optional_host_permissions, [
    '<all_urls>', 'http://[::1]/*', 'https://api.anthropic.com/*', 'https://api.openai.com/*',
    'https://generativelanguage.googleapis.com/*', 'https://openrouter.ai/*',
  ]);
});

test('REC-02 content scripts run in every frame, in the order the worker injects them', () => {
  const cs = manifest.content_scripts[0];
  assert.equal(cs.all_frames, true);
  assert.equal(cs.match_origin_as_fallback, true);
  assert.deepEqual(cs.js, CONTENT_FILES);
  for (const f of CONTENT_FILES) assert.ok(statSync(path.join(root, f)).isFile(), f);
});

test('REC-05 assert mode has a rebindable command with the suggested key Alt+Shift+A', () => {
  assert.deepEqual(manifest.commands['toggle-assert'].suggested_key, { default: 'Alt+Shift+A' });
  assert.ok(manifest.commands['toggle-assert'].description);
});

test('CON-02 / CON-04 no eval, new Function, remote scripts or npm imports in extension code', () => {
  const dirs = ['background', 'content', 'shared', 'sidepanel'];
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|html)$/.test(e.name)) files.push(p);
    }
  };
  dirs.forEach((d) => walk(path.join(root, d)));
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /\beval\s*\(/, f);
    assert.doesNotMatch(src, /new\s+Function\s*\(/, f);
    assert.doesNotMatch(src, /<script[^>]+src=["']https?:/, f);
    // Statements only: prompt text may quote imports of the generated scripts (AUTO-01 conventions).
    assert.doesNotMatch(src, /^\s*(?:import|export)\b[^\n]*\bfrom\s+['"](?![./])/m, `${f} imports a bare module specifier`);
    assert.doesNotMatch(src, /^\s*import\s+['"](?![./])/m, `${f} imports a bare module specifier`);
    assert.doesNotMatch(src, /\bimport\s*\(\s*['"](?![./])/, `${f} imports a bare module specifier`);
  }
});

test('SEC-07 / CON-05 LLM-10 LLM-13 extension code calls no hosts other than the model providers and this computer', () => {
  const hosts = new Set();
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) {
        for (const m of readFileSync(p, 'utf8').matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) hosts.add(m[1].toLowerCase().replace(/\.+$/, ''));
      }
    }
  };
  ['background', 'content', 'shared', 'sidepanel'].forEach((d) => walk(path.join(root, d)));
  // localhost and 127.0.0.1: fixtures, LLM-12 and the LLM-10 local model (owner decision 50: loopback only).
  // LLM-13 / decision 65: the cloud model providers (each optional host permission is granted at runtime).
  const allowed = new Set(['api.groq.com', 'api.anthropic.com', 'api.openai.com', 'generativelanguage.googleapis.com', 'openrouter.ai', 'localhost', '127.0.0.1', 'x.force.com']);
  for (const h of hosts) assert.ok(allowed.has(h), `unexpected host in extension code: ${h}`);
});

test('CON-02 extension files are UTF-8 without noncharacters (Chrome refuses to load them otherwise)', () => {
  const walk = (d, out) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, out);
      else if (/\.(js|html|css|json)$/.test(e.name)) out.push(p);
    }
    return out;
  };
  const files = ['background', 'content', 'shared', 'sidepanel'].flatMap((d) => walk(path.join(root, d), []));
  files.push(path.join(root, 'manifest.json'));
  for (const f of files) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(f));
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      assert.ok(!((cp >= 0xfdd0 && cp <= 0xfdef) || (cp & 0xfffe) === 0xfffe), `${f} contains noncharacter U+${cp.toString(16)}`);
      assert.ok(cp >= 0x20 || cp === 0x09 || cp === 0x0a, `${f} contains control character U+${cp.toString(16)} (write it as an escape)`);
    }
  }
});

test('icons exist at 16, 32, 48 and 128 px', () => {
  for (const s of [16, 32, 48, 128]) {
    const buf = readFileSync(path.join(root, `icons/icon${s}.png`));
    assert.equal(buf.readUInt32BE(16), s);
    assert.equal(buf.readUInt32BE(20), s);
  }
});
