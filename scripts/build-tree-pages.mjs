#!/usr/bin/env node
// Generate the public "Tree of Emergence" pages (/tree/) from the canonical
// AIFT-Genesis tree manifest vendored in data/tree-of-emergence/.
//
// One hub page plus one page per stage. Every description, relationship and
// source comes from the manifest; this script only adds plain-language framing
// for newcomers (part introductions, certainty labels, relationship verbs).
//
//   node scripts/build-tree-pages.mjs          # write tree/*.html
//   node scripts/build-tree-pages.mjs --check  # fail if tree/ is stale
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { esc, head, siteHeader, siteFooter } from './site-shell.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'tree');
const SOURCE_COMMIT = '78f36a2';
const SOURCE_REPO = 'https://github.com/AIFreedomTrustFederation/AIFT-Genesis';
const manifest = JSON.parse(readFileSync(join(ROOT, 'data/tree-of-emergence/tree.manifest.json'), 'utf8'));
// Living Atlas (same Genesis commit): real things that carry each stage today.
const atlas = JSON.parse(readFileSync(join(ROOT, 'data/living-atlas/living-atlas.manifest.json'), 'utf8'));
const atlasEntity = Object.fromEntries(atlas.entities.map(e => [e.id, e]));

// ------------------------------------------------------------ plain language
export const PARTS = {
  seed: { name: 'The Seed', phase: 0.995, intro: 'Where the Tree begins: the source that everything else grows from.' },
  roots: { name: 'The Roots', phase: 0.82, intro: 'The physical universe — space, energy, matter and stars — that holds everything up.' },
  trunk: { name: 'The Trunk', phase: 0.05, intro: 'Chemistry becomes life: the strong, shared column every living thing depends on.' },
  branches: { name: 'The Branches', phase: 0.11, intro: 'Life spreads out into plants, animals, minds, language and culture.' },
  leaves: { name: 'The Leaves', phase: 0.17, intro: 'What people make and learn: writing, science, tools, machines, computers and AI.' },
  fruit: { name: 'The Fruit', phase: 0.235, intro: 'What the Federation hopes to grow: people and intelligence working together, freely and fairly.' },
  newSeeds: { name: 'New Seeds', phase: 0.42, intro: 'What could grow next — possibilities that are not promised, only planted.' },
};

export const CERTAINTY = {
  'empirical': { label: 'Observed fact', tone: 'solid', say: 'We can observe and measure this. It does not claim to be the final explanation.' },
  'scientific-consensus': { label: 'Widely accepted science', tone: 'solid', say: 'Most scientists today agree on this, at the level described here.' },
  'active-research': { label: 'Open scientific question', tone: 'open', say: 'Scientists are actively studying this. The exact details are not settled yet.' },
  'interpretive': { label: 'One way of seeing it', tone: 'view', say: 'A way of connecting ideas and giving them meaning — not a scientific proof.' },
  'philosophical': { label: 'Philosophy', tone: 'view', say: 'A way of thinking about what exists, what we can know, and what matters.' },
  'doctrinal': { label: 'A Federation belief', tone: 'belief', say: 'Part of the Federation’s spiritual and covenant language. It is a belief, not a scientific finding.' },
  'engineering': { label: 'Built technology', tone: 'built', say: 'A real technical design, tool or system that people build and use.' },
  'prototype': { label: 'Early experiment', tone: 'open', say: 'Being built or tried out. It is not a finished, mature system.' },
  'architectural': { label: 'Design in progress', tone: 'view', say: 'A planned way for systems to fit together. It describes intended design.' },
  'aspirational': { label: 'A hope for the future', tone: 'hope', say: 'Something the Federation hopes for. It is not promised or already complete.' },
};

export const DOMAINS = {
  'metaphysical-doctrinal': 'Meaning and belief', 'physical': 'The physical universe', 'chemical': 'Chemistry',
  'biological': 'Life', 'ecological': 'Living systems', 'cognitive': 'Minds', 'human-cultural': 'Human culture',
  'technological': 'Technology', 'ai': 'Artificial intelligence', 'federation': 'The Federation', 'future': 'The future',
};

