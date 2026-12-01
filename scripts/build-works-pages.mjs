#!/usr/bin/env node
// Generate the public "Our works" pages (/works/): one page per PUBLIC
// Federation repository, built only from that repository's own README.md and
// aift.repo.json, vendored unmodified in data/our-works/<Repository>/.
//
// The title, summary, "at a glance" table, opening paragraphs and section list
// are copied from the README verbatim (inline links, bold and code kept). The
// layer comes from aift.repo.json. This script only adds plain-language
// framing for newcomers (headings and short notes). It never states maturity,
// status or achievements beyond what the README itself says.
//
//   node scripts/build-works-pages.mjs          # write works/*.html
//   node scripts/build-works-pages.mjs --check  # fail if works/ is stale
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { esc, head, siteHeader, siteFooter, worksSlug } from './site-shell.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'works');
const DATA = join(ROOT, 'data/our-works');
const ORG = 'https://github.com/AIFreedomTrustFederation';
/** Never published, whatever is vendored. */
export const PRIVATE = ['tastycutz', 'repo-brainstorm-backend-forge', 'c-848263'];
/** Public repositories with a page, in the order of the portal's project map, and the commit each copy was taken at. */
export const WORKS = [
  { repo: 'AI-Freedom-Trust', commit: 'dc2acf6' },
  { repo: 'AIFT-Genesis', commit: '78f36a2' },
  { repo: 'AIFT-Runtime', commit: 'bc42fa2' },
  { repo: 'www.aifreedomtrust.com', commit: '97cd281' },
];

const atlas = JSON.parse(readFileSync(join(ROOT, 'data/living-atlas/living-atlas.manifest.json'), 'utf8'));
const atlasSlug = id => id.replace(/[^a-z0-9-]/g, '-');

// ------------------------------------------------------------ README parsing
/** Pull the newcomer-facing parts out of a Federation README. */
export function parseReadme(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const title = lines.find(l => /^# /.test(l))?.slice(2).trim();
  const summary = lines.find(l => /^\*\*.+\*\*$/.test(l.trim()))?.trim().slice(2, -2);
  const tableStart = lines.findIndex(l => l.startsWith('|'));
  let i = tableStart;
  const table = [];
  for (; i < lines.length && lines[i].startsWith('|'); i++) {
    const m = lines[i].match(/^\|\s*(.*?)\s*\|\s*(.*?)\s*\|$/);
    if (!m || /^-+$/.test(m[1]) || i === tableStart) continue;
    table.push([m[1], m[2]]);
  }
  const rule = lines.findIndex((l, j) => j > i && l.trim() === '---');
  const intro = lines.slice(i, rule).join('\n').split(/\n\s*\n/).map(p => p.trim().replace(/\s*\n\s*/g, ' ')).filter(Boolean);
  const sections = lines.filter(l => /^## /.test(l)).map(l => l.slice(3).trim());
  return { title, summary, table, intro, sections };
}

/** GitHub's heading anchor for a README section. */
export const anchor = h => h.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

/** Markdown inline text with links, bold and code reduced to plain words (used by tests). */
export const plain = s => s.replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1').replace(/\*\*/g, '').replace(/`/g, '');

/** Render inline Markdown (links, **bold**, `code`) safely; relative links resolve into the repository at its commit. */
export function inline(s, base) {
  const url = u => /^https?:\/\//.test(u) ? u : u.startsWith('#') ? `${base}#${u.slice(1)}` : `${base.replace(/\/blob\/([^/]+)\/README\.md$/, '/blob/$1/')}${u}`;
  return s.split(/(\[[^\]]+\]\([^)\s]+\)|`[^`]+`|\*\*[^*]+\*\*)/).map(t => {
    let m;
    if ((m = t.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/))) return `<a href="${esc(url(m[2]))}">${inline(m[1], base)}</a>`;
    if ((m = t.match(/^`([^`]+)`$/))) return `<code>${esc(m[1])}</code>`;
    if ((m = t.match(/^\*\*([^*]+)\*\*$/))) return `<strong>${inline(m[1], base)}</strong>`;
    return esc(t);
  }).join('');
}

export const works = WORKS.filter(w => !PRIVATE.includes(w.repo)).map(w => {
  const dir = join(DATA, w.repo);
  const readme = readFileSync(join(dir, 'README.md'), 'utf8');
  const meta = JSON.parse(readFileSync(join(dir, 'aift.repo.json'), 'utf8'));
  const repoUrl = `${ORG}/${w.repo}`;
  const readmeUrl = `${repoUrl}/blob/${w.commit}/README.md`;
  const atlasEntity = atlas.entities.find(e => (e.links ?? []).some(l => l.uri === repoUrl));
  return { ...w, slug: worksSlug(w.repo), meta, repoUrl, readmeUrl, atlasEntity, ...parseReadme(readme) };
});

// ----------------------------------------------------------------- pages
const HEAD = (title, description, canonicalPath) => head({ title, description, canonicalPath, depth: '../', styles: ['../tree/tree.css', '../connections/connections.css', '../living-atlas/atlas.css', 'works.css'] });
const FOOTER = () => siteFooter({ depth: '../', note: 'Each project describes itself in its own repository. These pages copy that description word for word; only the headings and short notes are written for newcomers.', links: [['index.html', 'Our works'], ['../living-atlas/index.html', 'The Living Atlas']] });
const layerChip = l => `<span class="atlas-type">${esc(l)}</span>`;

