// Aetherion local gateway connector (browser side), protocol aetherion-gateway/1.
// Matches AIFT-Runtime runtime/bootstrap/aetherion_bootstrap/gateway.py
// (PR #22) and docs/aetherion-bootstrap/SPEC.md §8. Contract summary:
// docs/aift-os/runtime-app-contracts.md §5.1.
// * The gateway on 127.0.0.1:8796 is the ONLY browser-facing endpoint. The
//   llama-server behind it (loopback port 18080) is key-protected and is never called.
// * Every request goes through the capability broker (ctx.fetch): your explicit
//   grant, manifest origin allowlist, targetAddressSpace 'loopback' (Chrome LNA).
// * Auth: a per-origin session token from the pairing-code flow, sent as
//   Authorization: Bearer. No cookies, no API keys.
// * State is reported exactly as the gateway reports it, after validation:
//   ready (healthy + accepted) | live (healthy, not accepted) | idle (model
//   deliberately unloaded to free memory; the gateway reloads and re-verifies it
//   on the next authorized model request) | offline.
//   Idle is a normal resting state, not an error and not offline.
export const GATEWAY_BASE = 'http://127.0.0.1:8796';
export const PROTOCOL = 'aetherion-gateway/1';
export const STATES = ['ready', 'live', 'idle', 'offline'];
export const EDITIONS = ['community', 'research', 'genesis'];
export const MAX_TOKENS = 512; // the gateway caps at its own limit (default 1024)
const TOKEN = /^[A-Za-z0-9_-]{32,512}$/;

// Error bodies are {"error": "<human text>", "code": "<code>"} (SPEC §8.8).
// We match on `code`, never on the text. Relayed llama-server errors on /v1/*
// carry no gateway code; those fall back to the HTTP status.
export const ERROR_CODES = {
  invalid_request: 'the gateway rejected the request body',
  invalid_generation_options: 'the gateway rejected the generation options (max_tokens / stream)',
  origin_required: 'pairing must come from a browser page (Origin header missing)',
  unauthorized: 'the gateway does not accept this browser\'s token — pair again',
  origin_not_allowed: 'this site is not in the gateway\'s origin allowlist',
  pairing_failed: 'pairing failed — wrong, expired or already-used code (5 attempts, 2 minutes)',
  not_found: 'the gateway does not have that endpoint (version mismatch?)',
  host_not_allowed: 'the gateway rejected the Host header (DNS-rebinding protection)',
  pairing_rate_limited: 'pairing is temporarily limited — wait a few seconds and try again',
  runtime_offline: 'the gateway is running but the Aetherion runtime is offline',
  insufficient_resources: 'the device does not have enough free memory to load the model right now — close some apps and try again',
  runtime_timeout: 'the Aetherion runtime did not respond in time',
};
export class GatewayError extends Error {
  constructor(status, code, detail = '') {
    const known = Object.hasOwn(ERROR_CODES, code) ? code : null;
    const c = known || (status ? `http_${status}` : 'unexpected');
    super(known ? ERROR_CODES[known] : `the gateway answered HTTP ${status}${detail ? ` (${detail})` : ''}`);
    this.name = 'GatewayError'; this.status = status; this.code = c;
  }
}

export function validToken(t) { return typeof t === 'string' && TOKEN.test(t); }

async function timed(fetchImpl, url, init = {}, ms = 3000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetchImpl(url, { ...init, signal: ctl.signal, cache: 'no-store' }); } finally { clearTimeout(t); }
}
const bearer = (token) => (validToken(token) ? { authorization: `Bearer ${token}` } : {});
async function readJson(res) {
  const t = await res.text();
  try { return JSON.parse(t); } catch { throw new GatewayError(res.status, null, 'non-JSON answer'); }
}
// Build an error from a non-2xx response: prefer the gateway's `code`; if the
// body has none (relayed llama-server error), use the HTTP status.
async function fail(res) {
  let code = null; let detail = '';
  try {
    const j = JSON.parse(await res.text());
    if (typeof j?.code === 'string') code = j.code;
    else if (typeof j?.error?.message === 'string') detail = j.error.message.slice(0, 120);
  } catch { /* not JSON */ }
  return new GatewayError(res.status, code, detail); // unknown/absent code → http_<status>
}