export const RELATION = {
  emerges_from: ['Emerges from', 'Gives rise to'], branches_from: ['Branches from', 'Branches into'],
  enables: ['Made possible by', 'Makes possible'], influences: ['Shaped by', 'Shapes'],
  contains: ['Part of', 'Contains'], implements: ['Built on', 'Is built into'],
  depends_on: ['Depends on', 'Supports'], federates_with: ['Works together with', 'Works together with'],
};

// ----------------------------------------------------------------- helpers
const nodes = manifest.nodes;
const byId = Object.fromEntries(nodes.map(n => [n.id, n]));
const refs = Object.fromEntries(manifest.sourceRefs.map(r => [r.id, r]));
const partOrder = manifest.parts;
const ordered = partOrder.flatMap(p => nodes.filter(n => n.metadata?.part === p));
const slug = id => id.replace(/[^a-z0-9-]/g, '-');
/** File name (without .html) of the /connections/ page for a manifest edge. */
export const connectionSlug = edgeId => slug(edgeId.replace(/^e-/, ''));

// Plain-English lists of edges into and out of a stage.
function relations(id) {
  const into = [], out = [];
  for (const e of manifest.edges) {
    const rel = RELATION[e.relation] ?? [e.relation, e.relation];
    if (e.to === id && byId[e.from]) into.push({ node: byId[e.from], verb: rel[0], text: e.description, primary: e.role === 'primary', edge: e.id });
    if (e.from === id && byId[e.to]) out.push({ node: byId[e.to], verb: rel[1], text: e.description, primary: e.role === 'primary', edge: e.id });
  }
  return { into, out };
}

const HEAD = (title, description, canonicalPath, depth) => head({ title, description, canonicalPath, depth, styles: ['tree.css'] });
const SITE_HEADER = depth => siteHeader({ depth, section: 'tree' });
const FOOTER = depth => siteFooter({ depth, note: 'The Tree of Emergence is shared by the AI Freedom Trust Federation as a way of seeing how everything is connected. It mixes science, philosophy, belief and hope — each page tells you which is which.', links: [[`${SOURCE_REPO}/blob/${SOURCE_COMMIT}/civilization/TREE_OF_EMERGENCE.md`, 'Read the original Tree document']] });

const certaintyChip = c => {
  const k = CERTAINTY[c] ?? { label: c, tone: 'view' };
  return `<span class="certainty" data-tone="${k.tone}">${esc(k.label)}</span>`;
};

