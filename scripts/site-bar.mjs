// Shared site bar for the older interactive pages at the site root.
// Gives each one the same five-item menu as the newcomer pages, plus one plain
// sentence saying what the page is and what it needs, so nobody lands somewhere
// unexplained. The bar lives between <!-- aift:site-bar --> markers right after
// <body>; this script writes it (default) or checks it is current (--check).
//
//   node scripts/site-bar.mjs          # write
//   node scripts/site-bar.mjs --check  # CI: fail if any page is out of date
//
// living-universe-full.html is a byte-for-byte preserved release (CI compares it
// with source/dist), so it is listed in pages.html instead of being edited.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MENU, esc } from './site-shell.mjs';

const root = new URL('../', import.meta.url);

/** [file, tag, plain description]. Tags: what kind of page it is, in a word or two. */
export const PAGES = [
  ['atlas.html', 'Interactive', 'A full-screen version of the six fruits on the homepage. Touch a fruit to read that part of the Federation’s story in full.'],
  ['cinematic-world.html', 'Guided journey', 'A cinematic walk through the Tree, from the Federation’s roots to the things it has made. Every stop links to its source.'],
  ['living-spectrum.html', 'Interactive', 'The whole Tree of Emergence as one living picture you can turn and touch.'],
  ['living-universe.html', 'Interactive map', 'Every source, system and outcome in the Federation on one map, with the source behind each one.'],
  ['living-universe-explorer.html', 'Interactive map', 'The Tree drawn from its published source map. Step through it stage by stage, or see it whole.'],
  ['root-lineage.html', 'Interactive', 'Pick any project and trace where it came from, step by step, with the evidence for each link.'],
  ['semantic-scene.html', 'Interactive', 'Follow the Federation from its original sources to the creations that grow from them, one connection at a time.'],
  ['constellations.html', 'Interactive map', 'The Federation’s public projects drawn as a night sky. Choose a star to read what it does.'],
  ['living-mathematics.html', 'Reflection', 'A short page on the patterns of growth behind the Tree — and why a mathematical model is never the measure of a life.'],
  ['release-readiness.html', 'Status board', 'Where each project stands before a release: what is checked, what is still open. Nothing on this page approves a release.'],
  ['evidence-expedition.html', 'Tool', 'A tool for tracing how outcomes connect to their sources, using a lineage file saved on your own device or the published Federation map. Nothing is uploaded.'],
  ['evidence-quest-atlas.html', 'Tool', 'Checks what a lineage file saved on your device can actually show. It needs that file; nothing is uploaded.'],
  ['portable-evidence-theatre.html', 'Tool', 'Plays a lineage file from your device as a story, from roots to outcome. It needs that file; nothing is uploaded.'],
  ['living-universe-expedition.html', 'Tool', 'Walks through an evidence file you load from your device, from source to outcome. Nothing is uploaded.'],
  ['living-universe-2.html', 'Earlier version', 'An earlier version of the Living Universe, kept for reference. The current one is the Living Universe map.'],
  ['living-universe-3.html', 'Earlier version', 'An earlier, motion-led version of the Living Universe, kept for reference.'],
  ['docs/organization-map.html', 'Overview', 'How the Federation is organised: its layers, its projects and the principles they share.'],
];

const START = '<!-- aift:site-bar -->';
const END = '<!-- /aift:site-bar -->';

export function bar(file, tag, text) {
  const depth = file.includes('/') ? '../' : '';
  const nav = MENU.map(([label, path]) => `<a href="${depth}${path}">${esc(label)}</a>`).join('');
  return `${START}
<div class="aift-bar" role="region" aria-label="About this page">
  <div class="aift-bar__head"><a class="aift-bar__brand" href="${depth}index.html"><span class="aift-bar__mark" aria-hidden="true"></span>AI Freedom Trust Federation</a><nav aria-label="Main">${nav}</nav></div>
  <p class="aift-bar__note"><span class="aift-bar__tag">${esc(tag)}</span> ${esc(text)} <a href="${depth}pages.html">All pages</a></p>
</div>
${END}`;
}

const CSS_START = '<!-- aift:site-bar-css -->';
const CSS_END = '<!-- /aift:site-bar-css -->';

/** Replace the marked block, or insert it at `at` (an index) when absent. */
function upsert(html, start, end, block, at, file) {
  const s = html.indexOf(start);
  if (s >= 0) {
    const e = html.indexOf(end, s);
    if (e < 0) throw new Error(`${file}: unterminated ${start}`);
    return html.slice(0, s) + block + html.slice(e + end.length);
  }
  return html.slice(0, at) + block + '\n' + html.slice(at);
}

export function apply(html, file, tag, text) {
  const depth = file.includes('/') ? '../' : '';
  // The stylesheet goes first in <head>: it is fully namespaced, so it never
  // needs to win the cascade, and each page's own last stylesheet stays last.
  const headAt = html.search(/<link\b|<style\b|<\/head>/i);
  if (headAt < 0) throw new Error(`${file}: no <head> content`);
  html = upsert(html, CSS_START, CSS_END, `${CSS_START}<link rel="stylesheet" href="${depth}site-bar.css"><link rel="stylesheet" href="${depth}assets/world/world.css"><script type="module" src="${depth}assets/world/world.mjs"></script>${CSS_END}`, headAt, file);
  const m = html.match(/<body[^>]*>/);
  if (!m) throw new Error(`${file}: no <body>`);
  const at = m.index + m[0].length;
  const s = html.indexOf(START);
  if (s >= 0) return upsert(html, START, END, bar(file, tag, text), at, file);
  return html.slice(0, at) + '\n' + bar(file, tag, text) + html.slice(at);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const [file, tag, text] of PAGES) {
    const url = new URL(file, root);
    const html = readFileSync(url, 'utf8');
    const next = apply(html, file, tag, text);
    if (next !== html) {
      if (check) { console.error(`stale site bar: ${file}`); stale++; }
      else writeFileSync(url, next);
    }
  }
  if (check && stale) process.exit(1);
  console.log(check ? `site bar current on ${PAGES.length} pages` : `site bar written to ${PAGES.length} pages`);
}
