// Mysterion Knowledge Graph: nodes and edges derived only from pinned, real
// sources — the app registry, the Federation knowledge index (mobox
// federation/index at a pinned commit) and the Covenant Library index.
import { loadCollection, readJson, pinBadge } from '../collection.mjs';
import { escapeHtml } from '../markdown.mjs';

const KINDS = { concept: '#9ab8ff', repository: '#e6b980', app: '#7fd1b9', agent: '#ff7ac6', document: '#c39bd3' };

export function buildGraph({ registry, index, library }) {
  const nodes = new Map(); const edges = [];
  const add = (id, kind, label, data = {}) => { if (!nodes.has(id)) nodes.set(id, { id, kind, label, ...data }); return id; };
  const link = (a, b, rel, source) => { if (nodes.has(a) && nodes.has(b) && a !== b) edges.push({ a, b, rel, source }); };
  const repoId = (full) => `repo:${String(full).toLowerCase()}`;
  for (const r of index.repositories?.repositories || []) add(repoId(r.fullName), 'repository', r.fullName.split('/')[1], { summary: r.role, status: r.status, source: 'federation/index/repositories.json' });
  for (const c of index.concepts?.concepts || []) add(`concept:${c.id}`, 'concept', c.label, { summary: c.summary, sub: c.kind, source: 'federation/index/concepts.json' });
  for (const g of index.agents?.agents || []) add(`agent:${g.id}`, 'agent', g.label, { summary: `Level ${g.level} · ${g.scope}. Allowed: ${(g.allowedActions || []).join(', ')}. Forbidden: ${(g.forbiddenActions || []).join(', ')}.`, source: 'federation/index/agents.json' });
  for (const a of registry.apps) {
    add(`app:${a.id}`, 'app', a.name, { summary: `${a.description} (${a.readiness.effective})`, appId: a.id, launch: a.readiness.launch, source: 'os/data/registry.json' });
    add(repoId(a.source.repository), 'repository', a.source.repository.split('/')[1], { summary: 'Source repository of a registered app', source: 'os/data/registry.json' });
    link(`app:${a.id}`, repoId(a.source.repository), 'source in', 'registry');
  }
  for (const a of registry.apps) {
    for (const d of a.requiredServices || []) link(`app:${a.id}`, `app:${d}`, 'requires', 'registry');
    for (const d of a.optionalServices || []) link(`app:${a.id}`, `app:${d}`, 'can use', 'registry');
  }
  const mobox = repoId('AIFreedomTrustFederation/mobox');
  for (const im of index.implementations?.implementations || []) link(`concept:${im.conceptId}`, mobox, `${im.status} at ${im.primaryLocation}`, 'federation/index/implementations.json');
  if (library) {
    const lib = repoId(library.source.repository);
    add(lib, 'repository', library.source.repository.split('/')[1], { summary: 'Canonical doctrine', source: 'os/data/library.json' });
    for (const d of library.documents) { add(`doc:${d.id}`, 'document', d.title, { summary: d.path, docId: d.id, href: d.sourceUrl, source: 'os/data/library.json' }); link(`doc:${d.id}`, lib, 'in', 'library'); }
    // concept ↔ document when the document title names the concept (no inference)
    for (const n of nodes.values()) if (n.kind === 'concept') for (const d of library.documents) if (d.title.toLowerCase().includes(n.label.toLowerCase())) link(`concept:${n.id.slice(8)}`, `doc:${d.id}`, 'named in', 'title match');
  }
  for (const g of index.agents?.agents || []) link(`agent:${g.id}`, 'concept:MYSTERION', 'agent tier of', 'federation/index/agents.json');
  return { nodes: [...nodes.values()], edges };
}

// Deterministic layout: one ring per kind, nodes sorted by label.
function layout(graph, W, H) {
  const order = ['concept', 'agent', 'app', 'repository', 'document'];
  const pos = new Map();
  const cx = W / 2, cy = H / 2;
  order.forEach((k, ring) => {
    const ns = graph.nodes.filter((n) => n.kind === k).sort((a, b) => a.label.localeCompare(b.label));
    const r = 50 + ring * (Math.min(W, H) / 2 - 60) / (order.length - 1);
    ns.forEach((n, i) => { const t = (2 * Math.PI * i) / Math.max(1, ns.length) + ring * 0.4; pos.set(n.id, [cx + r * Math.cos(t), cy + r * Math.sin(t)]); });
  });
  return pos;
}

