// Aetherion helpers: browser loopback permission, the LEGACY direct client and
// the deterministic fallback. The hosted desktop never calls an external AI
// service. Primary path: the Aetherion gateway on 127.0.0.1:8796
// (os/js/gateway.mjs). Kept as compat paths until their replacement passes
// physical acceptance (owner condition t41u): the AIFT companion on 8794
// (os/js/companion.mjs) and a direct llama.cpp-compatible server on 8080 (here).
// They are tried only when the 8796 gateway does not answer.
export const AETHERION_BASE = 'http://127.0.0.1:8080';
export const LEGACY_DIRECT_BASE = AETHERION_BASE;

async function timed(fetchImpl, url, init = {}, ms = 2500) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const t = ctl ? setTimeout(() => ctl.abort(), ms) : null;
  try { return await fetchImpl(url, { ...init, signal: ctl?.signal, cache: 'no-store' }); } finally { if (t) clearTimeout(t); }
}

// Browser permission for loopback requests (Chrome Local Network Access).
// Returns 'granted' | 'prompt' | 'denied' | 'unsupported'. Never throws.
export async function loopbackPermission(nav = globalThis.navigator) {
  try {
    const s = await nav.permissions.query({ name: 'loopback-network' });
    return s.state;
  } catch { return 'unsupported'; }
}

export async function probe(fetchImpl = globalThis.fetch, base = AETHERION_BASE, ms = 2500) {
  const at = new Date().toISOString();
  try {
    const h = await timed(fetchImpl, `${base}/health`, {}, ms);
    if (!h.ok) return { state: 'unreachable', at, reason: `/health answered HTTP ${h.status}` };
    let models = [];
    try {
      const m = await timed(fetchImpl, `${base}/v1/models`, {}, ms);
      if (m.ok) { const j = await m.json(); models = (j.data || j.models || []).map((x) => x.id || x.name || x.model).filter(Boolean); }
    } catch { /* models are optional */ }
    return { state: 'reachable', at, models };
  } catch (e) {
    if (e?.name === 'CapabilityError') return { state: 'not-permitted', at, reason: e.message };
    return { state: 'unreachable', at, reason: e?.name === 'AbortError' ? 'no answer within timeout' : 'connection refused, blocked by the browser (loopback permission), or this site is not in the server\'s --cors-origins' };
  }
}

export async function chat(fetchImpl, base, model, messages, ms = 60000) {
  const res = await timed(fetchImpl, `${base}/v1/chat/completions`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: model || 'aetherion', messages, stream: false }),
  }, ms);
  if (!res.ok) throw new Error(`local model answered HTTP ${res.status}`);
  const j = await res.json();
  const text = j?.choices?.[0]?.message?.content;
  if (typeof text !== 'string') throw new Error('local model returned no message');
  return { text, model: j.model || model || 'unknown' };
}

// Deterministic mode: answers only from facts the desktop holds. No inference.
export function deterministicReply(input, ctx) {
  const q = String(input || '').trim();
  const lower = q.toLowerCase();
  const apps = ctx.apps || [];
  const res = (text, actions = []) => ({ text, actions, mode: 'deterministic' });
  if (!q || lower === 'help' || lower === '?') {
    return res('Deterministic mode (no AI inference is running). Commands: "status", "apps", "open <app>", "search <words>", "health", "about".');
  }
  if (lower === 'about') return res('Aetherion is the Federation\'s native intelligence. In this browser it can use Aetherion on your own device through its local gateway (127.0.0.1:8796) after you allow it and pair this browser; older local setups (companion on 8794, model server on 8080) still work as fallbacks. Right now it is not connected, so I only answer from the registry, system status and the pinned Covenant Library.');
  if (lower === 'status') {
    const s = ctx.status || {};
    return res(`Registry: ${apps.length} apps (${Object.entries(s.byStatus || {}).map(([k, v]) => `${v} ${k}`).join(', ')}). Network: ${s.online ? 'online' : 'offline'}. Aetherion: ${s.aetherion || 'not probed'}. Last health run: ${s.health || 'not run yet'}.`);
  }
  if (lower === 'apps') {
    return res(apps.map((a) => `${a.name} — ${a.readiness.effective}`).join('\n'));
  }
  if (lower === 'health') return res('Opening Registry Health, which measures every entry point.', [{ type: 'open', appId: 'org.aift.system.health' }]);
  const open = lower.match(/^(open|launch|start)\s+(.+)$/);
  if (open) {
    const term = open[2];
    const app = apps.find((a) => a.name.toLowerCase() === term) || apps.find((a) => a.name.toLowerCase().includes(term));
    if (!app) return res(`No registered app matches "${term}".`);
    if (!app.readiness.launch) return res(`${app.name} is ${app.readiness.effective} and cannot be opened yet: ${app.statusReason}`);
    return res(`Opening ${app.name}.`, [{ type: 'open', appId: app.id }]);
  }
  const search = lower.match(/^(search|find)\s+(.+)$/);
  const term = search ? search[2] : lower;
  const hits = (ctx.searchLibrary ? ctx.searchLibrary(term) : []).slice(0, 5);
  const appHits = apps.filter((a) => (a.name + ' ' + a.description).toLowerCase().includes(term)).slice(0, 5);
  if (!hits.length && !appHits.length) {
    return res(`I can't answer free-form questions without a local model, and nothing in the registry or pinned library matches "${q}". Try "help".`);
  }
  const lines = [];
  if (appHits.length) lines.push('Apps: ' + appHits.map((a) => a.name).join(', '));
  if (hits.length) lines.push('Library documents mentioning it: ' + hits.map((h) => h.title).join('; '));
  return res(`No AI inference is running, so this is a keyword match, not an answer.\n${lines.join('\n')}`,
    hits.map((h) => ({ type: 'doc', docId: h.id, title: h.title })));
}
