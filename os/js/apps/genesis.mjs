// Genesis Schema Explorer: browse pinned AIFT-Genesis schemas and validate a
// JSON document against one, entirely in the browser. Nothing is saved or sent.
import { loadCollection, readJson, pinBadge } from '../collection.mjs';
import { validate, outline } from '../jsonschema.mjs';
import { escapeHtml } from '../markdown.mjs';

export async function mount(body, ctx) {
  body.classList.add('gx');
  let idx;
  try { idx = await loadCollection(ctx, 'genesis'); } catch (e) {
    body.innerHTML = `<div class="app-error" role="alert">${escapeHtml(e.message)}</div>`; return;
  }
  body.innerHTML = `
    <aside class="gx-side" aria-label="Schemas">${pinBadge(idx, escapeHtml)}
      <ul class="gx-list">${idx.documents.map((d) => `<li><button type="button" data-path="${escapeHtml(d.path)}">${escapeHtml(d.title)}<small>${escapeHtml(d.path.split('/').pop())}</small></button></li>`).join('')}</ul>
    </aside>
    <section class="gx-main" aria-live="polite"><p class="muted">Choose a schema.</p></section>`;
  const main = body.querySelector('.gx-main');
  const list = body.querySelector('.gx-list');
  const cache = new Map();
  async function open(path) {
    list.querySelectorAll('button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.path === path)));
    main.innerHTML = '<p class="muted">Verifying…</p>';
    let r;
    try { r = cache.get(path) || await readJson(ctx, idx, path); cache.set(path, r); } catch (e) {
      main.innerHTML = `<div class="integrity bad" role="alert">✕ ${escapeHtml(e.message)}</div>`; return;
    }
    const s = r.json;
    const rows = outline(s);
    const defs = Object.keys(s.$defs || s.definitions || {});
    main.innerHTML = `
      <header class="gx-head"><h3>${escapeHtml(s.title || r.doc.path)}</h3>
        <p>${escapeHtml(s.description || '')}</p>
        <p class="muted small"><code>${escapeHtml(s.$id || r.doc.path)}</code> · ${escapeHtml(s.$schema || 'no $schema')} · ${rows.length} fields${defs.length ? ` · ${defs.length} definitions` : ''} · <a href="${escapeHtml(r.doc.sourceUrl)}" target="_blank" rel="noopener noreferrer">Source ↗</a></p></header>
      <div class="gx-table-wrap"><table class="gx-table"><thead><tr><th>Field</th><th>Type</th><th>Required</th><th>Notes</th></tr></thead><tbody>
        ${rows.map((x) => `<tr><td class="d${Math.min(x.depth, 4)}"><code>${escapeHtml(x.path)}</code></td><td>${escapeHtml(String(x.type))}</td><td>${x.required ? 'yes' : ''}</td><td>${escapeHtml(x.description)}${x.enum ? ` <small>one of ${escapeHtml(x.enum.map((e) => JSON.stringify(e)).join(', '))}</small>` : ''}</td></tr>`).join('') || '<tr><td colspan="4">No properties declared.</td></tr>'}
      </tbody></table></div>
      <details class="gx-check"><summary>Check a JSON document against this schema</summary>
        <p class="muted small">Runs only in this browser. Nothing is created, saved or sent.</p>
        <label class="sr-only" for="gx-in-${ctx.winId}">JSON document</label>
        <textarea id="gx-in-${ctx.winId}" class="gx-in" rows="6" spellcheck="false" placeholder='{"name": "…"}'></textarea>
        <button type="button" class="gx-run">Check</button><div class="gx-out" role="status"></div>
      </details>
      <details><summary>Raw schema</summary><pre class="gx-raw">${escapeHtml(JSON.stringify(s, null, 2))}</pre></details>`;
    main.querySelector('.gx-run').addEventListener('click', () => {
      const out = main.querySelector('.gx-out');
      let doc;
      try { doc = JSON.parse(main.querySelector('.gx-in').value); } catch (e) { out.className = 'gx-out bad'; out.textContent = `Not valid JSON: ${e.message}`; return; }
      let errs;
      try { errs = validate(doc, s); } catch (e) { out.className = 'gx-out bad'; out.textContent = `Cannot check: ${e.message}`; return; }
      out.className = `gx-out ${errs.length ? 'bad' : 'ok'}`;
      out.innerHTML = errs.length ? `✕ ${errs.length} problem${errs.length === 1 ? '' : 's'}<ul>${errs.slice(0, 50).map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : '✓ Valid against this schema.';
    });
    ctx.appState({ schema: path });
  }
  list.addEventListener('click', (e) => { const b = e.target.closest('[data-path]'); if (b) open(b.dataset.path); });
  const start = ctx.appState().schema;
  await open(idx.documents.some((d) => d.path === start) ? start : (idx.documents.find((d) => /Trust\.schema/.test(d.path)) || idx.documents[0]).path);
}