export async function mount(body, ctx) {
  const { os } = ctx;
  body.classList.add('my');
  let idx, index = {};
  try {
    idx = await loadCollection(ctx, 'mysterion');
    for (const d of idx.documents) index[d.path.split('/').pop().replace('.json', '')] = (await readJson(ctx, idx, d.path)).json;
  } catch (e) { body.innerHTML = `<div class="app-error" role="alert">${escapeHtml(e.message)}</div>`; return; }
  const graph = buildGraph({ registry: os.registry, index, library: os.library });
  body.dataset.nodes = String(graph.nodes.length); body.dataset.edges = String(graph.edges.length);
  const W = 900, H = 640;
  const pos = layout(graph, W, H);
  body.innerHTML = `
    <div class="my-bar"><input type="search" class="my-search" placeholder="Find a node" aria-label="Find a node">
      ${Object.entries(KINDS).map(([k]) => `<label class="my-kind"><input type="checkbox" value="${k}" checked> <span class="swatch" data-k="${k}"></span>${k}</label>`).join('')}
      <span class="small muted">${graph.nodes.length} nodes · ${graph.edges.length} edges · ${pinBadge(idx, escapeHtml)} + registry + library</span></div>
    <div class="my-main">
      <svg class="my-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Knowledge graph; use the list for keyboard access">
        <g class="my-edges">${graph.edges.map((e) => { const [x1, y1] = pos.get(e.a); const [x2, y2] = pos.get(e.b); return `<line data-a="${escapeHtml(e.a)}" data-b="${escapeHtml(e.b)}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`; }).join('')}</g>
        <g class="my-nodes">${graph.nodes.map((n) => { const [x, y] = pos.get(n.id); return `<g class="my-node" data-id="${escapeHtml(n.id)}" data-kind="${n.kind}" transform="translate(${x.toFixed(1)},${y.toFixed(1)})"><circle r="${n.kind === 'concept' ? 7 : 5}"/><text x="8" y="3">${escapeHtml(n.label.slice(0, 28))}</text></g>`; }).join('')}</g>
      </svg>
      <aside class="my-detail" aria-live="polite"><p class="muted">Select a node to see where it comes from.</p>
        <details><summary>All nodes (list)</summary><ul class="my-list">${graph.nodes.slice().sort((a, b) => a.label.localeCompare(b.label)).map((n) => `<li><button type="button" data-id="${escapeHtml(n.id)}">${escapeHtml(n.label)} <small>${n.kind}</small></button></li>`).join('')}</ul></details>
      </aside>
    </div>`;
  body.querySelectorAll('.swatch').forEach((s) => s.style.setProperty('--c', KINDS[s.dataset.k]));
  body.querySelectorAll('.my-node').forEach((g) => g.style.setProperty('--c', KINDS[g.dataset.kind]));
  const detail = body.querySelector('.my-detail');
  const listHtml = detail.querySelector('details').outerHTML;
  function select(id) {
    const n = graph.nodes.find((x) => x.id === id); if (!n) return;
    body.querySelectorAll('.my-node').forEach((g) => g.classList.toggle('sel', g.dataset.id === id));
    body.querySelectorAll('.my-edges line').forEach((l) => l.classList.toggle('hot', l.dataset.a === id || l.dataset.b === id));
    const rel = graph.edges.filter((e) => e.a === id || e.b === id);
    detail.innerHTML = `<h3>${escapeHtml(n.label)}</h3><p class="small muted">${escapeHtml(n.kind)}${n.sub ? ` · ${escapeHtml(n.sub)}` : ''} · from <code>${escapeHtml(n.source)}</code></p>
      <p>${escapeHtml(n.summary || '')}</p>
      ${n.launch ? `<button type="button" class="primary" data-open-app="${escapeHtml(n.appId)}">Open app</button>` : ''}
      ${n.docId ? `<button type="button" class="primary" data-doc="${escapeHtml(n.docId)}">Read in Covenant Library</button>` : ''}
      <h4>${rel.length} connection${rel.length === 1 ? '' : 's'}</h4><ul class="my-rel">${rel.map((e) => { const o = graph.nodes.find((x) => x.id === (e.a === id ? e.b : e.a)); return `<li><button type="button" data-id="${escapeHtml(o.id)}">${escapeHtml(e.a === id ? e.rel : `← ${e.rel}`)}: ${escapeHtml(o.label)}</button> <small>${escapeHtml(e.source)}</small></li>`; }).join('')}</ul>${listHtml}`;
  }
  body.addEventListener('click', (e) => {
    const t = e.target.closest('[data-id]'); if (t) { select(t.dataset.id); return; }
    const app = e.target.closest('[data-open-app]'); if (app) { os.openApp(app.dataset.openApp); return; }
    const doc = e.target.closest('[data-doc]');
    if (doc) {
      const delivered = ctx.publish('doc.open', { docId: doc.dataset.doc });
      if (!delivered) os.openDoc(doc.dataset.doc); // library not open yet: the shell opens it
    }
  });
  const apply = () => {
    const q = body.querySelector('.my-search').value.trim().toLowerCase();
    const kinds = new Set([...body.querySelectorAll('.my-kind input:checked')].map((i) => i.value));
    const vis = new Set(graph.nodes.filter((n) => kinds.has(n.kind) && (!q || n.label.toLowerCase().includes(q))).map((n) => n.id));
    body.querySelectorAll('.my-node').forEach((g) => { g.style.display = vis.has(g.dataset.id) ? '' : 'none'; });
    body.querySelectorAll('.my-edges line').forEach((l) => { l.style.display = vis.has(l.dataset.a) && vis.has(l.dataset.b) ? '' : 'none'; });
  };
  body.querySelector('.my-bar').addEventListener('input', apply);
  select('concept:MYSTERION');
}