// -------------------------------------------------------------- stage page
function stagePage(node, index) {
  const part = PARTS[node.metadata?.part] ?? PARTS.branches;
  const cert = CERTAINTY[node.epistemicClass] ?? { label: node.epistemicClass, say: '' };
  const { into, out } = relations(node.id);
  const prev = ordered[index - 1], next = ordered[index + 1];
  const link = (n, cls = '') => `<a class="stage-chip ${cls}" href="${slug(n.id)}.html" data-part="${esc(n.metadata?.part)}">${esc(n.label)}</a>`;
  const relList = (list, empty) => list.length ? `<ul class="relations">${list.map(r => `
          <li${r.primary ? '' : ' class="cross"'}><span class="verb">${esc(r.verb)}</span> ${link(r.node)}<p>${esc(r.text)}</p><a class="how" href="../connections/${connectionSlug(r.edge)}.html">How they connect →</a></li>`).join('')}
        </ul>` : `<p class="muted">${empty}</p>`;
  const sources = (node.sourceRefs ?? []).map(id => refs[id]).filter(Boolean);
  const boundary = node.metadata?.claimBoundary;
  const inAtlas = atlas.treeMappings.filter(m => m.treeNodeId === node.id && atlasEntity[m.atlasEntityId]);
  return `${HEAD(`${node.label} — The Tree of Emergence`, `${node.label}: ${node.description}`, `tree/${slug(node.id)}`, '../')}
<body data-part="${esc(node.metadata?.part)}" data-phase="${part.phase}">
${SITE_HEADER('../')}
  <main id="main">
    <nav class="crumbs" aria-label="You are here"><a href="index.html">The Tree</a> <span aria-hidden="true">›</span> <a href="index.html#${esc(node.metadata?.part)}">${esc(part.name)}</a> <span aria-hidden="true">›</span> <span aria-current="page">${esc(node.label)}</span></nav>
    <section class="stage-hero">
      <div class="stage-text">
        <p class="part-label">${esc(part.name)} · ${esc(DOMAINS[node.domain] ?? node.domain)}</p>
        <h1>${esc(node.label)}</h1>
        <p class="lede">${esc(node.description)}</p>
        <div class="sure">
          <h2>How sure are we?</h2>
          ${certaintyChip(node.epistemicClass)}
          <p>${esc(cert.say)}</p>
          ${boundary ? `<p class="boundary">${esc(boundary)}</p>` : ''}
        </div>
      </div>
      <figure class="stage-tree">
        <canvas class="tree-canvas" role="img" aria-label="The Tree of Emergence with ${esc(node.label)} marked in ${esc(part.name.toLowerCase())}."></canvas>
        <figcaption>${esc(node.label)} grows in ${esc(part.name.toLowerCase())}. ${esc(part.intro)}</figcaption>
      </figure>
    </section>

    <section class="paths" aria-label="How ${esc(node.label)} connects">
      <div>
        <h2>Grows from</h2>
        ${relList(into, node.id === 'energence' ? 'Nothing — this is where the Tree begins.' : 'No earlier stage is recorded yet.')}
      </div>
      <div>
        <h2>Leads to</h2>
        ${relList(out, 'Nothing yet — this is one of the newest tips of the Tree.')}
      </div>
    </section>

    ${inAtlas.length ? `<section class="in-atlas" aria-label="${esc(node.label)} in the Living Atlas">
      <h2>In the Living Atlas</h2>
      <p class="muted">Real things you can look at today that carry this stage, as recorded in the Living Atlas.</p>
      <ul class="relations">${inAtlas.map(m => `
          <li><span class="verb">${esc(atlas.mappingRelations[m.relation]?.label ?? m.relation)}</span> <a class="stage-chip" href="../living-atlas/${esc(atlasEntity[m.atlasEntityId].id)}.html">${esc(atlasEntity[m.atlasEntityId].label)}</a><p>${esc(m.description)}</p></li>`).join('')}
        </ul>
    </section>

    ` : ''}<nav class="walk" aria-label="Walk the Tree">
      ${prev ? `<a class="walk-prev" href="${slug(prev.id)}.html"><span>Previous</span>${esc(prev.label)}</a>` : '<span></span>'}
      <a class="walk-all" href="index.html">See the whole Tree</a>
      ${next ? `<a class="walk-next" href="${slug(next.id)}.html"><span>Next</span>${esc(next.label)}</a>` : '<span></span>'}
    </nav>

    ${sources.length ? `<section class="sources">
      <h2>Where this comes from</h2>
      <ul>${sources.map(s => `<li><a href="${SOURCE_REPO}/blob/${SOURCE_COMMIT}/${esc(s.uri)}">${esc(s.label)}</a></li>`).join('')}</ul>
    </section>` : ''}
  </main>
${FOOTER('../')}
  <script type="module" src="tree.js"></script>
</body>
</html>
`;
}

