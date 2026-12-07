// living-universe-2.html on the newcomer look: one header, theme last, behaviour and wording kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../living-universe-2.html', import.meta.url), 'utf8');
const theme = fs.readFileSync(new URL('../living-universe-2-theme.css', import.meta.url), 'utf8');

test('living universe 2.0 has one site header, its title in main, and the theme loaded last', () => {
  assert.doesNotMatch(html, /<header[\s>]/, 'the site bar is the only header');
  assert.match(html, /<meta name="description" content="[^"]+">/);
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
  assert.equal(links.at(-1), 'living-universe-2-theme.css');
  assert.ok(html.indexOf('living-universe-2-theme.css') > html.lastIndexOf('</style>'));
  assert.ok(html.indexOf('<h1>Evidence Observatory</h1>') > html.indexOf('<main id="content">'));
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
  assert.match(html, /<nav class="related" aria-label="Related pages">/);
  for (const href of ['index.html', 'living-universe.html', 'living-universe-expedition.html', 'living-universe-explorer.html',
    'evidence-expedition.html', 'tree/index.html', 'pages.html'])
    assert.ok(html.includes(`<a href="${href}">`), `related link ${href}`);
  assert.match(theme, /prefers-reduced-motion:reduce/);
  assert.match(theme, /:focus-visible/);
});

test('living universe 2.0 keeps its controls, modules and evidence boundary wording', () => {
  for (const id of ['file', 'search', 'export', 'clear', 'status', 'nav-back', 'nav-forward', 'theatre-rail', 'theatre-spotlight',
    'stages', 'focus-zoom', 'focus-reset', 'focus-lineage', 'directory', 'detail', 'lineage-audit', 'missions', 'skill-atlas',
    'canopy-map', 'quest-board', 'journey-cockpit', 'atlas-cards'])
    assert.ok(html.includes(`id="${id}"`), id);
  for (const mod of ['living-universe-quest-lens.mjs', 'living-universe-skill-atlas.mjs', 'living-universe-canopy.mjs'])
    assert.ok(html.includes(mod), mod);
  assert.match(html, /Nothing here claims live CI or completed work without source evidence\./);
  assert.match(html, /Review surface only · No merge, deploy, status mutation, telemetry, or governance authority\./);
});
