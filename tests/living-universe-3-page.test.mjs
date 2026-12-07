// living-universe-3.html on the newcomer look: one header, theme last, behaviour and wording kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../living-universe-3.html', import.meta.url), 'utf8');
const theme = fs.readFileSync(new URL('../living-universe-3-theme.css', import.meta.url), 'utf8');

test('living universe 3.0 has one site header and the theme loaded last', () => {
  assert.doesNotMatch(html, /<header[\s>]/, 'the site bar is the only header');
  assert.match(html, /<meta name="description" content="[^"]+">/);
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
  assert.equal(links.at(-1), 'living-universe-3-theme.css');
  assert.ok(html.indexOf('living-universe-3-theme.css') > html.lastIndexOf('</style>'));
  assert.match(html, /<nav class="related" aria-label="Related pages">/);
  for (const href of ['index.html', 'living-universe.html', 'living-universe-explorer.html', 'tree/index.html', 'pages.html'])
    assert.ok(html.includes(`<a href="${href}">`), `related link ${href}`);
  assert.match(theme, /prefers-reduced-motion:reduce/);
  assert.match(theme, /:focus-visible/);
});

test('living universe 3.0 keeps its controls, storage keys and seven movements', () => {
  for (const id of ['main', 'motion', 'reset', 'progress', 'movements', 'detail', 'detail-title', 'detail-copy', 'tree-title', 'tree-desc'])
    assert.ok(html.includes(`id="${id}"`), id);
  for (const key of ['aift-lu3-discoveries', 'aift-lu3-motion']) assert.ok(html.includes(key), key);
  for (const name of ['Origin', 'Emergence', 'Life', 'Awareness', 'Relationship', 'Stewardship', 'Possibility'])
    assert.ok(html.includes(`['${name}',`), name);
  assert.match(html, /Your discoveries remain on this device only\./);
  assert.match(html, /Exploration is an invitation, not a measure of worth\./);
});
