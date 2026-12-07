#!/usr/bin/env node
// Generate the public "How the Tree connects" pages (/connections/) from the
// edges of the canonical AIFT-Genesis tree manifest vendored in
// data/tree-of-emergence/ (the same source as /tree/).
//
// One hub page plus one page per manifest edge. Every description, certainty
// class and source comes from the manifest; this script only adds plain-language
// framing for newcomers (titles, relationship verbs, certainty explanations).
//
//   node scripts/build-connection-pages.mjs          # write connections/*.html
//   node scripts/build-connection-pages.mjs --check  # fail if connections/ is stale
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { esc, head, siteHeader, siteFooter } from './site-shell.mjs';
import { PARTS, CERTAINTY, RELATION, connectionSlug } from './build-tree-pages.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'connections');
const SOURCE_COMMIT = '78f36a2';
const SOURCE_REPO = 'https://github.com/AIFreedomTrustFederation/AIFT-Genesis';
const manifest = JSON.parse(readFileSync(join(ROOT, 'data/tree-of-emergence/tree.manifest.json'), 'utf8'));

// ------------------------------------------------------------ plain language
/** Page titles: one plain sentence per relation, reading in the Tree's direction. */
export const TITLE = {
  emerges_from: (f, t) => `How ${t} emerges from ${f}`,
  branches_from: (f, t) => `How ${t} branches from ${f}`,
  enables: (f, t) => `How ${f} makes ${t} possible`,
  influences: (f, t) => `How ${f} shapes ${t}`,
  contains: (f, t) => `How ${t} is part of ${f}`,
  implements: (f, t) => `How ${t} is built on ${f}`,
  depends_on: (f, t) => `How ${t} depends on ${f}`,
  federates_with: (f, t) => `How ${f} and ${t} work together`,
};

/** Short names for the kinds of connection (hub filters). */
export const KIND = {
  emerges_from: 'Emerges from', branches_from: 'Branches from', enables: 'Makes possible', influences: 'Shapes',
  contains: 'Contains', implements: 'Built on', depends_on: 'Depends on', federates_with: 'Works together',
};

export const ROLE = {
  primary: { label: 'Main path', say: 'One of the main paths the Tree grows along, from one stage to the next.' },
  'cross-link': { label: 'Side connection', say: 'A side link between different parts of the Tree, alongside the main path.' },
};

// ----------------------------------------------------------------- helpers
const nodes = manifest.nodes;
const edges = manifest.edges;
const byId = Object.fromEntries(nodes.map(n => [n.id, n]));
const refs = Object.fromEntries(manifest.sourceRefs.map(r => [r.id, r]));
const partOf = n => PARTS[n.metadata?.part] ?? PARTS.branches;
export const titleOf = e => TITLE[e.relation](byId[e.from].label, byId[e.to].label);

const HEAD = (title, description, canonicalPath) => head({ title, description, canonicalPath, depth: '../', styles: ['../tree/tree.css', 'connections.css'] });
const FOOTER = () => siteFooter({ depth: '../', note: 'These connections come from the Tree of Emergence shared by the AI Freedom Trust Federation. Some are science, some are philosophy or belief, and some are hopes — each page tells you which is which.', links: [['index.html', 'All connections'], [`${SOURCE_REPO}/blob/${SOURCE_COMMIT}/civilization/TREE_OF_EMERGENCE.md`, 'Read the original Tree document']] });

const certaintyChip = c => {
  const k = CERTAINTY[c] ?? { label: c, tone: 'view' };
  return `<span class="certainty" data-tone="${k.tone}">${esc(k.label)}</span>`;
};
const stageCard = (n, role) => `<a class="end" href="../tree/${esc(n.id)}.html" data-part="${esc(n.metadata?.part)}">
            <span class="end-role">${role} · ${esc(partOf(n).name)}</span>
            <strong>${esc(n.label)}</strong>
            <span class="desc">${esc(n.description)}</span>
            ${certaintyChip(n.epistemicClass)}
          </a>`;
const edgeLink = e => `<li${e.role === 'primary' ? '' : ' class="cross"'}><a href="${connectionSlug(e.id)}.html">${esc(titleOf(e))}</a> ${certaintyChip(e.epistemicClass)}</li>`;

