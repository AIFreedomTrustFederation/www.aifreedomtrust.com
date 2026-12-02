// portable-evidence-theatre.html on the newcomer look: one header, theme last, behaviour and caveats kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('portable-evidence-theatre.html', 'utf8');
const theme = fs.readFileSync('portable-evidence-theatre-theme.css', 'utf8');

test('theatre of living stories has one site header, a description and the theme loaded last', () => {
  assert.doesNotMatch(html, /<header[\s>]/, 'the site bar is the only header');
  assert.match(html, /<meta name="description" content="[^"]+">/);
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
  assert.equal(links.at(-1), 'portable-evidence-theatre-theme.css');
  assert.ok(html.indexOf('portable-evidence-theatre-theme.css') > html.lastIndexOf('</style>'));
  assert.ok(html.indexOf('portable-evidence-theatre-theme.css') > html.indexOf('living-universe-spectrum.css'));
  assert.match(html, /<nav class="related" aria-label="Related pages">/);
  for (const href of ['index.html', 'living-universe-explorer.html', 'evidence-expedition.html', 'evidence-quest-atlas.html', 'tree/index.html', 'pages.html'])
    assert.ok(html.includes(`<a href="${href}">`), `related link ${href}`);
  assert.doesNotMatch(html, /href="\.\/"/, 'no back links to the bare portal root');
  assert.match(theme, /prefers-reduced-motion:reduce/);
  assert.match(theme, /:focus-visible/);
});

test('theatre of living stories keeps its controls, script and caveats', () => {
  for (const id of ['main', 'file', 'clear', 'status', 'handoff-state', 'handoff-inspect', 'handoff-return', 'results',
    'stages', 'zoom-in', 'zoom-out', 'zoom-fit', 'zoom-state', 'map', 'minimap', 'routes', 'breadcrumbs', 'search',
    'filter', 'records', 'focus', 'roots', 'gaps'])
    assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /from '\.\/portable-dossier-theatre\.mjs'/);
  for (const words of [/Imported statements are not independently verified/,
    /No upload, tracking, achievements or automatic network requests/,
    /A URL record ID is only navigation context, not evidence/,
    /This viewer does not sign, certify, or independently verify imported records\. Repository roots never count as fruits\./])
    assert.match(html, words);
});
