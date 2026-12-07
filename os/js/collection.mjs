// Pinned collections (os/data/<name>.json): every file is verified against its
// SHA-256 pin before an app may use it. All requests go through ctx.fetch, the
// capability broker's checked fetch for the calling app.
import { resolveSitePath } from './registry.mjs';
import { fetchVerified } from './integrity.mjs';

const NAME = /^[a-z][a-z0-9-]{0,40}$/;

export async function loadCollection(ctx, name) {
  if (!NAME.test(name)) throw new Error(`invalid collection name ${name}`);
  const res = await ctx.fetch(resolveSitePath(`os/data/${name}.json`, ctx.os.site), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`collection ${name}: HTTP ${res.status}`);
  const idx = await res.json();
  if (idx.collection !== name || !/^[0-9a-f]{40}$/.test(idx.source?.commit || '') || !Array.isArray(idx.documents)) {
    throw new Error(`collection ${name}: index is malformed`);
  }
  return idx;
}

export async function readVerified(ctx, idx, path) {
  const doc = idx.documents.find((d) => d.path === path);
  if (!doc) throw new Error(`${path} is not in the pinned ${idx.collection} collection`);
  const r = await fetchVerified(resolveSitePath(idx.contentRoot + doc.path, ctx.os.site), doc.sha256, (u, i) => ctx.fetch(u, i));
  if (!r.ok) throw new Error(`${doc.path}: ${r.reason} (pinned ${doc.sha256.slice(0, 12)}…)`);
  return { doc, text: r.text, url: resolveSitePath(idx.contentRoot + doc.path, ctx.os.site) };
}

export async function readJson(ctx, idx, path) {
  const r = await readVerified(ctx, idx, path);
  return { ...r, json: JSON.parse(r.text) };
}

export function pinBadge(idx, escapeHtml) {
  const c = idx.source.commit;
  return `<span class="pin-badge">Pinned <a href="https://github.com/${escapeHtml(idx.source.repository)}/tree/${c}" target="_blank" rel="noopener noreferrer">${escapeHtml(idx.source.repository.split('/')[1])}@${c.slice(0, 7)}</a> · SHA-256 verified</span>`;
}