// --------------------------------------------------------- connection page
function connectionPage(e, index) {
  const from = byId[e.from], to = byId[e.to];
  const title = titleOf(e);
  const cert = CERTAINTY[e.epistemicClass];
  const role = ROLE[e.role] ?? ROLE.primary;
  const verb = (RELATION[e.relation] ?? [e.relation, e.relation])[1];
  const prev = edges[index - 1], next = edges[index + 1];
  const nearby = edges.filter(x => x !== e && (x.from === e.from || x.to === e.from || x.from === e.to || x.to === e.to));
  const sources = (e.sourceRefs ?? []).map(id => refs[id]).filter(Boolean);
  return `${HEAD(`${title} — The Tree of Emergence`, `${title}: ${e.description}`, `connections/${connectionSlug(e.id)}`)}
<body data-part="${esc(to.metadata?.part)}">
${siteHeader({ depth: '../', section: 'explore' })}
  <main id="main">
    <nav class="crumbs" aria-label="You are here"><a href="../tree/index.html">The Tree</a> <span aria-hidden="true">›</span> <a href="index.html">Connections</a> <span aria-hidden="true">›</span> <span aria-current="page">${esc(from.label)} → ${esc(to.label)}</span></nav>
    <section class="stage-hero">
      <div class="stage-text">
        <p class="part-label">A connection in the Tree · ${esc(KIND[e.relation])}</p>
        <h1>${esc(title)}</h1>
        <p class="lede">${esc(e.description)}</p>
        <div class="sure">
          <h2>How sure are we?</h2>
          ${certaintyChip(e.epistemicClass)} <span class="role" data-role="${esc(e.role)}">${esc(role.label)}</span>
          <p>${esc(cert.say)}</p>
          <p class="boundary">${esc(role.say)}</p>
        </div>
      </div>
      <figure class="stage-tree pair-tree" data-phases="${partOf(from).phase},${partOf(to).phase}" data-labels="${esc(from.label)}|${esc(to.label)}">
        <canvas class="tree-canvas" role="img" aria-label="The Tree of Emergence with ${esc(from.label)} in ${esc(partOf(from).name.toLowerCase())} and ${esc(to.label)} in ${esc(partOf(to).name.toLowerCase())} marked."></canvas>
        <figcaption>${esc(from.label)} grows in ${esc(partOf(from).name.toLowerCase())}; ${esc(to.label)} grows in ${esc(partOf(to).name.toLowerCase())}.</figcaption>
      </figure>
    </section>

    <section class="pair" aria-label="The two stages">
      ${stageCard(from, 'From')}
      <p class="link-verb" aria-hidden="true"><span>${esc(verb)}</span></p>
      ${stageCard(to, 'To')}
    </section>

    ${nearby.length ? `<section class="nearby">
      <h2>Nearby connections</h2>
      <ul>${nearby.map(edgeLink).join('')}</ul>
    </section>` : ''}

    <nav class="walk" aria-label="Walk the connections">
      ${prev ? `<a class="walk-prev" href="${connectionSlug(prev.id)}.html"><span>Previous</span>${esc(byId[prev.from].label)} → ${esc(byId[prev.to].label)}</a>` : '<span></span>'}
      <a class="walk-all" href="index.html">All connections</a>
      ${next ? `<a class="walk-next" href="${connectionSlug(next.id)}.html"><span>Next</span>${esc(byId[next.from].label)} → ${esc(byId[next.to].label)}</a>` : '<span></span>'}
    </nav>

    ${sources.length ? `<section class="sources">
      <h2>Where this comes from</h2>
      <ul>${sources.map(s => `<li><a href="${SOURCE_REPO}/blob/${SOURCE_COMMIT}/${esc(s.uri)}">${esc(s.label)}</a></li>`).join('')}</ul>
    </section>` : `<section class="sources">
      <h2>Where this comes from</h2>
      <p class="muted">The Tree document lists no separate source for this connection. Read it in context in the <a href="${SOURCE_REPO}/blob/${SOURCE_COMMIT}/civilization/TREE_OF_EMERGENCE.md">original Tree document</a>.</p>
    </section>`}
  </main>
${FOOTER()}
  <script type="module" src="connections.js"></script>
</body>
</html>
`;
}

