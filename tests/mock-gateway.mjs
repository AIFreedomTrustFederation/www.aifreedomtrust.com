// Test emulator of the AIFT-Runtime Aetherion gateway (aetherion-gateway/1),
// written to match SPEC §8 (AIFT-Runtime #21 branch @ 2445bb5) and
// runtime/bootstrap/aetherion_bootstrap/gateway.py (PR #22 @ 6d0e49d).
// Every error body is {error, code}. NOT a product and runs no model.
// * binds 127.0.0.1 only; Host must be 127.0.0.1:<port>|localhost:<port> (421)
// * exact-origin allowlist; unknown Origin → 403 without CORS headers
// * pair/start (429 + Retry-After when repeated within 2 s) → 6-digit code
//   printed here and written to codeFile; pair/complete → origin-bound token
// * GET /aetherion/v1/status: state sequence offline → live → ready (one step
//   per status call after the first pairing), edition from AIFT_GATEWAY_EDITION
// * /v1/models and /v1/chat/completions need a bearer token (401); body rules
//   (one Content-Length, JSON object, int max_tokens, bool stream → 400)
// * streaming SSE; prompts containing "long" stream slowly (for Stop tests)
// * idle unload (opt-in, mirrors gateway.py GatewayState.maybe_unload/runtime_acquire):
//   AIFT_GATEWAY_IDLE_MS=<ms> → after reaching ready and <ms> without a model
//   request, status reports state "idle" (health false, model unloaded); the next
//   /v1/* request reloads it. AIFT_GATEWAY_RELOAD_FAIL=1 → that reload is refused
//   with 503 insufficient_resources (the gateway stays idle).
// Usage: AIFT_GATEWAY_ORIGINS=http://127.0.0.1:4179 node tests/mock-gateway.mjs [port] [codeFile]
import http from 'node:http';
import { randomBytes, randomInt, createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const port = Number(process.argv[2] || 8796);
const codeFile = process.argv[3] || null;
// built-in production origins are always allowed; extra exact origins are added (no wildcards)
const allow = new Set(['https://aifreedomtrust.com', 'https://www.aifreedomtrust.com', ...(process.env.AIFT_GATEWAY_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)]);
for (const o of allow) if (o.includes('*') || o.endsWith('/')) throw new Error(`origin not allowed in allowlist: ${o}`);
for (const o of allow) if (o === '*' || !/^(https:\/\/|http:\/\/127\.0\.0\.1|http:\/\/localhost)/.test(o)) throw new Error(`origin not allowed in allowlist: ${o}`);
const edition = process.env.AIFT_GATEWAY_EDITION || 'community';
const SEQ = ['offline', 'live', 'ready'];
const pending = new Map(); const sessions = new Map(); const lastPair = new Map();
let paired = false; let step = 0;
const idleMs = Number(process.env.AIFT_GATEWAY_IDLE_MS || 0);
const reloadFail = process.env.AIFT_GATEWAY_RELOAD_FAIL === '1';
let lastActivity = Date.now(); let loads = 0; let inflight = 0;
const isIdle = () => idleMs > 0 && step >= 3 && inflight === 0 && Date.now() - lastActivity >= idleMs;
// runtime_acquire: reload an unloaded model or refuse; true when the request may proceed
const acquire = () => { if (isIdle()) { if (reloadFail) return false; loads += 1; } lastActivity = Date.now(); return true; };
const h = (t) => createHash('sha256').update(t).digest('hex');
const authorized = (tok, origin) => { if (!tok) return false; const s = sessions.get(h(tok)); return Boolean(s && s.expires > Date.now() && s.origin === origin); };
http.createServer((req, res) => {
  const origin = req.headers.origin;
  const cors = origin && allow.has(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {};
  const send = (code, obj, extra = {}) => { const b = obj == null ? '' : JSON.stringify(obj); res.writeHead(code, { ...cors, 'content-type': 'application/json', 'content-length': Buffer.byteLength(b), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra }).end(b); };
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host || '')) { res.shouldKeepAlive = false; return send(421, { error: 'host not allowed', code: 'host_not_allowed' }); }
  if (origin !== undefined && !allow.has(origin)) return send(403, { error: 'origin not allowed', code: 'origin_not_allowed' });
  const tok = (req.headers.authorization || '').startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : null;
  if (req.method === 'OPTIONS') {
    const extra = origin ? { 'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS', 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-max-age': '600', ...(String(req.headers['access-control-request-private-network']).toLowerCase() === 'true' ? { 'access-control-allow-private-network': 'true' } : {}) } : {};
    res.writeHead(204, { ...cors, ...extra, 'content-length': '0' }).end(); return;
  }
  const url = req.url;
  // Test fixture only; never claims an authenticated App or real worker.
  if (req.method === 'GET' && url === '/aetherion/v1/os/automation') {
    if (!authorized(tok, origin)) return send(401, { error: 'unauthorized', code: 'unauthorized' });
    return send(200, { protocol: 'aift-os-automation/1', automation: {
      state: 'observed', identity_verified: false, paused: false, jobs: {queued: 3},
    }});
  }
  if (req.method === 'GET' && url === '/aetherion/v1/status') {
    if (isIdle()) return send(200, { service: 'aetherion-gateway', protocol: 'aetherion-gateway/1', version: '0.1.0-mock', state: 'idle', health: false, accepted: true, edition, authorized: authorized(tok, origin), pairing: 'code-confirmation', mock_loads: loads });
    const st = SEQ[Math.min(step, 2)]; if (paired) step += 1;
    if (st === 'ready' && step === 3) lastActivity = Date.now(); // first ready: the model was just loaded
    return send(200, { service: 'aetherion-gateway', protocol: 'aetherion-gateway/1', version: '0.1.0-mock', state: st, health: st !== 'offline', accepted: st === 'ready', edition, authorized: authorized(tok, origin), pairing: 'code-confirmation', mock_loads: loads });
  }
  if (req.method === 'DELETE') {
    if (url !== '/aetherion/v1/pair') return send(404, { error: 'not found', code: 'not_found' });
    const s = tok && sessions.get(h(tok));
    if (!s || s.origin !== origin) return send(401, { error: 'unauthorized', code: 'unauthorized' });
    sessions.delete(h(tok)); res.writeHead(204, { ...cors, 'cache-control': 'no-store' }).end(); return;
  }
  let raw = Buffer.alloc(0);
  req.on('data', (c) => { raw = Buffer.concat([raw, c]); if (raw.length > 1048576) req.destroy(); });
  req.on('end', () => {
    if (req.method === 'GET') {
      if (url !== '/v1/models') return send(404, { error: 'not found', code: 'not_found' });
      if (!authorized(tok, origin)) return send(401, { error: 'unauthorized', code: 'unauthorized' }, { 'www-authenticate': 'Bearer' });
      if (!acquire()) return send(503, { error: 'aetherion runtime could not be loaded: not enough RAM headroom', code: 'insufficient_resources' });
      return send(200, { object: 'list', data: [{ id: 'aetherion', object: 'model' }] });
    }
    if (req.method !== 'POST') return send(404, { error: 'not found', code: 'not_found' });
    let body;
    try {
      if (req.headers['transfer-encoding'] || req.headers['content-length'] === undefined) throw new Error('length');
      body = JSON.parse(raw.length ? raw.toString('utf8') : '{}');
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('object');
    } catch { return send(400, { error: 'invalid request body', code: 'invalid_request' }); }
    if (url === '/aetherion/v1/pair/start') {
      if (!origin) return send(400, { error: 'pairing is for browser origins', code: 'origin_required' });
      const now = Date.now();
      if (now - (lastPair.get(origin) || 0) < 2000) return send(429, { error: 'pairing temporarily limited', code: 'pairing_rate_limited' }, { 'retry-after': '2' });
      lastPair.set(origin, now);
      const id = randomBytes(12).toString('base64url'); const code = String(randomInt(0, 1e6)).padStart(6, '0');
      pending.set(id, { code, origin, expires: now + 120000, attempts: 0 });
      console.log(`[aetherion] Pairing request from ${origin}. Code: ${code} (valid 120s).`); if (codeFile) writeFileSync(codeFile, code);
      return send(200, { pairing_id: id, expires_in: 120 });
    }
    if (url === '/aetherion/v1/pair/complete') {
      const rec = pending.get(String(body.pairing_id || '')); const code = String(body.code || '');
      if (!rec || rec.origin !== (origin || '') || rec.expires < Date.now()) { pending.delete(String(body.pairing_id || '')); return send(403, { error: 'pairing failed', code: 'pairing_failed' }); }
      rec.attempts += 1;
      if (rec.attempts > 5) { pending.delete(String(body.pairing_id)); return send(403, { error: 'pairing failed', code: 'pairing_failed' }); }
      if (!/^[0-9]{6}$/.test(code) || code !== rec.code) return send(403, { error: 'pairing failed', code: 'pairing_failed' });
      pending.delete(String(body.pairing_id));
      const token = randomBytes(32).toString('base64url'); sessions.set(h(token), { origin, expires: Date.now() + 30 * 864e5 }); paired = true;
      return send(200, { token, expires_in: 2592000 });
    }
    if (url !== '/v1/chat/completions') return send(404, { error: 'not found', code: 'not_found' });
    if (!authorized(tok, origin)) return send(401, { error: 'unauthorized', code: 'unauthorized' }, { 'www-authenticate': 'Bearer' });
    if (!acquire()) return send(503, { error: 'aetherion runtime could not be loaded: not enough RAM headroom', code: 'insufficient_resources' });
    const mt = body.max_tokens ?? 1024;
    if (!Number.isInteger(mt) || mt <= 0 || typeof (body.stream ?? false) !== 'boolean') return send(400, { error: 'invalid generation options', code: 'invalid_generation_options' });
    const last = String(body.messages?.at?.(-1)?.content || '');
    const words = /long/.test(last) ? Array.from({ length: 200 }, (_, i) => ` word${i}`) : ['Mock', ' gateway', ' reply', ' (not', ' a', ' model).'];
    if (!body.stream) return send(200, { model: 'mock', choices: [{ message: { role: 'assistant', content: words.join('') } }] });
    res.writeHead(200, { ...cors, 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'close' });
    let i = 0; let closed = false; inflight += 1;
    res.on('close', () => { closed = true; inflight -= 1; lastActivity = Date.now(); });
    const tick = () => {
      if (closed) return;
      if (i >= words.length) { lastActivity = Date.now(); res.end('data: [DONE]\n\n'); return; }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: words[i++] } }] })}\n\n`);
      setTimeout(tick, /long/.test(last) ? 150 : 40);
    };
    tick();
  });
}).listen(port, '127.0.0.1', () => console.log(`mock aetherion gateway on http://127.0.0.1:${port} allow=${[...allow].join(',') || '(none)'} edition=${edition}`));
