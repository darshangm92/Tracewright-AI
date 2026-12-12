// TEST-02 fixture server: the app on PORT (default 4310) and a second origin on PORT+1 for the cross-origin iframe.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pagesDir = path.join(root, 'test-pages');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

async function serveFile(res, file) {
  const resolved = path.resolve(pagesDir, file);
  if (!resolved.startsWith(pagesDir + path.sep)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(resolved);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(resolved)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
}

function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (p === '/api/fail') {
    res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"error":"fixture failure"}');
    return;
  }
  if (p.startsWith('/test-pages/')) return serveFile(res, p.slice('/test-pages/'.length));
  if (p === '/' || p === '/index.html') return serveFile(res, 'index.html');
  if (p === '/login') return serveFile(res, 'login.html');
  // SF-06: the CPQ-like line editor, served at a Visualforce-like path inside the cross-origin frame.
  if (p.toLowerCase() === '/apex/sbqq__sb' && url.searchParams.get('frame') === '1') return serveFile(res, 'line-editor.html');
  // SF-06: the same editor with the real org's nested shadow roots (2026-12-12), at the page name after the redirect.
  if (p.toLowerCase() === '/apex/sb' && url.searchParams.get('frame') === '1') return serveFile(res, 'line-editor-sb.html');
  if (p.startsWith('/lightning/') || p.startsWith('/apex/') || p.startsWith('/errors')) return serveFile(res, 'app.html');
  res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
}

/**
 * Start both fixture servers.
 * @param {number} [port]
 * @returns {Promise<{close:()=>Promise<void>, port:number}>}
 */
export async function startFixtureServers(port = Number(process.env.FIXTURE_PORT) || 4310) {
  const a = http.createServer(handler);
  const b = http.createServer(handler);
  await new Promise((r) => a.listen(port, '127.0.0.1', r));
  await new Promise((r) => b.listen(port + 1, '127.0.0.1', r));
  return {
    port,
    close: () => Promise.all([new Promise((r) => a.close(r)), new Promise((r) => b.close(r))]).then(() => {}),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const s = await startFixtureServers();
  console.log(`Fixtures: http://localhost:${s.port}/  (second origin: http://127.0.0.1:${s.port + 1}/)`);
}