// ---------------------------------------------------------------- hub page
function hubPage() {
  const counts = {};
  for (const e of edges) counts[e.relation] = (counts[e.relation] ?? 0) + 1;
  const filters = Object.entries(KIND).filter(([k]) => counts[k]).map(([k, v]) =>
    `<button type="button" class="filter" data-filter="${k}" aria-pressed="false">${esc(v)} <span>${counts[k]}</span></button>`).join('');
  const sections = manifest.parts.map(p => {
    const list = edges.filter(e => byId[e.to].metadata?.part === p);
    if (!list.length) return '';
    const part = PARTS[p];
    return `
    <section class="part" id="${esc(p)}" data-part="${esc(p)}">
      <header><h2>Growing into ${esc(part.name.replace(/^The /, 'the '))}</h2><p>${esc(part.intro)}</p></header>
      <ul class="cards">${list.map(e => `
        <li data-relation="${esc(e.relation)}" data-text="${esc((titleOf(e) + ' ' + e.description).toLowerCase())}"${e.role === 'primary' ? '' : ' class="cross"'}>
          <a href="${connectionSlug(e.id)}.html"><span class="pair-line">${esc(byId[e.from].label)} <span aria-hidden="true">→</span> ${esc(byId[e.to].label)}</span><strong>${esc(titleOf(e))}</strong><span class="desc">${esc(e.description)}</span>${certaintyChip(e.epistemicClass)}</a>
        </li>`).join('')}
      </ul>
    </section>`;
  }).join('');
  const side = edges.filter(e => e.role !== 'primary').length;
  return `${HEAD('How the Tree connects — AI Freedom Trust Federation', `${edges.length} connections between the stages of the Tree of Emergence, each explained in plain language with how sure we are about it.`, 'connections/')}
<body class="hub" data-part="seed">
${siteHeader({ depth: '../', section: 'explore' })}
  <main id="main">
    <nav class="crumbs" aria-label="You are here"><a href="../tree/index.html">The Tree</a> <span aria-hidden="true">›</span> <span aria-current="page">Connections</span></nav>
    <section class="conn-hero">
      <p class="part-label">Explore</p>
      <h1>How the Tree connects</h1>
      <p class="lede">The Tree of Emergence is not just a list of stages — each one grows out of others. Here are all ${edges.length} connections, from the universe to life, minds, tools and hopes, each on its own page.</p>
      <p class="hub-note">${edges.length - side} are main paths of growth; ${side} are side connections between different parts of the Tree (shown with a dashed border). Each one says how sure we are about it.</p>
    </section>

    <section class="finder" aria-label="Find a connection">
      <label class="search"><span>Find a connection</span><input type="search" id="find" placeholder="Try “life”, “language” or “AI”" autocomplete="off"></label>
      <div class="filters" role="group" aria-label="Show only">${filters}</div>
      <p class="found" id="found" role="status" aria-live="polite">${edges.length} connections</p>
    </section>
${sections}
  </main>
${FOOTER()}
  <script type="module" src="connections.js"></script>
</body>
</html>
`;
}

// ------------------------------------------------------------------- write
export function build() {
  const files = { 'index.html': hubPage() };
  edges.forEach((e, i) => { files[`${connectionSlug(e.id)}.html`] = connectionPage(e, i); });
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = build();
  const check = process.argv.includes('--check');
  const stale = [];
  if (!check) mkdirSync(OUT, { recursive: true });
  for (const [name, html] of Object.entries(files)) {
    const path = join(OUT, name);
    if (check) { if (!existsSync(path) || readFileSync(path, 'utf8') !== html) stale.push(name); }
    else writeFileSync(path, html);
  }
  const extra = existsSync(OUT) ? readdirSync(OUT).filter(f => f.endsWith('.html') && !files[f]) : [];
  if (check) {
    if (stale.length || extra.length) {
      console.error(`connections/ is stale: ${[...stale, ...extra.map(f => f + ' (orphan)')].join(', ')}\nRun: node scripts/build-connection-pages.mjs`);
      process.exit(1);
    }
    console.log(`connections/ is current: ${Object.keys(files).length} pages`);
  } else console.log(`wrote ${Object.keys(files).length} pages to connections/${extra.length ? `; orphans: ${extra.join(', ')}` : ''}`);
}
