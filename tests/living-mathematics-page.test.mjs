// living-mathematics.html on the newcomer look: one header, theme last, behaviour and caveats kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('living-mathematics.html', 'utf8');
const theme = fs.readFileSync('living-mathematics-theme.css', 'utf8');

test('living mathematics has one site header, a description and the theme loaded last', () => {
  assert.doesNotMatch(html, /<header[\s>]/, 'the site bar is the only header');
  assert.match(html, /<meta name="description" content="[^"]+">/);
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
  assert.equal(links.at(-1), 'living-mathematics-theme.css');
  assert.ok(html.indexOf('living-mathematics-theme.css') > html.lastIndexOf('</style>'));
  assert.match(html, /<nav class="related" aria-label="Related pages">/);
  for (const href of ['index.html', 'tree/index.html', 'library/living-mathematics.html', 'pages.html'])
    assert.ok(html.includes(`<a href="${href}">`), `related link ${href}`);
  assert.doesNotMatch(html, /href="\.\/"/, 'no mislabelled back links to the portal root');
  assert.match(theme, /prefers-reduced-motion:reduce/);
  assert.match(theme, /:focus-visible/);
});

test('living mathematics keeps its control, script and caveats', () => {
  for (const id of ['angle', 'value', 'reset', 'seeds', 'st', 'sd', 'explain'])
    assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /min="100" max="180" step="0\.5" value="137\.5"/);
  assert.match(html, /r=16\.5\*Math\.sqrt\(i\)/);
  for (const words of [/it is not a simulation of a particular flower/,
    /Not every natural spiral follows this pattern, and mathematics alone does not establish economic or spiritual claims/,
    /This is a metaphor for the Tree of Emergence, not a law imposed by nature/])
    assert.match(html, words);
});
