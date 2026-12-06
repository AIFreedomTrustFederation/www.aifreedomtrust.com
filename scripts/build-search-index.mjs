#!/usr/bin/env node
// Build the shared site search index (data/search-index.json) from the
// generated newcomer pages: /tree/, /library/, /connections/, /living-atlas/,
// /works/, /explore/ and /vision/.
//
// It reads the pages the generators have already written, so it never imports
// or changes another writer's generator. Each entry uses only the page's own
// words: `title` is the page <title> without the trailing " — <site or
// section>" names, `summary` is the page's <meta name="description"> verbatim,
// `section` is the menu-facing name of the folder, and `url` is the path from
// the site root. Run it after the generators.
//
//   node scripts/build-search-index.mjs          # write data/search-index.json
//   node scripts/build-search-index.mjs --check  # fail if the index is stale
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUT = 'data/search-index.json';

/** Generated folders, in menu order, with the section name shown to readers. */
export const SECTIONS = [
  ['vision', 'Our vision'],
  ['tree', 'The Tree'],
  ['works', 'Our works'],
  ['library', 'Library'],
  ['explore', 'Explore'],
  ['living-atlas', 'Living Atlas'],
  ['connections', 'Tree connections'],
];

/** Site and section names the generators append to <title>; dropped from index titles. */
export const SUFFIXES = new Set(['AI Freedom Trust Federation', 'Library', 'Our works', 'The Living Atlas', 'The Tree of Emergence']);

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
export const unescape = s => s.replace(/&(amp|lt|gt|quot|#39);/g, m => ENTITIES[m]);

/** One index entry for a generated page, from its own <title> and meta description. */
export function entryFor(dir, section, file, html) {
  const title = html.match(/<title>([^<]*)<\/title>/)?.[1];
  const summary = html.match(/<meta name="description" content="([^"]*)"/)?.[1];
  if (!title) throw new Error(`${dir}/${file} has no <title>`);
  if (!summary) throw new Error(`${dir}/${file} has no meta description`);
  const parts = unescape(title).split(' — ');
  while (parts.length > 1 && SUFFIXES.has(parts.at(-1))) parts.pop();
  return {
    title: parts.join(' — '),
    section,
    summary: unescape(summary),
    url: file === 'index.html' ? `${dir}/` : `${dir}/${file}`,
  };
}

export function build() {
  const pages = [];
  for (const [dir, section] of SECTIONS) {
    const files = readdirSync(join(ROOT, dir)).filter(f => f.endsWith('.html')).sort((a, b) =>
      (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a.localeCompare(b)));
    for (const f of files) pages.push(entryFor(dir, section, f, readFileSync(join(ROOT, dir, f), 'utf8')));
  }
  return `${JSON.stringify({
    about: 'Search index for the generated pages of aifreedomtrust.com. Each entry is the page’s own title and description. Built by scripts/build-search-index.mjs.',
    fields: ['title', 'section', 'summary', 'url'],
    count: pages.length,
    pages,
  }, null, 2)}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const json = build();
  const path = join(ROOT, OUT);
  if (process.argv.includes('--check')) {
    if (!existsSync(path) || readFileSync(path, 'utf8') !== json) {
      console.error(`${OUT} is stale.\nRun the page generators, then: node scripts/build-search-index.mjs`);
      process.exit(1);
    }
    console.log(`${OUT} is current: ${JSON.parse(json).count} pages`);
  } else {
    writeFileSync(path, json);
    console.log(`wrote ${OUT}: ${JSON.parse(json).count} pages`);
  }
}