// Validate a /aetherion/v1/status document. Never over-claims:
// 'ready' requires health === true AND accepted === true; 'live' requires health.
export function normalizeStatus(doc) {
  const bad = (reason) => ({ state: 'error', reason, edition: null, authorized: false, version: '' });
  if (!doc || typeof doc !== 'object') return bad('status is not an object');
  if (doc.protocol !== PROTOCOL) return bad(`unsupported protocol ${String(doc.protocol)}`);
  if (!STATES.includes(doc.state)) return bad(`unknown state ${String(doc.state)}`);
  const health = doc.health === true; const accepted = doc.accepted === true;
  let state = doc.state; let reason = '';
  if (state === 'ready' && !(health && accepted)) { state = health ? 'live' : 'offline'; reason = 'gateway said ready without health and acceptance'; }
  if (state === 'live' && !health) { state = 'offline'; reason = 'gateway said live without health'; }
  if (state === 'live' && !reason) reason = 'runtime is healthy but startup acceptance (verified model + self-test) has not passed';
  // Idle: upstream health is expected to be false (llama-server is stopped on
  // purpose). Reported as idle regardless of health; acceptance is re-proven on reload.
  if (state === 'idle') reason = 'model unloaded to save memory — it reloads automatically (and is re-verified) on your next message';
  if (state === 'offline' && !reason) reason = 'gateway is running; the Aetherion runtime is not answering';
  return {
    state, reason, health, accepted,
    edition: EDITIONS.includes(doc.edition) ? doc.edition : null,
    authorized: doc.authorized === true,
    version: typeof doc.version === 'string' ? doc.version.slice(0, 40) : '',
    pairing: doc.pairing === 'code-confirmation' ? 'code-confirmation' : null,
  };
}

// Parse an OpenAI-style SSE buffer. Returns {tokens:[...], rest, done}.
export function parseSse(buffer) {
  const tokens = []; let done = false;
  const parts = buffer.split(/\r?\n/);
  const rest = parts.pop();
  for (const line of parts) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (data === '[DONE]') { done = true; continue; }
    try {
      const j = JSON.parse(data);
      const piece = j?.choices?.[0]?.delta?.content ?? j?.choices?.[0]?.text;
      if (typeof piece === 'string' && piece) tokens.push(piece);
    } catch { /* ignore keep-alives / partial */ }
  }
  return { tokens, rest, done };
}

const OS_AUTOMATION_PROTOCOL = 'aift-os-automation/1';
const OS_STATES = ['observed', 'not_configured', 'invalid_configuration', 'unavailable', 'invalid_response'];
const OS_JOBS = ['queued', 'retry', 'running', 'done', 'dead'];
const osUnavailable = (state) => ({ state, identity_verified: false });

export function normalizeAutomationStatus(doc) {
  const a = doc?.automation;
  if (doc?.protocol !== OS_AUTOMATION_PROTOCOL || !a || a.identity_verified !== false || !OS_STATES.includes(a.state)) return osUnavailable('invalid_response');
  if (a.state !== 'observed') return osUnavailable(a.state);
  if (typeof a.paused !== 'boolean' || !a.jobs || typeof a.jobs !== 'object' || Array.isArray(a.jobs)) return osUnavailable('invalid_response');
  if (Object.entries(a.jobs).some(([k, n]) => !OS_JOBS.includes(k) || !Number.isSafeInteger(n) || n < 0)) return osUnavailable('invalid_response');
  if (a.last_scheduled != null && (!Number.isFinite(a.last_scheduled) || a.last_scheduled < 0 || a.last_scheduled > Number.MAX_SAFE_INTEGER)) return osUnavailable('invalid_response');
  return { state: 'observed', identity_verified: false, paused: a.paused, jobs: Object.fromEntries(OS_JOBS.map(k => [k, a.jobs[k] ?? 0])) };
}

export function automationSummary(a) {
  if (!a) return 'Not checked in this session';
  if (a.state !== 'observed') return 'Worker observation: ' + a.state.replaceAll('_', ' ');
  return 'Worker observed · ' + (a.paused ? 'paused' : 'not paused') + ' · ' + a.jobs.queued + ' queued · ' + a.jobs.running + ' running · ' + a.jobs.retry + ' retry · ' + a.jobs.done + ' done · ' + a.jobs.dead + ' dead · App identity not verified';
}

async function readOsStatus(fetchImpl, base, token) {
  if (!validToken(token)) return osUnavailable('not_paired');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 5000);
  let reader;
  try {
    const r = await fetchImpl(base + '/aetherion/v1/os/automation', {
      method: 'GET', headers: bearer(token), cache: 'no-store', signal: ctl.signal,
    });
    if (!r.ok) return osUnavailable(r.status === 404 ? 'disabled_or_unsupported' : r.status === 401 ? 'not_paired' : r.status === 403 ? 'origin_not_allowed' : 'unavailable');
    reader = r.body?.getReader();
    if (!reader) return osUnavailable('invalid_response');
    const dec = new TextDecoder('utf-8', { fatal: true });
    let size = 0, body = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16384) return osUnavailable('invalid_response');
      body += dec.decode(value, { stream: true });
    }
    body += dec.decode();
    try { return normalizeAutomationStatus(JSON.parse(body)); } catch { return osUnavailable('invalid_response'); }
  } catch { return osUnavailable('unavailable'); }
  finally {
    clearTimeout(timer);
    if (reader) reader.cancel().catch(() => {});
    ctl.abort();
  }
}

