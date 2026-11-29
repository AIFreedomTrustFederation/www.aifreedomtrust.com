// AIFT Local Companion connector (browser side), protocol aift-companion/0.1.
// Talks to a native daemon on loopback that provisions the runtime and the
// Aetherion model. Contract: docs/aift-os/runtime-app-contracts.md §Companion.
// * Every request goes through the capability broker (ctx.fetch), which needs
//   your explicit grant and sets targetAddressSpace: 'loopback' (Chrome LNA).
// * Auth is a bearer token obtained by pairing (code shown on the device) or
//   pasted by you. No cookies, no API keys, no wildcard CORS assumed.
// * Status is reported only as the daemon states it, after validation.
export const COMPANION_BASE = 'http://127.0.0.1:8794';
export const PROTOCOL = 'aift-companion/0.1';
export const STATES = ['not-installed', 'installing', 'initializing', 'ready', 'stopped', 'error'];
const TOKEN = /^[A-Za-z0-9._~-]{32,512}$/;

async function timed(fetchImpl, url, init = {}, ms = 3000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetchImpl(url, { ...init, signal: ctl.signal, cache: 'no-store' }); } finally { clearTimeout(t); }
}
const auth = (token) => ({ authorization: `Bearer ${token}` });
async function json(res) { const t = await res.text(); try { return JSON.parse(t); } catch { throw new Error(`companion answered non-JSON (HTTP ${res.status})`); } }

export function validToken(t) { return typeof t === 'string' && TOKEN.test(t); }

// Validate a /status document. Anything unexpected becomes state 'error' with
// a reason — never 'ready'. 'ready' additionally requires inference.ready.
export function normalizeStatus(doc) {
  const bad = (reason) => ({ state: 'error', reason, model: null, runtime: null, inference: null, progress: null });
  if (!doc || typeof doc !== 'object') return bad('status is not an object');
  if (doc.protocol !== PROTOCOL) return bad(`unsupported protocol ${String(doc.protocol)}`);
  if (!STATES.includes(doc.state)) return bad(`unknown state ${String(doc.state)}`);
  const progress = typeof doc.progress === 'number' && doc.progress >= 0 && doc.progress <= 1 ? doc.progress : null;
  const model = doc.model && typeof doc.model === 'object' ? {
    id: String(doc.model.id || ''), sha256: /^[0-9a-f]{64}$/.test(doc.model.sha256 || '') ? doc.model.sha256 : null,
    sizeBytes: Number.isFinite(doc.model.sizeBytes) ? doc.model.sizeBytes : null, installed: doc.model.installed === true, verified: doc.model.verified === true,
  } : null;
  const inference = doc.inference && typeof doc.inference === 'object' ? { ready: doc.inference.ready === true, openaiCompatible: doc.inference.openaiCompatible === true } : null;
  const runtime = doc.runtime && typeof doc.runtime === 'object' ? { name: String(doc.runtime.name || ''), version: String(doc.runtime.version || '') } : null;
  let state = doc.state;
  let reason = typeof doc.message === 'string' ? doc.message.slice(0, 300) : '';
  if (state === 'ready' && !(inference?.ready && model?.installed)) { state = 'initializing'; reason = 'daemon said ready but inference or model is not ready yet'; }
  return { state, reason, model, runtime, inference, progress };
}

export function createCompanion(fetchImpl, base = COMPANION_BASE) {
  return {
    base,
    // Unauthenticated discovery. Returns {present:false, reason} or the hello doc.
    async discover() {
      try {
        const r = await timed(fetchImpl, `${base}/aift/v1/companion`);
        if (!r.ok) return { present: false, reason: `HTTP ${r.status}` };
        const d = await json(r);
        if (d.protocol !== PROTOCOL) return { present: false, reason: `unsupported protocol ${String(d.protocol)}` };
        return { present: true, name: String(d.name || 'AIFT companion'), version: String(d.version || ''), pairing: d.pairing === 'code' ? 'code' : 'token-only' };
      } catch (e) {
        if (e?.name === 'CapabilityError') return { present: false, reason: e.message, denied: true };
        return { present: false, reason: e?.name === 'AbortError' ? 'no answer within timeout' : 'not running, blocked by the browser, or this site is not in its origin allowlist' };
      }
    },
    async startPairing(clientName = 'AIFT-OS desktop') {
      const r = await timed(fetchImpl, `${base}/aift/v1/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client: clientName }) });
      const d = await json(r);
      if (!r.ok || typeof d.pairingId !== 'string') throw new Error(d.error || `pairing refused (HTTP ${r.status})`);
      return { pairingId: d.pairingId, expiresAt: d.expiresAt || null };
    },
    async confirmPairing(pairingId, code) {
      if (!/^[0-9]{6,8}$/.test(String(code))) throw new Error('the code is 6–8 digits');
      const r = await timed(fetchImpl, `${base}/aift/v1/pair/confirm`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pairingId, code: String(code) }) });
      const d = await json(r);
      if (!r.ok || !validToken(d.token)) throw new Error(d.error || `pairing failed (HTTP ${r.status})`);
      return { token: d.token, expiresAt: d.expiresAt || null, scopes: Array.isArray(d.scopes) ? d.scopes : [] };
    },
    async status(token) {
      const r = await timed(fetchImpl, `${base}/aift/v1/status`, { headers: auth(token) });
      if (r.status === 401 || r.status === 403) return { state: 'unauthorized', reason: 'token rejected — pair again' };
      if (!r.ok) return { state: 'error', reason: `HTTP ${r.status}` };
      return normalizeStatus(await json(r));
    },
    async chat(token, model, messages, ms = 120000) {
      const r = await timed(fetchImpl, `${base}/aift/v1/chat/completions`, { method: 'POST', headers: { ...auth(token), 'content-type': 'application/json' }, body: JSON.stringify({ model: model || 'aetherion', messages, stream: false }) }, ms);
      if (!r.ok) throw new Error(`companion answered HTTP ${r.status}`);
      const j = await json(r);
      const text = j?.choices?.[0]?.message?.content;
      if (typeof text !== 'string') throw new Error('companion returned no message');
      return { text, model: j.model || model || 'unknown' };
    },
    async unpair(token) {
      try { await timed(fetchImpl, `${base}/aift/v1/pair`, { method: 'DELETE', headers: auth(token) }); } catch { /* best effort; token is forgotten locally anyway */ }
    },
  };
}
