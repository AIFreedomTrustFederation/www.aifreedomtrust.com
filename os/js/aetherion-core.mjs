// Aetherion helpers: browser loopback permission and the deterministic
// fallback. The hosted desktop never calls an external AI service, and local
// inference goes ONLY through the authenticated AIFT-Runtime Aetherion gateway
// on 127.0.0.1:8796 (os/js/gateway.mjs, aetherion-gateway/1). The desktop's
// former direct fallbacks to the legacy companion (8794) and the legacy
// llama.cpp server (8080) were removed (owner direction t44u); those services
// themselves keep running on the device and are not touched by this client.

// Browser permission for loopback requests (Chrome Local Network Access).
// Returns 'granted' | 'prompt' | 'denied' | 'unsupported'. Never throws.
export async function loopbackPermission(nav = globalThis.navigator) {
  try {
    const s = await nav.permissions.query({ name: 'loopback-network' });
    return s.state;
  } catch { return 'unsupported'; }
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
  if (lower === 'about') return res('Aetherion is the Federation\'s native intelligence. In this browser it can use Aetherion on your own device only through its authenticated local gateway (127.0.0.1:8796), after you allow it and pair this browser. Right now it is not connected, so I only answer from the registry, system status and the pinned Covenant Library.');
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