export function createGateway(fetchImpl, base = GATEWAY_BASE) {
  return {
    base,
    // Explicit user action only, using the existing paired origin and broker.
    automationStatus(token) { return readOsStatus(fetchImpl, base, token); },
    // Unauthenticated (token optional, to learn whether it is still accepted).
    async status(token) {
      try {
        const r = await timed(fetchImpl, `${base}/aetherion/v1/status`, { headers: bearer(token) });
        if (!r.ok) { const e = await fail(r); return { state: 'unreachable', reason: e.message, code: e.code, status: r.status }; }
        // (403 origin_not_allowed has no CORS headers, so a browser sees a TypeError instead.)
        return normalizeStatus(await readJson(r));
      } catch (e) {
        if (e?.name === 'CapabilityError') return { state: 'not-permitted', reason: e.message };
        if (e?.name === 'GatewayError') return { state: 'error', reason: e.message };
        return { state: 'unreachable', reason: e?.name === 'AbortError' ? 'no answer within timeout' : 'not running, blocked by the browser, or this site is not in the gateway\'s origin allowlist' };
      }
    },
    async startPairing() {
      const r = await timed(fetchImpl, `${base}/aetherion/v1/pair/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      if (!r.ok) throw await fail(r);
      const d = await readJson(r);
      if (typeof d.pairing_id !== 'string') throw new GatewayError(r.status, null, 'no pairing_id');
      return { pairingId: d.pairing_id, expiresIn: Number.isFinite(d.expires_in) ? d.expires_in : 120 };
    },
    async completePairing(pairingId, code) {
      if (!/^[0-9]{6}$/.test(String(code))) throw new Error('the code is exactly 6 digits');
      const r = await timed(fetchImpl, `${base}/aetherion/v1/pair/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pairing_id: pairingId, code: String(code) }) });
      if (!r.ok) throw await fail(r);
      const d = await readJson(r);
      if (!validToken(d.token)) throw new GatewayError(r.status, null, 'no valid token');
      return { token: d.token, expiresIn: Number.isFinite(d.expires_in) ? d.expires_in : null };
    },
    async models(token) {
      const r = await timed(fetchImpl, `${base}/v1/models`, { headers: bearer(token) }, 5000);
      if (!r.ok) throw await fail(r);
      const j = await readJson(r);
      return (j.data || j.models || []).map((x) => x.id || x.name || x.model).filter((x) => typeof x === 'string');
    },
    // Streaming chat. onToken(piece) is called as chunks arrive. Abort `signal`
    // (Stop) closes the connection; resolves with {text, stopped}.
    async chatStream(token, model, messages, { signal, onToken = () => {}, maxTokens = MAX_TOKENS, firstTokenMs = 300000 } = {}) {
      const ctl = new AbortController();
      let reader = null;
      const abort = () => { ctl.abort(); reader?.cancel().catch(() => {}); };
      signal?.addEventListener('abort', abort, { once: true });
      let timer = setTimeout(abort, firstTokenMs);
      let text = '';
      try {
        const r = await fetchImpl(`${base}/v1/chat/completions`, {
          method: 'POST', cache: 'no-store', signal: ctl.signal,
          headers: { ...bearer(token), 'content-type': 'application/json', accept: 'text/event-stream' },
          body: JSON.stringify({ model: model || 'aetherion', messages, stream: true, max_tokens: maxTokens }),
        });
        if (!r.ok) throw await fail(r);
        clearTimeout(timer); timer = null;
        if (!r.body?.getReader) { // non-streaming fallback
          const j = await readJson(r); text = j?.choices?.[0]?.message?.content || ''; if (text) onToken(text);
          return { text, stopped: false, interrupted: false };
        }
        reader = r.body.getReader(); if (signal?.aborted) abort();
        const dec = new TextDecoder(); let buf = ''; let sawDone = false;
        for (;;) {
          const { value, done } = await reader.read();
          if (done || signal?.aborted) break;
          buf += dec.decode(value, { stream: true });
          const p = parseSse(buf); buf = p.rest;
          for (const t of p.tokens) { text += t; onToken(t); }
          if (p.done) { sawDone = true; reader.cancel().catch(() => {}); break; }
        }
        const stopped = Boolean(signal?.aborted);
        // A stream that ends without data: [DONE] was truncated by the gateway (time
        // budget / idle limit) and must be shown as interrupted, not complete (§8.7).
        return { text, stopped, interrupted: !stopped && !sawDone };
      } catch (e) {
        if (signal?.aborted) return { text, stopped: true, interrupted: false };
        if (e?.name === 'TypeError' && text) return { text, stopped: false, interrupted: true };
        if (e?.name === 'AbortError') throw new GatewayError(504, 'runtime_timeout');
        throw e;
      } finally { if (timer) clearTimeout(timer); signal?.removeEventListener('abort', abort); }
    },
    async unpair(token) {
      try { await timed(fetchImpl, `${base}/aetherion/v1/pair`, { method: 'DELETE', headers: bearer(token) }); } catch { /* token is forgotten locally anyway */ }
    },
  };
}
