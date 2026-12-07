// Forge Discovery: what AIFT-Forge contains, from its manifests at a pinned
// commit. Script names are shown for information and are never executed.
import { loadCollection, readJson, pinBadge } from '../collection.mjs';
import { escapeHtml } from '../markdown.mjs';

export async function mount(body, ctx) {
  body.classList.add('fg');
  let idx; const files = {};
  try {
    idx = await loadCollection(ctx, 'forge');
    for (const d of idx.documents) files[d.path] = (await readJson(ctx, idx, d.path)).json;
  } catch (e) { body.innerHTML = `<div class="app-error" role="alert">${escapeHtml(e.message)}</div>`; return; }
  const product = files['aift-forge-manifest.json'] || {};
  const pkgs = Object.entries(files).filter(([p]) => p.endsWith('package.json')).map(([path, j]) => ({ path, ...j }));
  const list = (xs) => (xs || []).map((x) => `<li>${escapeHtml(typeof x === 'string' ? x : JSON.stringify(x))}</li>`).join('');
  body.dataset.packages = String(pkgs.length);
  body.innerHTML = `
    <div class="ro-note" role="note">Discovery only — nothing is installed, built or executed. ${pinBadge(idx, escapeHtml)}</div>
    <h3>${escapeHtml(product.name || 'AIFT Forge')}</h3><p>${escapeHtml(product.description || '')}</p>
    <div class="fg-cols"><section><h4>Targets</h4><ul>${list(product.targets)}</ul></section>
      <section><h4>Required modules</h4><ul class="fg-mods">${list(product.required_modules)}</ul></section></div>
    <h4>Workspace packages (${pkgs.length})</h4>
    <div class="gx-table-wrap"><table class="gx-table"><thead><tr><th>Package</th><th>Version</th><th>Path</th><th>Scripts (not run)</th><th>Deps</th></tr></thead><tbody>
      ${pkgs.map((p) => `<tr><td><strong>${escapeHtml(p.name || '(unnamed)')}</strong>${p.private ? ' <small>private</small>' : ''}<br><small>${escapeHtml(p.description || '')}</small></td><td>${escapeHtml(p.version || '—')}</td><td><a href="https://github.com/${escapeHtml(idx.source.repository)}/blob/${idx.source.commit}/${escapeHtml(p.path)}" target="_blank" rel="noopener noreferrer"><code>${escapeHtml(p.path)}</code></a></td><td><small>${escapeHtml(Object.keys(p.scripts || {}).join(', ') || '—')}</small></td><td>${Object.keys({ ...(p.dependencies || {}), ...(p.devDependencies || {}) }).length}</td></tr>`).join('')}
    </tbody></table></div>
    <details><summary>Other manifests</summary>${['aift-ai-manifest.json', 'aift-root-manifest.json'].filter((p) => files[p]).map((p) => `<h5>${p}</h5><pre class="gx-raw">${escapeHtml(JSON.stringify(files[p], null, 2))}</pre>`).join('')}</details>`;
}
