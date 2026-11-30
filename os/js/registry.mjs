// Registry helpers (pure). The registry is produced by scripts/build_registry.py;
// only `readiness.launch` decides whether an app can open.
export const STATUS_ORDER = ['available', 'preview', 'experimental', 'planned', 'unavailable'];
export const STATUS_TEXT = {
  available: 'Available', preview: 'Preview', experimental: 'Experimental',
  planned: 'Planned', unavailable: 'Not available here',
};

export function isLaunchable(app) {
  return Boolean(app && app.readiness && ['builtin', 'window', 'new-tab'].includes(app.readiness.launch));
}

export function byId(registry, id) {
  return (registry.apps || []).find((a) => a.id === id) || null;
}

function norm(s) { return String(s || '').toLowerCase(); }

export function searchApps(apps, query, { status = 'all' } = {}) {
  const q = norm(query).trim();
  const terms = q ? q.split(/\s+/) : [];
  const scored = [];
  for (const app of apps) {
    if (status !== 'all' && app.readiness.effective !== status) continue;
    const name = norm(app.name);
    const hay = [app.name, app.description, app.id, app.type, ...(app.categories || []), app.source.repository].map(norm).join(' ');
    let score = 0;
    let ok = true;
    for (const t of terms) {
      if (name.startsWith(t)) score += 6;
      else if (name.includes(t)) score += 4;
      else if (hay.includes(t)) score += 1;
      else { ok = false; break; }
    }
    if (!ok) continue;
    score += (5 - STATUS_ORDER.indexOf(app.readiness.effective)) * 0.1;
    scored.push({ app, score });
  }
  scored.sort((a, b) => b.score - a.score || a.app.name.localeCompare(b.app.name));
  return scored.map((s) => s.app);
}

// Resolve a site-relative entry path against the site root. Refuses anything
// that is not a plain relative path inside the site.
export function resolveSitePath(path, siteRoot) {
  if (typeof path !== 'string' || !path || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('//') || path.includes('..')) {
    throw new Error(`refusing non-site path: ${path}`);
  }
  const url = new URL(path.replace(/^\/+/, ''), siteRoot);
  if (url.origin !== new URL(siteRoot).origin) throw new Error('cross-origin path refused');
  return url.href;
}
