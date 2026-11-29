// Registry health service: measures each app's entry point for real.
import { resolveSitePath } from './registry.mjs';
import { fetchVerified } from './integrity.mjs';
import { normalizeStatus } from './gateway.mjs';

async function timed(fetchImpl, url, init = {}, ms = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  const start = (globalThis.performance || Date).now();
  try {
    const res = await fetchImpl(url, { ...init, signal: ctl.signal, cache: 'no-store' });
    return { res, ms: Math.round((globalThis.performance || Date).now() - start) };
  } finally { clearTimeout(t); }
}

export async function checkApp(app, { siteRoot, fetchImpl = globalThis.fetch, loopbackFetch = null, library, probeLoopback = false }) {
  const h = app.health || {};
  const base = { id: app.id, name: app.name, kind: h.kind, at: new Date().toISOString() };
  try {
    if (h.kind === 'http-get') {
      const external = /^https:\/\//.test(h.target);
      const url = external ? h.target : resolveSitePath(h.target, siteRoot);
      const { res, ms } = await timed(fetchImpl, url, external ? { mode: 'cors' } : {});
      const type = res.headers.get('content-type') || '';
      const problems = [];
      if (h.expect?.status && res.status !== h.expect.status) problems.push(`HTTP ${res.status}`);
      if (h.expect?.contentType && !type.includes(h.expect.contentType)) problems.push(`content-type ${type || 'missing'}`);
      if (h.expect?.contains) {
        const text = await res.text();
        if (!text.includes(h.expect.contains)) problems.push(`missing "${h.expect.contains}"`);
      }
      return { ...base, ok: problems.length === 0, detail: problems.length ? problems.join('; ') : `HTTP ${res.status} in ${ms} ms`, target: url };
    }
    if (h.kind === 'content-hash') {
      if (h.target && h.target !== 'os/data/library.json') {
        const r = await fetchImpl(resolveSitePath(h.target, siteRoot), { cache: 'no-store' });
        library = r.ok ? await r.json() : null;
      }
      if (!library) return { ...base, ok: false, detail: 'pinned index not loaded' };
      let good = 0;
      const bad = [];
      for (const doc of library.documents) {
        const r = await fetchVerified(resolveSitePath(library.contentRoot + doc.path, siteRoot), doc.sha256, fetchImpl);
        if (r.ok) good++; else bad.push(`${doc.path}: ${r.reason}`);
      }
      return { ...base, ok: bad.length === 0, detail: bad.length ? bad.join('; ') : `${good}/${library.documents.length} documents match SHA-256 pins (${library.source.commit.slice(0, 7)})` };
    }
    if (h.kind === 'loopback-probe') {
      if (!probeLoopback || !loopbackFetch) return { ...base, ok: null, detail: 'Not probed: needs your permission in Aetherion (Connect to Aetherion on this device) and the loopback box ticked.' };
      const { res, ms } = await timed(loopbackFetch, h.target, {}, 2500);
      let extra = '';
      if (res.ok && /\/aetherion\/v1\/status$/.test(h.target)) {
        try { const s = normalizeStatus(await res.json()); extra = ` · gateway reports ${s.state}${s.edition ? ` (${s.edition} edition)` : ''}`; } catch { extra = ' · not a gateway status document'; }
      }
      return { ...base, ok: res.ok, detail: `HTTP ${res.status} in ${ms} ms${extra}` };
    }
    if (h.kind === 'builtin-selftest') {
      const mod = resolveSitePath(`os/js/apps/${app.entry.module}.mjs`, siteRoot);
      const { res, ms } = await timed(fetchImpl, mod);
      return { ...base, ok: res.ok, detail: res.ok ? `module served (HTTP ${res.status}, ${ms} ms)` : `HTTP ${res.status}` };
    }
    return { ...base, ok: null, detail: 'No health-check interface declared; nothing to measure.' };
  } catch (e) {
    return { ...base, ok: false, detail: e?.name === 'AbortError' ? 'timed out' : `request failed (${e?.message || 'network error'})` };
  }
}

export async function runHealth(registry, opts) {
  const results = [];
  for (const app of registry.apps) results.push(await checkApp(app, opts));
  const summary = {
    at: new Date().toISOString(),
    pass: results.filter((r) => r.ok === true).length,
    fail: results.filter((r) => r.ok === false).length,
    skipped: results.filter((r) => r.ok === null).length,
  };
  return { summary, results };
}
