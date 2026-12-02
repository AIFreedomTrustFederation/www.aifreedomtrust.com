// atlas.html (Living Federation Atlas) on the newcomer look: one header, theme last, map, scripts and caveats kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('atlas.html', 'utf8');
const theme = fs.readFileSync('atlas-theme.css', 'utf8');

test('atlas has one site header, a description and the theme loaded last', () => {
  assert.doesNotMatch(html, /<header[\s>]/, 'the site bar is the only header');
  assert.doesNotMatch(html, /<div class="spectrum">/);
  assert.match(html, /<meta name="description" content="[^"]+">/);
  assert.match(html, /<meta name="theme-color" content="#05070d">/);
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
  assert.equal(links.at(-1), 'atlas-theme.css');
  assert.ok(html.indexOf('atlas-theme.css') > html.lastIndexOf('</style>'));
  assert.ok(html.indexOf('<main>') < html.indexOf('<h1>'), 'the title opens <main>');
  assert.ok(html.indexOf('<h1>') < html.indexOf('</main>'));
  assert.doesNotMatch(html, /<section class="lineage-gateway"[^>]*style=/, 'gateway styles live in the theme');
  assert.match(html, /<nav class="related" aria-label="Related pages">/);
  for (const href of ['index.html', 'index.html#tree-explorer', 'root-lineage.html', 'docs/organization-map.md', 'pages.html'])
    assert.ok(html.includes(`<a href="${href}">`), `related link ${href}`);
  assert.match(theme, /prefers-reduced-motion:reduce/);
  assert.match(theme, /:focus-visible/);
  assert.match(theme, /min-height:44px/);
});

test('atlas keeps its map, scripts in order and caveats', () => {
  for (const id of ['scene', 'viewport', 'branches', 'fruits', 'minus', 'plus', 'reset', 'inspector', 'title',
    'description', 'context', 'enter', 'legend', 'atlas-provenance', 'atlas-lineage-search', 'atlas-lineage-results',
    'atlas-lineage-trail', 'lineage-gateway-title'])
    assert.ok(html.includes(`id="${id}"`), id);
  const order = ['lineage-data.js', 'atlas-v3.js', 'atlas-vivid.js', 'evidence-expeditions.js', 'knowledge-observatory.js', 'evidence-journey-board.js'];
  const at = order.map(f => html.indexOf(`src="${f}"`));
  assert.ok(at.every(i => i > 0), 'all scripts present');
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'script order unchanged');
  for (const words of [/Curated provenance, not live deployment or CI status\. No unverified product is represented as a completed fruit\./,
    /These spheres are thematic navigation, not repositories or verified product fruits/,
    /Repositories are roots, not fruits/,
    /Curated evidence only · no fabricated CI, completion, XP or achievements/])
    assert.match(html, words);
});
