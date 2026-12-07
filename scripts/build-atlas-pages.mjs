#!/usr/bin/env node
// Generate the public "Living Atlas" pages (/living-atlas/) from the canonical
// AIFT-Genesis Living Atlas manifest vendored in data/living-atlas/.
//
// One hub page plus one page per Atlas entity. Every description, type,
// status, claim boundary, Tree mapping, link and source comes from the
// manifest and is shown verbatim; status labels are never reworded. This
// script only adds plain-language framing for newcomers (headings and short
// explanations of what each section means).
//
//   node scripts/build-atlas-pages.mjs          # write living-atlas/*.html
//   node scripts/build-atlas-pages.mjs --check  # fail if living-atlas/ is stale
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { esc, head, siteHeader, siteFooter, worksSlug } from './site-shell.mjs';
import { PARTS, CERTAINTY } from './build-tree-pages.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'living-atlas');
export const SOURCE_COMMIT = '78f36a2';
const SOURCE_REPO = 'https://github.com/AIFreedomTrustFederation/AIFT-Genesis';
export const atlas = JSON.parse(readFileSync(join(ROOT, 'data/living-atlas/living-atlas.manifest.json'), 'utf8'));
const tree = JSON.parse(readFileSync(join(ROOT, 'data/tree-of-emergence/tree.manifest.json'), 'utf8'));

// ----------------------------------------------------------------- helpers
const entities = atlas.entities;
const mappings = atlas.treeMappings;
const types = atlas.entityTypes;
const relations = atlas.mappingRelations;
const nodeById = Object.fromEntries(tree.nodes.map(n => [n.id, n]));
const refs = Object.fromEntries(atlas.sourceRefs.map(r => [r.id, r]));
export const entitySlug = id => id.replace(/[^a-z0-9-]/g, '-');
/** Absolute URL for an Atlas source reference (relative ones live in AIFT-Genesis). */
export const refUrl = uri => /^https?:\/\//.test(uri) ? uri : `${SOURCE_REPO}/blob/${SOURCE_COMMIT}/${uri}`;
/** Tree mappings for one Atlas entity, or for one Tree stage. */
export const mappingsFor = entityId => mappings.filter(m => m.atlasEntityId === entityId);
export const mappingsForStage = nodeId => mappings.filter(m => m.treeNodeId === nodeId);
const WORKS_DIR = join(ROOT, 'data/our-works');
const worksRepos = existsSync(WORKS_DIR) ? readdirSync(WORKS_DIR, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name) : [];
/** The /works/ page for an Atlas entry whose link is a Federation repository with its own page, if any. */
export const worksPageFor = e => {
  const repo = worksRepos.find(r => (e.links ?? []).some(l => l.uri === `https://github.com/AIFreedomTrustFederation/${r}`));
  return repo ? `../works/${worksSlug(repo)}.html` : null;
};
const partOf = n => PARTS[n?.metadata?.part] ?? PARTS.branches;

const HEAD = (title, description, canonicalPath) => head({ title, description, canonicalPath, depth: '../', styles: ['../tree/tree.css', '../connections/connections.css', 'atlas.css'] });
const FOOTER = () => siteFooter({ depth: '../', note: 'The Living Atlas is kept by the AI Freedom Trust Federation in AIFT-Genesis. Every description, status and limit on these pages is copied from it word for word; only the headings and short explanations are written for newcomers.', links: [['index.html', 'The Living Atlas'], [`${SOURCE_REPO}/blob/${SOURCE_COMMIT}/civilization/LIVING_ATLAS.md`, 'Read the original Atlas document']] });

const code = s => `<code>${esc(s)}</code>`;
const typeChip = t => `<span class="atlas-type">${esc(types[t]?.label ?? t)}</span>`;
const certaintyChip = c => {
  const k = CERTAINTY[c] ?? { label: c, tone: 'view' };
  return `<span class="certainty" data-tone="${k.tone}">${esc(k.label)}</span>`;
};

