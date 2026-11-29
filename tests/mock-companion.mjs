// Reference mock of the AIFT local companion daemon (aift-companion/0.1) for
// tests and for the other worker to compare against. NOT a product daemon.
// * binds 127.0.0.1 only; exact-origin allowlist (no wildcard); Host check
//   against DNS rebinding; bearer tokens; one-time 6-digit pairing codes.
// Usage: AIFT_COMPANION_ORIGINS=http://127.0.0.1:4179 node tests/mock-companion.mjs [port] [codeFile]
import http from 'node:http';
import { randomBytes, randomInt, createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const port = Number(process.argv[2] || 8794);
const codeFile = process.argv[3] || null;
const allow = new Set((process.env.AIFT_COMPANION_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean));
const PROTOCOL = 'aift-companion/0.1';
const pairings = new Map(); const tokens = new Set(); let statusCalls = 0;
const hash = (t) => createHash('sha256').update(t).digest('hex');
http.createServer((req, res) => {
  const origin = req.headers.origin || '';
  const host = (req.headers.host || '').toLowerCase();
  const send = (code, obj, extra = {}) => res.writeHead(code, { 'content-type': 'application/json', vary: 'Origin', ...extra }).end(obj == null ? '' : JSON.stringify(obj));
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(421, { error: 'host not allowed' });
  if (origin && !allow.has(origin)) return send(403, { error: 'origin not allowed' });
  const cors = origin ? { 'access-control-allow-origin': origin } : {};
  if (req.method === 'OPTIONS') return send(204, null, { ...cors, 'access-control-allow-methods': 'GET, POST, DELETE', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-private-network': 'true', 'access-control-max-age': '600' });
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > 65536) req.destroy(); });
  req.on('end', () => {
    const url = new URL(req.url, `http://${host}`).pathname;
    const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
    const authed = tokens.has(hash(bearer));
    if (url === '/aift/v1/companion' && req.method === 'GET') return send(200, { protocol: PROTOCOL, name: 'aift-companion (mock)', version: '0.1.0-mock', pairing: 'code' }, cors);
    if (url === '/aift/v1/pair' && req.method === 'POST') {
      const id = randomBytes(12).toString('hex'); const code = String(randomInt(0, 1e6)).padStart(6, '0');
      pairings.set(id, { code, origin, exp: Date.now() + 120000, tries: 0 });
      console.log(`PAIRING CODE for ${origin}: ${code}`); if (codeFile) writeFileSync(codeFile, code);
      return send(200, { pairingId: id, expiresAt: new Date(Date.now() + 120000).toISOString() }, cors);
    }
    if (url === '/aift/v1/pair/confirm' && req.method === 'POST') {
      let j = {}; try { j = JSON.parse(body); } catch { /* */ }
      const p = pairings.get(j.pairingId);
      if (!p || p.exp < Date.now() || p.origin !== origin || ++p.tries > 5) { pairings.delete(j.pairingId); return send(403, { error: 'pairing expired or invalid' }, cors); }
      if (p.code !== String(j.code)) return send(403, { error: 'wrong code' }, cors);
      pairings.delete(j.pairingId);
      const token = randomBytes(32).toString('base64url'); tokens.add(hash(token));
      return send(200, { token, expiresAt: new Date(Date.now() + 30 * 864e5).toISOString(), scopes: ['status', 'chat'] }, cors);
    }
    if (url === '/aift/v1/pair' && req.method === 'DELETE') { tokens.delete(hash(bearer)); return send(204, null, cors); }
    if (!authed) return send(401, { error: 'unauthorized' }, cors);
    if (url === '/aift/v1/status') {
      statusCalls += 1;
      const ready = statusCalls > 1;
      return send(200, { protocol: PROTOCOL, state: ready ? 'ready' : 'installing', progress: ready ? 1 : 0.5, message: ready ? '' : 'downloading model (mock)',
        runtime: { name: 'llama.cpp', version: 'mock' }, model: { id: 'aetherion-mock', sha256: 'a'.repeat(64), sizeBytes: 1, installed: ready, verified: ready },
        inference: { ready, openaiCompatible: true }, updatedAt: new Date().toISOString() }, cors);
    }
    if (url === '/aift/v1/chat/completions' && req.method === 'POST') return send(200, { model: 'aetherion-mock', choices: [{ message: { role: 'assistant', content: 'Mock companion reply (not a model).' } }] }, cors);
    return send(404, { error: 'not found' }, cors);
  });
}).listen(port, '127.0.0.1', () => console.log(`mock companion on http://127.0.0.1:${port} allow=${[...allow].join(',') || '(none)'}`));
