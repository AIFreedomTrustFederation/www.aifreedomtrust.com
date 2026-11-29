// Minimal static server that applies Cloudflare Pages-style _headers rules
// (exact paths and trailing /* splats), so CSP is exercised in local tests.
// Usage: node tests/serve-with-headers.mjs <root> <port>
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
const [root = '_site', port = '4179'] = process.argv.slice(2);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.md': 'text/markdown; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.xml': 'application/xml', '.txt': 'text/plain' };
const rules = [];
try {
  let cur = null;
  for (const raw of (await readFile(path.join(root, '_headers'), 'utf8')).split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) { cur = { pattern: raw.trim(), headers: [] }; rules.push(cur); } else if (cur) { const i = raw.indexOf(':'); cur.headers.push([raw.slice(0, i).trim(), raw.slice(i + 1).trim()]); }
  }
} catch { /* no _headers */ }
const match = (p, url) => (p.endsWith('/*') ? url.startsWith(p.slice(0, -1)) || url === p.slice(0, -2) : url === p);
http.createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = path.join(root, url);
  if (!path.resolve(file).startsWith(path.resolve(root))) { res.writeHead(403).end(); return; }
  try { if ((await stat(file)).isDirectory()) { if (!url.endsWith('/')) { res.writeHead(301, { location: url + '/' }).end(); return; } file = path.join(file, 'index.html'); } } catch { /* 404 below */ }
  try {
    const body = await readFile(file);
    const headers = { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' };
    for (const r of rules) if (match(r.pattern, url)) for (const [k, v] of r.headers) headers[k.toLowerCase()] = v;
    res.writeHead(200, headers).end(body);
  } catch { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); }
}).listen(Number(port), '127.0.0.1', () => console.log(`serving ${root} with _headers on http://127.0.0.1:${port}/`));