// ------------------------------------------------------------ entity page
function entityPage(e, index) {
  const type = types[e.type] ?? { label: e.type, definition: '' };
  const maps = mappingsFor(e.id);
  const stages = maps.map(m => nodeById[m.treeNodeId]).filter(Boolean);
  const partsSeen = [...new Map(stages.map(n => [n.metadata?.part, partOf(n)])).values()];
  const prev = entities[index - 1], next = entities[index + 1];
  const sources = (e.sourceRefs ?? []).map(id => refs[id]).filter(Boolean);
  const boundary = e.metadata?.claimBoundary;
  return `${HEAD(`${e.label} — The Living Atlas`, `${e.label}: ${e.description}`, `living-atlas/${entitySlug(e.id)}`)}
<body data-part="${esc(stages[0]?.metadata?.part ?? 'leaves')}">
${siteHeader({ depth: '../', section: 'explore' })}
  <main id="main">
    <nav class="crumbs" aria-label="You are here"><a href="../tree/index.html">The Tree</a> <span aria-hidden="true">›</span> <a href="index.html">The Living Atlas</a> <span aria-hidden="true">›</span> <span aria-current="page">${esc(e.label)}</span></nav>
    <section class="stage-hero">
      <div class="stage-text">
        <p class="part-label">In the Living Atlas · ${esc(type.label)}</p>
        <h1>${esc(e.label)}</h1>
        <p class="lede">${esc(e.description)}</p>
        <div class="sure">
          <h2>Where it stands</h2>
          <dl class="facts">
            <dt>Status in the Atlas</dt><dd>${code(e.status)}</dd>
            <dt>Evidence you can check</dt><dd>${code(e.evidenceStatus)}</dd>
            <dt>Who can see it</dt><dd>${code(e.visibility)}</dd>
          </dl>
          <p class="note">These labels are copied exactly as the Atlas records them.</p>
          ${boundary ? `<h3>What this does not claim</h3>
          <p class="boundary">${esc(boundary)}</p>` : ''}
        </div>
      </div>
      <figure class="stage-tree pair-tree" data-phases="${partsSeen.map(p => p.phase).join(',')}" data-labels="${esc(partsSeen.map(p => p.name).join('|'))}">
        <canvas class="tree-canvas" role="img" aria-label="The Tree of Emergence with ${esc(partsSeen.map(p => p.name.toLowerCase()).join(' and '))} marked, where ${esc(e.label)} appears."></canvas>
        <figcaption>${esc(e.label)} appears in ${esc(partsSeen.map(p => p.name.toLowerCase()).join(' and '))} of the Tree.</figcaption>
      </figure>
    </section>

    <section class="what-kind">
      <h2>What kind of thing is this?</h2>
      <p>${typeChip(e.type)} ${esc(type.definition)}</p>
    </section>

    <section class="in-tree" aria-label="Where ${esc(e.label)} shows up in the Tree">
      <h2>Where it shows up in the Tree</h2>
      <p class="muted">The Tree of Emergence says what things mean. The Atlas says what exists today that carries that meaning, and how.</p>
      <ul class="relations">${maps.map(m => {
        const n = nodeById[m.treeNodeId];
        const rel = relations[m.relation] ?? { label: m.relation, definition: '' };
        return `
        <li><span class="verb">${esc(rel.label)}</span> <a class="stage-chip" href="../tree/${esc(n.id)}.html" data-part="${esc(n.metadata?.part)}">${esc(n.label)}</a> ${certaintyChip(n.epistemicClass)}
          <p>${esc(m.description)}</p>
          <p class="rel-def">${esc(rel.label)}: ${esc(rel.definition)}</p></li>`;
      }).join('')}
      </ul>
    </section>

    ${e.links?.length ? `<section class="visit">
      <h2>Visit it</h2>
      <ul>${e.links.map(l => `<li><a href="${esc(l.uri)}">${esc(l.label)}</a> <span class="muted">${esc(l.uri.replace(/^https:\/\//, ''))}</span></li>`).join('')}${worksPageFor(e) ? `<li><a href="${worksPageFor(e)}">Read how the project describes itself</a> <span class="muted">Our works</span></li>` : ''}</ul>
    </section>` : ''}

    <nav class="walk" aria-label="Walk the Atlas">
      ${prev ? `<a class="walk-prev" href="${entitySlug(prev.id)}.html"><span>Previous</span>${esc(prev.label)}</a>` : '<span></span>'}
      <a class="walk-all" href="index.html">The whole Atlas</a>
      ${next ? `<a class="walk-next" href="${entitySlug(next.id)}.html"><span>Next</span>${esc(next.label)}</a>` : '<span></span>'}
    </nav>

    <section class="sources">
      <h2>Where this comes from</h2>
      <ul>${sources.map(s => `<li><a href="${esc(refUrl(s.uri))}">${esc(s.label)}</a></li>`).join('')}
        <li><a href="${SOURCE_REPO}/blob/${SOURCE_COMMIT}/manifests/living-atlas.manifest.json">The Living Atlas record (AIFT-Genesis)</a></li></ul>
    </section>
  </main>
${FOOTER()}
  <script type="module" src="atlas.js"></script>
</body>
</html>
`;
}

