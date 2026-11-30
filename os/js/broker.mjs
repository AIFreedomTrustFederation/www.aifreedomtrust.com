// Capability broker: the only path from an app to the network, storage, the
// virtual filesystem and other apps. Pure module (no DOM) so it is unit tested.
//
// Rules
// * An app gets a capability only if its manifest declares the permission.
// * Privileged permissions (financial, admin, device.actuators) are never granted.
// * Permissions with no implementation in the hosted desktop are denied.
// * network.loopback-ai additionally needs an explicit, revocable user grant.
// * Network requests must also target an origin listed in manifest.network.origins.
// * Loopback requests may target only the Aetherion gateway (LOOPBACK_AI_ORIGINS).
// Every denial is written to the security log (shown in System Monitor).

export const PRIVILEGED = new Set(['financial', 'admin', 'device.actuators']);
export const USER_GRANT = new Set(['network.loopback-ai']);
export const IMPLEMENTED = new Set([
  'storage.local', 'network.same-origin', 'network.github-raw', 'network.github-pages',
  'network.loopback-ai', 'network.external', 'filesystem.read', 'filesystem.write', 'messaging',
]);
export const GRANTS_KEY = 'aift-os.grants.v1';
export const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
// The ONLY loopback origin any app may contact: the authenticated AIFT-Runtime
// Aetherion gateway (aetherion-gateway/1). Enforced here regardless of what a
// manifest lists, and mirrored by the /os/ CSP connect-src (_headers). Legacy
// local services (8794 companion, 8080 llama.cpp, 18080 key-protected server)
// are never contacted by the desktop.
export const LOOPBACK_AI_ORIGINS = new Set(['http://127.0.0.1:8796']);
const TOPIC = /^[a-z][a-z0-9-]{0,31}(\.[a-z][a-z0-9-]{0,31}){0,3}$/;
const MAX_PAYLOAD = 64 * 1024;

export class CapabilityError extends Error {
  constructor(message, code = 'denied') { super(message); this.name = 'CapabilityError'; this.code = code; }
}

function safeParse(t) { try { return JSON.parse(t); } catch { return null; } }

export function loadGrants(storage) {
  const raw = safeParse(storage?.getItem(GRANTS_KEY) || 'null');
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [app, perms] of Object.entries(raw)) {
      if (!perms || typeof perms !== 'object') continue;
      for (const [perm, at] of Object.entries(perms)) {
        if (USER_GRANT.has(perm) && typeof at === 'string') (out[app] ||= {})[perm] = at;
      }
    }
  }
  return out;
}

// Which permission a URL needs, judged from the URL alone.
export function classifyUrl(url, siteOrigin) {
  let u;
  try { u = new URL(url, siteOrigin); } catch { return { perm: null, reason: 'invalid URL' }; }
  if (!['http:', 'https:'].includes(u.protocol)) return { perm: null, reason: `scheme ${u.protocol} not allowed` };
  if (u.username || u.password) return { perm: null, reason: 'credentials in URL not allowed' };
  if (u.origin === new URL(siteOrigin).origin) return { perm: 'network.same-origin', origin: 'self', url: u.href };
  if (LOOPBACK_HOSTS.has(u.hostname)) return { perm: 'network.loopback-ai', origin: u.origin, url: u.href, addressSpace: 'loopback' };
  if (u.protocol !== 'https:') return { perm: null, reason: 'only https is allowed for remote origins' };
  if (u.hostname === 'raw.githubusercontent.com') return { perm: 'network.github-raw', origin: u.origin, url: u.href };
  if (u.hostname.endsWith('.github.io')) return { perm: 'network.github-pages', origin: u.origin, url: u.href };
  return { perm: 'network.external', origin: u.origin, url: u.href };
}

// iframe sandbox tokens for a static view. allow-same-origin is granted only to
// content that ships in this deployment and declares network.same-origin
// (it needs to read the site's own data files); everything else is opaque.
export function sandboxFor(app) {
  const perms = new Set((app?.permissions || []).map((p) => p.id));
  const tokens = ['allow-scripts'];
  if (app?.source?.commit === 'self' && perms.has('network.same-origin')) tokens.push('allow-same-origin');
  if (perms.has('network.external')) tokens.push('allow-popups');
  return tokens.join(' ');
}

// Validate a postMessage event from an app frame. `frames` maps a frame's
// contentWindow to {appId, opaque}. Only known frames may talk to the shell,
// and the origin must be what that frame can legitimately have.
export function validateFrameMessage(event, frames, siteOrigin) {
  const frame = event && frames.get(event.source);
  if (!frame) return { ok: false, reason: 'message from an unknown window' };
  const expected = frame.opaque ? 'null' : new URL(siteOrigin).origin;
  if (event.origin !== expected) return { ok: false, appId: frame.appId, reason: `unexpected origin ${event.origin}` };
  const m = event.data;
  if (!m || typeof m !== 'object' || m.aift !== 1 || typeof m.type !== 'string') return { ok: false, appId: frame.appId, reason: 'malformed message' };
  if (!['publish', 'ping'].includes(m.type)) return { ok: false, appId: frame.appId, reason: `unknown message type ${m.type}` };
  if (m.type === 'publish' && (typeof m.topic !== 'string' || !TOPIC.test(m.topic))) return { ok: false, appId: frame.appId, reason: 'invalid topic' };
  return { ok: true, appId: frame.appId, msg: m };
}

