#!/usr/bin/env node
// Generate the public "Explore" hub (/explore/): one plain page that opens the
// three ways to wander the Federation's map — the Living Universe
// (living-universe.html), the Living Atlas (/living-atlas/) and the Tree
// connections (/connections/). It is the target of the site menu's "Explore".
//
// Counts come from the same vendored manifests the other generators use, and
// the Living Universe line is that page's own meta description, so nothing
// here can drift from its source.
//
//   node scripts/build-explore-pages.mjs          # write explore/index.html
//   node scripts/build-explore-pages.mjs --check  # fail if explore/ is stale
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { esc, head, siteHeader, siteFooter } from './site-shell.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'explore');
const tree = JSON.parse(readFileSync(join(ROOT, 'data/tree-of-emergence/tree.manifest.json'), 'utf8'));
const atlas = JSON.parse(readFileSync(join(ROOT, 'data/living-atlas/living-atlas.manifest.json'), 'utf8'));

/** The meta description a page gives itself (used verbatim). */
export function pageDescription(file) {
  const html = readFileSync(join(ROOT, file), 'utf8');
  const m = html.match(/<meta name="description" content="([^"]*)"/);
  if (!m) throw new Error(`${file} has no meta description`);
  return m[1].replace(/&amp;/g, '&');
}

/** The doors on the Explore hub, in order. `quote` is the destination's own words. */
export const DOORS = [
  {
    href: '../living-universe.html',
    title: 'The Living Universe',
    plain: 'An interactive picture of the whole Federation, from its roots to the things it has made, with the sources behind each one.',
    quote: pageDescription('living-universe.html'),
  },
  {
    href: '../living-atlas/index.html',
    title: 'The Living Atlas',
    plain: `Real things you can look at today — code, papers, services — and where each one fits on the Tree. ${atlas.entities.length} are recorded so far.`,
  },
  {
    href: '../connections/index.html',
    title: 'How the Tree connects',
    plain: `Each stage of the Tree grows out of others. Here are all ${tree.edges.length} connections, each on its own page, with how sure we are about it.`,
  },
];

function hubPage() {
  const description = 'Three ways to wander the AI Freedom Trust Federation: the Living Universe, the Living Atlas and the connections in the Tree of Emergence.';
  return `${head({ title: 'Explore — AI Freedom Trust Federation', description, canonicalPath: 'explore/', depth: '../', styles: ['../tree/tree.css', 'explore.css'] })}
<body class="hub" data-part="leaves">
${siteHeader({ depth: '../', section: 'explore' })}
  <main id="main">
    <section class="explore-hero">
      <p class="part-label">Explore</p>
      <h1>Find your own way in</h1>
      <p class="lede">The Tree, the Library and Our works each tell one part of the story. These three places let you wander across all of it. Pick whichever feels right.</p>
    </section>

    <section class="part" aria-label="Places to explore">
      <ul class="cards doors">${DOORS.map(d => `
        <li>
          <a href="${d.href}"><strong>${esc(d.title)}</strong><span class="desc">${esc(d.plain)}</span>${d.quote ? `<span class="quote">In its own words: “${esc(d.quote)}”</span>` : ''}<span class="go" aria-hidden="true">Open →</span></a>
        </li>`).join('')}
      </ul>
    </section>

    <section class="part also" aria-label="Also on this site">
      <h2>Prefer to read?</h2>
      <p><a href="../tree/index.html">The Tree</a> walks through every stage one page at a time, <a href="../library/index.html">the Library</a> holds the Federation’s writings in full, and <a href="../works/index.html">Our works</a> shows each project in its own words.</p>
    </section>
  </main>
${siteFooter({ depth: '../', note: 'Explore gathers the site’s maps in one place. Each one says where its information comes from.' })}
</body>
</html>
`;
}

export function build() {
  return { 'index.html': hubPage() };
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
      console.error(`explore/ is stale: ${[...stale, ...extra.map(f => f + ' (orphan)')].join(', ')}\nRun: node scripts/build-explore-pages.mjs`);
      process.exit(1);
    }
    console.log(`explore/ is current: ${Object.keys(files).length} pages`);
  } else console.log(`wrote ${Object.keys(files).length} pages to explore/${extra.length ? `; orphans: ${extra.join(', ')}` : ''}`);
}