// ---------------------------------------------------------------- hub page
function hubPage() {
  const counts = {};
  for (const e of entities) counts[e.type] = (counts[e.type] ?? 0) + 1;
  const filters = Object.entries(types).filter(([k]) => counts[k]).map(([k, v]) =>
    `<button type="button" class="filter" data-filter="${esc(k)}" aria-pressed="false">${esc(v.label)} <span>${counts[k]}</span></button>`).join('');
  const b = atlas.boundaries;
  return `${HEAD('The Living Atlas — AI Freedom Trust Federation', `${entities.length} things that exist today — repositories, papers, services and more — and where each one shows up in the Tree of Emergence.`, 'living-atlas/')}
<body class="hub" data-part="leaves">
${siteHeader({ depth: '../', section: 'explore' })}
  <main id="main">
    <nav class="crumbs" aria-label="You are here"><a href="../tree/index.html">The Tree</a> <span aria-hidden="true">›</span> <span aria-current="page">The Living Atlas</span></nav>
    <section class="conn-hero">
      <p class="part-label">Explore</p>
      <h1>The Living Atlas</h1>
      <p class="lede">The Tree of Emergence describes ideas. The Living Atlas lists real things you can look at today — code, papers, services — and shows where each one fits on the Tree. ${entities.length} are recorded so far, each on its own page.</p>
      <p class="hub-note">Every page says what the thing is, its status exactly as recorded, and what it does not claim. The Atlas itself is marked ${code(atlas.status)} (version ${esc(atlas.atlasVersion)}).</p>
    </section>

    <section class="layers" aria-label="How the Atlas fits with the Tree">
      <h2>Three layers, kept apart</h2>
      <dl>
        <dt>What things mean</dt><dd>${esc(b.canonicalMeaning)}</dd>
        <dt>What exists today</dt><dd>${esc(b.instantiatedReality)}</dd>
        <dt>What is running right now</dt><dd>${esc(b.observedRuntime)}</dd>
      </dl>
    </section>

    <section class="finder" aria-label="Find something in the Atlas">
      <label class="search"><span>Find something</span><input type="search" id="find" placeholder="Try “paper”, “wallet” or “Tree”" autocomplete="off"></label>
      <div class="filters" role="group" aria-label="Show only">${filters}</div>
      <p class="found" id="found" role="status" aria-live="polite">${entities.length} entries</p>
    </section>

    <section class="part">
      <ul class="cards">${entities.map(e => {
        const stages = mappingsFor(e.id).map(m => nodeById[m.treeNodeId]?.label).filter(Boolean);
        return `
        <li data-type="${esc(e.type)}" data-text="${esc([e.label, e.shortLabel, e.description, ...(e.tags ?? [])].join(' ').toLowerCase())}">
          <a href="${entitySlug(e.id)}.html">${typeChip(e.type)}<strong>${esc(e.label)}</strong><span class="desc">${esc(e.description)}</span><span class="on-tree">On the Tree: ${esc(stages.join(', '))}</span>${code(e.status)}</a>
        </li>`;
      }).join('')}
      </ul>
    </section>
  </main>
${FOOTER()}
  <script type="module" src="atlas.js"></script>
</body>
</html>
`;
}

// ------------------------------------------------------------------- write
export function build() {
  const files = { 'index.html': hubPage() };
  entities.forEach((e, i) => { files[`${entitySlug(e.id)}.html`] = entityPage(e, i); });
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
      console.error(`living-atlas/ is stale: ${[...stale, ...extra.map(f => f + ' (orphan)')].join(', ')}\nRun: node scripts/build-atlas-pages.mjs`);
      process.exit(1);
    }
    console.log(`living-atlas/ is current: ${Object.keys(files).length} pages`);
  } else console.log(`wrote ${Object.keys(files).length} pages to living-atlas/${extra.length ? `; orphans: ${extra.join(', ')}` : ''}`);
}