export function createBroker({ getApp, siteOrigin, storage = null, now = () => new Date() }) {
  let grants = loadGrants(storage);
  const subs = new Map(); // topic -> Map(appId -> fn)
  const log = [];
  const listeners = new Set();
  const record = (entry) => {
    const e = { at: now().toISOString(), ...entry };
    log.unshift(e); log.length = Math.min(log.length, 200);
    listeners.forEach((fn) => { try { fn(e); } catch { /* ignore */ } });
    return e;
  };
  const deny = (appId, perm, reason, code = 'denied') => {
    record({ kind: 'deny', appId, perm, reason });
    throw new CapabilityError(`${appId || 'unknown app'}: ${perm || 'request'} denied — ${reason}`, code);
  };

  function can(appId, perm) {
    const app = getApp(appId);
    if (!app) return { ok: false, reason: 'unknown app' };
    if (!app.readiness?.launch) return { ok: false, reason: 'app is not launchable' };
    if (PRIVILEGED.has(perm)) return { ok: false, reason: 'privileged permission is never granted in the hosted desktop' };
    if (!(app.permissions || []).some((p) => p.id === perm)) return { ok: false, reason: 'not declared in the manifest' };
    if (!IMPLEMENTED.has(perm)) return { ok: false, reason: 'no implementation in the hosted desktop' };
    if (USER_GRANT.has(perm) && !grants[appId]?.[perm]) return { ok: false, reason: 'needs your explicit permission', code: 'needs-grant' };
    return { ok: true };
  }
  function require(appId, perm) {
    const r = can(appId, perm);
    if (!r.ok) deny(appId, perm, r.reason, r.code);
    return true;
  }

  const api = {
    can, require, log, onLog(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    grants: () => JSON.parse(JSON.stringify(grants)),
    hasGrant: (appId, perm) => Boolean(grants[appId]?.[perm]),
    grant(appId, perm) {
      const app = getApp(appId);
      if (!USER_GRANT.has(perm)) deny(appId, perm, 'this permission cannot be granted by the user');
      if (!app || !(app.permissions || []).some((p) => p.id === perm)) deny(appId, perm, 'not declared in the manifest');
      grants = { ...grants, [appId]: { ...(grants[appId] || {}), [perm]: now().toISOString() } };
      storage?.setItem(GRANTS_KEY, JSON.stringify(grants));
      record({ kind: 'grant', appId, perm });
    },
    revoke(appId, perm) {
      if (grants[appId]) { const g = { ...grants[appId] }; delete g[perm]; grants = { ...grants, [appId]: g }; }
      storage?.setItem(GRANTS_KEY, JSON.stringify(grants));
      record({ kind: 'revoke', appId, perm });
    },
    // Checked fetch. Returns the Response; throws CapabilityError on denial.
    async fetch(appId, url, init = {}, fetchImpl = globalThis.fetch) {
      const c = classifyUrl(url, siteOrigin);
      if (!c.perm) deny(appId, 'network', c.reason);
      require(appId, c.perm);
      if (c.perm === 'network.loopback-ai' && !LOOPBACK_AI_ORIGINS.has(c.origin)) deny(appId, c.perm, `loopback origin ${c.origin} is not the Aetherion gateway (only ${[...LOOPBACK_AI_ORIGINS].join(', ')} is allowed)`);
      const app = getApp(appId);
      const origins = app.network?.origins || [];
      if (!origins.includes(c.origin)) deny(appId, c.perm, `origin ${c.origin} is not listed in the manifest`);
      const opts = { ...init, credentials: c.origin === 'self' ? 'same-origin' : 'omit', redirect: c.origin === 'self' ? 'follow' : 'error' };
      if (c.addressSpace) { opts.targetAddressSpace = c.addressSpace; opts.mode = 'cors'; }
      return fetchImpl(c.url, opts);
    },
    // Per-app namespaced localStorage.
    storage(appId) {
      require(appId, 'storage.local');
      const prefix = `aift-os.app.${appId}.`;
      return {
        get: (k) => safeParse(storage?.getItem(prefix + k) ?? 'null'),
        set: (k, v) => storage?.setItem(prefix + k, JSON.stringify(v)),
        remove: (k) => storage?.removeItem(prefix + k),
      };
    },
    subscribe(appId, topic, fn) {
      require(appId, 'messaging');
      if (!TOPIC.test(topic)) deny(appId, 'messaging', `invalid topic ${topic}`);
      if (!subs.has(topic)) subs.set(topic, new Map());
      subs.get(topic).set(appId, fn);
      return () => subs.get(topic)?.delete(appId);
    },
    // Deliver a JSON-cloned payload to subscribers. `from` may be 'system' (the
    // shell itself). Returns the number of recipients.
    publish(from, topic, payload, { to = null } = {}) {
      if (from !== 'system') require(from, 'messaging');
      if (!TOPIC.test(topic)) deny(from, 'messaging', `invalid topic ${topic}`);
      let text;
      try { text = JSON.stringify(payload ?? null); } catch { deny(from, 'messaging', 'payload is not JSON-serialisable'); }
      if (text.length > MAX_PAYLOAD) deny(from, 'messaging', `payload larger than ${MAX_PAYLOAD} bytes`);
      let n = 0;
      for (const [appId, fn] of subs.get(topic) || []) {
        if (to && appId !== to) continue;
        if (!can(appId, 'messaging').ok) continue;
        try { fn(JSON.parse(text), { from, topic }); n++; } catch (e) { record({ kind: 'error', appId, reason: `handler failed: ${e.message}` }); }
      }
      record({ kind: 'message', appId: from, topic, to: to || '*', delivered: n });
      return n;
    },
    unsubscribeAll(appId) { for (const m of subs.values()) m.delete(appId); },
    recordDenied: (appId, reason) => record({ kind: 'deny', appId, perm: 'postMessage', reason }),
  };
  return api;
}
