// evidence-expedition.html on the newcomer look: one header, theme last, behaviour and caveats kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('evidence-expedition.html', 'utf8');
const theme = fs.readFileSync('evidence-expedition-theme.css', 'utf8');

test('evidence expedition has one site header, a description and the theme loaded last', () => {
  assert.doesNotMatch(html, /<header[\s>]/, 'the site bar is the only header');
  assert.match(html, /<meta name="description" content="[^"]+">/);
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
  assert.equal(links.at(-1), 'evidence-expedition-theme.css');
  assert.ok(html.indexOf('evidence-expedition-theme.css') > html.indexOf('living-universe-cinematic.css'));
  assert.ok(html.indexOf('evidence-expedition-theme.css') > html.lastIndexOf('</style>'));
  assert.match(html, /<nav class="related" aria-label="Related pages">/);
  assert.match(html, /<a href="living-universe-explorer.html" id="tree-return">Tree Explorer<\/a>/, 'Tree return link kept for syncTreeReturn()');
  for (const href of ['index.html', 'living-universe.html', 'tree/index.html', 'pages.html'])
    assert.ok(html.includes(`<a href="${href}">`), `related link ${href}`);
  assert.match(theme, /prefers-reduced-motion:reduce/);
  assert.match(theme, /:focus-visible/);
  assert.match(theme, /var\(--stage\)/, 'stage colours kept');
});

test('evidence expedition keeps its controls, imports and caveats', () => {
  for (const id of ['notice', 'file', 'search', 'published', 'download-packet', 'clear', 'missions', 'ribbon', 'stage-note',
    'journey-help', 'breadcrumbs', 'dossier', 'sky', 'minimap', 'directory', 'items', 'inspector-title', 'inspector-copy',
    'details', 'route-observatory', 'quests'])
    assert.ok(html.includes(`id="${id}"`), id);
  for (const mod of ['world-lineage-interchange.mjs', 'semantic-federation-exploration-contract.mjs', 'mission-board.mjs',
    'published-expedition-bridge.mjs', 'route-observatory.mjs'])
    assert.ok(html.includes(`from './${mod}'`), mod);
  for (const words of [/No packet loaded/, /Your file is not uploaded, and nothing is stored/,
    /The published map is fetched only if you choose it/, /No sample progress is presented as real/,
    /not points or verified achievements/, /A product candidate is not a verified fruit merely because a URL exists/,
    /An imported claim is not a verified achievement/, /They do not award XP or achievements/])
    assert.match(html, words);
});
