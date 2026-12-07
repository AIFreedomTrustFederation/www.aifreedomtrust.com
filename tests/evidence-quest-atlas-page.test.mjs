// evidence-quest-atlas.html on the newcomer look: one header, theme last, behaviour and caveats kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('evidence-quest-atlas.html', 'utf8');
const theme = fs.readFileSync('evidence-quest-atlas-theme.css', 'utf8');

test('evidence quest atlas has one site header, a description and the theme loaded last', () => {
  assert.doesNotMatch(html, /<header[\s>]/, 'the site bar is the only header');
  assert.match(html, /<meta name="description" content="[^"]+">/);
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
  assert.equal(links.at(-1), 'evidence-quest-atlas-theme.css');
  assert.ok(html.indexOf('evidence-quest-atlas-theme.css') > html.lastIndexOf('</style>'));
  assert.match(html, /<nav class="related" aria-label="Related pages">/);
  for (const href of ['index.html', 'portable-evidence-theatre.html', 'living-universe-explorer.html', 'tree/index.html', 'pages.html'])
    assert.ok(html.includes(`<a href="${href}">`), `related link ${href}`);
  assert.match(theme, /prefers-reduced-motion:reduce/);
  assert.match(theme, /:focus-visible/);
  assert.match(theme, /var\(--accent\)/, 'stage colours kept');
});

test('evidence quest atlas keeps its controls, imports and caveats', () => {
  for (const id of ['file', 'clear', 'status', 'results', 'stages', 'progress-text', 'progress', 'bar', 'quests',
    'record-search', 'record-stage', 'record-list', 'record-detail', 'gaps'])
    assert.ok(html.includes(`id="${id}"`), id);
  for (const mod of ['portable-dossier-theatre.mjs', 'evidence-quest-model.mjs'])
    assert.ok(html.includes(`from './${mod}'`), mod);
  for (const words of [/not points, rewards, achievements or claims of independent verification/,
    /No data is uploaded or stored/, /They do not attest to CI success, deployed products or independently verified provenance/,
    /a destination link is not proof of a deployed product/, /Repositories are roots, never fruits/,
    /not an achievement score/, /File exceeds 1 MB limit/])
    assert.match(html, words);
});