function workPage(w, index) {
  const prev = works[index - 1], next = works[index + 1];
  return `${HEAD(`${w.repo} — Our works`, `${w.repo}: ${plain(w.summary)}`, `works/${w.slug}`)}
<body data-part="branches">
${siteHeader({ depth: '../', section: 'works' })}
  <main id="main">
    <nav class="crumbs" aria-label="You are here"><a href="index.html">Our works</a> <span aria-hidden="true">›</span> <span aria-current="page">${esc(w.repo)}</span></nav>
    <section class="work-hero">
      <p class="part-label">Our works · layer <code>${esc(w.meta.layer)}</code></p>
      <h1>${inline(w.title, w.readmeUrl)}</h1>
      <p class="lede">${inline(w.summary, w.readmeUrl)}</p>
    </section>

    <section class="own-words">
      <h2>In its own words</h2>
      ${w.intro.map(p => `<p>${inline(p, w.readmeUrl)}</p>`).join('\n      ')}
      <p class="note">Copied word for word from the opening of the project's README (commit <code>${esc(w.commit)}</code>).</p>
    </section>

    <section class="sure glance">
      <h2>At a glance</h2>
      <dl class="facts">${w.table.map(([k, v]) => `
        <dt>${inline(k, w.readmeUrl)}</dt><dd>${inline(v, w.readmeUrl)}</dd>`).join('')}
      </dl>
      <p class="note">This table is the project's own, copied exactly.</p>
    </section>

    <section class="covers">
      <h2>What its README covers</h2>
      <p class="muted">The full README goes much further. Each part opens on GitHub.</p>
      <ol>${w.sections.map(s => `
        <li><a href="${esc(`${w.readmeUrl}#${anchor(s)}`)}">${esc(s)}</a></li>`).join('')}
      </ol>
    </section>

    ${w.atlasEntity ? `<section class="visit">
      <h2>Also in the Living Atlas</h2>
      <p class="muted">The Living Atlas shows where this project fits on the Tree of Emergence and what it does not claim.</p>
      <ul><li><a href="../living-atlas/${esc(atlasSlug(w.atlasEntity.id))}.html">${esc(w.atlasEntity.label)}</a></li></ul>
    </section>` : ''}

    <nav class="walk" aria-label="Walk our works">
      ${prev ? `<a class="walk-prev" href="${prev.slug}.html"><span>Previous</span>${esc(prev.repo)}</a>` : '<span></span>'}
      <a class="walk-all" href="index.html">All our works</a>
      ${next ? `<a class="walk-next" href="${next.slug}.html"><span>Next</span>${esc(next.repo)}</a>` : '<span></span>'}
    </nav>

    <section class="sources">
      <h2>Read it at the source</h2>
      <ul>
        <li><a href="${esc(w.repoUrl)}">${esc(w.repo)} on GitHub</a></li>
        <li><a href="${esc(w.readmeUrl)}">The full README (commit ${esc(w.commit)})</a></li>
        <li><a href="${esc(`${w.repoUrl}/blob/${w.commit}/aift.repo.json`)}">Its Federation registration file, aift.repo.json</a></li>
      </ul>
    </section>
  </main>
${FOOTER()}
</body>
</html>
`;
}

function hubPage() {
  return `${HEAD('Our works — AI Freedom Trust Federation', `The Federation's public projects, each described in its own words: ${works.map(w => w.repo).join(', ')}.`, 'works/')}
<body class="hub" data-part="branches">
${siteHeader({ depth: '../', section: 'works' })}
  <main id="main">
    <nav class="crumbs" aria-label="You are here"><a href="../index.html">Home</a> <span aria-hidden="true">›</span> <span aria-current="page">Our works</span></nav>
    <section class="conn-hero">
      <p class="part-label">Explore</p>
      <h1>Our works</h1>
      <p class="lede">The Federation is made of separate projects. Each one keeps its own code and describes itself in its own words. These pages let you read those descriptions in one place.</p>
      <p class="hub-note">${works.length} projects have a page so far. More of the Federation's public projects will be added; until then, the full list is in the <a href="../index.html#projects">project map on the home page</a>.</p>
    </section>

    <section class="part">
      <ul class="cards">${works.map(w => `
        <li><a href="${w.slug}.html">${layerChip(w.meta.layer)}<strong>${esc(w.repo)}</strong><span class="desc">${esc(plain(w.summary))}</span></a></li>`).join('')}
      </ul>
    </section>
  </main>
${FOOTER()}
</body>
</html>
`;
}

// ------------------------------------------------------------------- write
export function build() {
  const files = { 'index.html': hubPage() };
  works.forEach((w, i) => { files[`${w.slug}.html`] = workPage(w, i); });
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
      console.error(`works/ is stale: ${[...stale, ...extra.map(f => f + ' (orphan)')].join(', ')}\nRun: node scripts/build-works-pages.mjs`);
      process.exit(1);
    }
    console.log(`works/ is current: ${Object.keys(files).length} pages`);
  } else console.log(`wrote ${Object.keys(files).length} pages to works/${extra.length ? `; orphans: ${extra.join(', ')}` : ''}`);
}
