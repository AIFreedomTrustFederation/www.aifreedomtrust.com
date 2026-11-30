// Covenant Library: canonical AI-Freedom-Trust doctrine pinned to an exact commit.
// A document is rendered only after its SHA-256 matches the pin.
import { renderMarkdown, escapeHtml, plainText } from '../markdown.mjs';
import { fetchVerified } from '../integrity.mjs';
import { resolveSitePath } from '../registry.mjs';

// Shared by the BookSmith reader (mountReader with another pinned collection).
const caches = new Map(); // collection -> Map(docId -> {text, plain})
const cacheFor = (lib) => { const k = lib.collection || 'library'; if (!caches.has(k)) caches.set(k, new Map()); return caches.get(k); };
// Same-origin fetch through the capability broker when an app context exists.
let defaultFetch = (url, init) => globalThis.fetch(url, init);

export async function loadDoc(os, doc, lib = os.library, fetchImpl = defaultFetch) {
  const cache = cacheFor(lib);
  if (cache.has(doc.id)) return { ok: true, ...cache.get(doc.id) };
  const r = await fetchVerified(resolveSitePath(lib.contentRoot + doc.path, os.site), doc.sha256, fetchImpl);
  if (r.ok) cache.set(doc.id, { text: r.text, plain: plainText(r.text) });
  return r.ok ? { ok: true, ...cache.get(doc.id) } : r;
}

export async function preloadAll(os) {
  if (!os.library) return;
  await Promise.all(os.library.documents.map((d) => loadDoc(os, d).catch(() => null)));
}

export function searchLoaded(term, lib = { collection: 'library' }) {
  const t = String(term).toLowerCase();
  const out = [];
  for (const [id, v] of cacheFor(lib)) if (v.plain.toLowerCase().includes(t)) out.push(id);
  return out;
}

export async function mount(body, ctx) {
  const { os } = ctx;
  if (!os.library) { body.innerHTML = '<div class="app-error" role="alert">Library index (os/data/library.json) could not be loaded.</div>'; return; }
  defaultFetch = (url, init) => ctx.fetch(url, init);
  await mountReader(body, ctx, os.library, { primary: true });
  if (ctx.can?.('messaging')) ctx.subscribe('doc.open', (m) => { if (m && typeof m.docId === 'string') os.libraryOpenDoc?.(m.docId); });
}

export async function mountReader(body, ctx, lib, { primary = false } = {}) {
  const { os } = ctx;
  const fetchImpl = (url, init) => ctx.fetch(url, init);
  const commit = lib.source.commit;
  body.classList.add('lib');
  body.innerHTML = `
    <aside class="lib-side" aria-label="Documents">
      <input type="search" class="lib-search" placeholder="Search all documents" aria-label="Search all documents">
      <p class="lib-pin">Pinned: <a href="https://github.com/${escapeHtml(lib.source.repository)}/tree/${commit}" target="_blank" rel="noopener noreferrer">${escapeHtml(lib.source.repository.split('/')[1])}@${commit.slice(0, 7)}</a></p>
      <ul class="lib-list">${lib.documents.map((d) => `<li><button type="button" data-doc="${escapeHtml(d.id)}">${escapeHtml(d.title)}<small>${escapeHtml(d.path)}</small></button></li>`).join('')}</ul>
    </aside>
    <article class="lib-reader" tabindex="0" aria-live="polite"><p class="muted">Choose a document.</p></article>`;
  const reader = body.querySelector('.lib-reader');
  const list = body.querySelector('.lib-list');

  async function open(id) {
    const doc = lib.documents.find((d) => d.id === id) || lib.documents[0];
    list.querySelectorAll('button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.doc === doc.id)));
    reader.innerHTML = '<p class="muted">Verifying…</p>';
    const r = await loadDoc(os, doc, lib, fetchImpl);
    if (!r.ok) {
      reader.innerHTML = `<div class="integrity bad" role="alert">✕ Not shown: ${escapeHtml(r.reason)} for <code>${escapeHtml(doc.path)}</code>. The served file does not match the pinned SHA-256.</div>`;
      os.notify('Integrity check failed', doc.path, 'error');
      return;
    }
    const linkBase = `https://github.com/${lib.source.repository}/blob/${commit}/${doc.path}`;
    const { html } = renderMarkdown(r.text, { linkBase });
    reader.innerHTML = `
      <div class="integrity ok"><span>✓ SHA-256 verified against pin <code>${commit.slice(0, 7)}</code></span>
        <button type="button" class="verify-gh">Verify against GitHub</button>
        <a href="${escapeHtml(doc.sourceUrl)}" target="_blank" rel="noopener noreferrer">Source ↗</a>
        <span class="gh-result" aria-live="polite"></span></div>
      <div class="md">${html}</div>`;
    reader.scrollTop = 0;
    reader.querySelector('.verify-gh').addEventListener('click', async (e) => {
      const out = reader.querySelector('.gh-result');
      e.target.disabled = true; out.textContent = 'Contacting raw.githubusercontent.com…';
      try {
        const g = await fetchVerified(doc.rawUrl, doc.sha256, fetchImpl);
        out.textContent = g.ok ? '✓ GitHub copy at the pinned commit matches.' : `✕ ${g.reason}`;
        out.className = `gh-result ${g.ok ? 'ok' : 'bad'}`;
      } catch (err) { out.textContent = `Could not reach GitHub (${err.message}).`; out.className = 'gh-result bad'; }
      e.target.disabled = false;
    });
    ctx.appState({ doc: doc.id });
  }
  if (primary) os.libraryOpenDoc = open;
  list.addEventListener('click', (e) => { const b = e.target.closest('[data-doc]'); if (b) open(b.dataset.doc); });

  const search = body.querySelector('.lib-search');
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = search.value.trim().toLowerCase();
      if (!q) { list.querySelectorAll('li').forEach((li) => { li.hidden = false; }); return; }
      await Promise.all(lib.documents.map((d) => loadDoc(os, d, lib, fetchImpl)));
      const hits = new Set(searchLoaded(q, lib));
      lib.documents.forEach((d) => { if (d.title.toLowerCase().includes(q)) hits.add(d.id); });
      list.querySelectorAll('li').forEach((li) => { li.hidden = !hits.has(li.querySelector('button').dataset.doc); });
    }, 200);
  });
  // Library search is also exposed to Aetherion's deterministic mode.
  if (primary) os.searchLibrary = (term) => searchLoaded(term).map((id) => lib.documents.find((d) => d.id === id));
  Promise.all(lib.documents.map((d) => loadDoc(os, d, lib, fetchImpl))).catch(() => {});
  await open(ctx.appState().doc || lib.documents[0].id);
}