// ---------------------------------------------------------------- hub page
function hubPage() {
  const counts = {};
  for (const n of nodes) counts[n.epistemicClass] = (counts[n.epistemicClass] ?? 0) + 1;
  const filters = Object.entries(CERTAINTY).filter(([k]) => counts[k]).map(([k, v]) =>
    `<button type="button" class="filter" data-filter="${k}" aria-pressed="false">${esc(v.label)} <span>${counts[k]}</span></button>`).join('');
  const sections = partOrder.map(p => {
    const part = PARTS[p];
    const list = nodes.filter(n => n.metadata?.part === p);
    if (!list.length) return '';
    return `
    <section class="part" id="${esc(p)}" data-part="${esc(p)}" style="--phase:${part.phase}">
      <header><h2>${esc(part.name)}</h2><p>${esc(part.intro)}</p></header>
      <ul class="cards">${list.map(n => `
        <li data-certainty="${esc(n.epistemicClass)}" data-text="${esc((n.label + ' ' + n.description).toLowerCase())}">
          <a href="${slug(n.id)}.html"><strong>${esc(n.label)}</strong><span class="desc">${esc(n.description)}</span>${certaintyChip(n.epistemicClass)}</a>
        </li>`).join('')}
      </ul>${p === 'fruit' ? `
      <section id="living-fruits" aria-labelledby="living-fruits-title">
        <h3 id="living-fruits-title">Living fruit · Mysterion Cortex</h3>
        <p class="hub-note">Explore the Federation’s living knowledge and its connections. This application is a practical expression of distributed knowledge, distinct from the 55 stages of the Tree.</p>
        <p><a class="begin" href="https://mysterion.aifreedomtrust.com/">Open Mysterion Cortex →</a></p>
        <p class="hub-more"><a href="distributed-knowledge.html">Explore the related stage: Distributed Knowledge →</a></p>
      </section>` : ''}
    </section>`;
  }).join('');
  return `${HEAD('The Tree of Emergence — AI Freedom Trust Federation', `Explore ${nodes.length} stages of the Tree of Emergence, from the first seed to the future, and see how sure we are about each one.`, 'tree/', '../')}
<body class="hub" data-phase="0.995">
${SITE_HEADER('../')}
  <main id="main">
    <section class="hub-hero">
      <div class="hub-text">
        <p class="part-label">Explore</p>
        <h1>The Tree of Emergence</h1>
        <p class="lede">One way of seeing how everything is connected — from the universe, to life, to minds, to the tools we build and what we hope to grow together. ${nodes.length} stages, each with its own page.</p>
        <p class="hub-note">Some stages are science, some are philosophy or belief, and some are hopes. Each one is labelled, so you always know which is which.</p>
        <a class="begin" href="${slug(ordered[0].id)}.html">Start at the seed →</a>
        <p class="hub-more"><a href="../connections/index.html">Or see how the stages connect — ${manifest.edges.length} connections, each explained →</a></p>
        <p class="hub-more"><a href="../living-atlas/index.html">Or see what exists today in the Living Atlas — ${atlas.entities.length} real projects, papers and services →</a></p>
        <p class="hub-more"><a href="#living-fruits">Explore a living fruit — Mysterion Cortex →</a></p>
      </div>
      <figure class="stage-tree hub-tree">
        <canvas class="tree-canvas" role="img" aria-label="The Tree of Emergence: red roots, a green base, a blue and violet crown."></canvas>
      </figure>
    </section>

    <section class="finder" aria-label="Find a stage">
      <label class="search"><span>Find a stage</span><input type="search" id="find" placeholder="Try “language”, “stars” or “AI”" autocomplete="off"></label>
      <div class="filters" role="group" aria-label="Show only">${filters}</div>
      <p class="found" id="found" role="status" aria-live="polite">${nodes.length} stages</p>
    </section>
${sections}
  </main>
${FOOTER('../')}
  <script type="module" src="tree.js"></script>
</body>
</html>
`;
}

// ------------------------------------------------------------------- write
export function build() {
  const files = { 'index.html': hubPage() };
  ordered.forEach((n, i) => { files[`${slug(n.id)}.html`] = stagePage(n, i); });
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
      console.error(`tree/ is stale: ${[...stale, ...extra.map(f => f + ' (orphan)')].join(', ')}\nRun: node scripts/build-tree-pages.mjs`);
      process.exit(1);
    }
    console.log(`tree/ is current: ${Object.keys(files).length} pages`);
  } else console.log(`wrote ${Object.keys(files).length} pages to tree/${extra.length ? `; orphans: ${extra.join(', ')}` : ''}`);
}
