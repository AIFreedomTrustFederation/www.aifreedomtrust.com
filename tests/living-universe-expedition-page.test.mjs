// living-universe-expedition.html on the newcomer look: one header, theme last, behaviour and wording kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../living-universe-expedition.html', import.meta.url), 'utf8');
const theme = fs.readFileSync(new URL('../living-universe-expedition-theme.css', import.meta.url), 'utf8');

test('expedition has one site header, its title in main, and the theme loaded last', () => {
  assert.doesNotMatch(html, /<header[\s>]/, 'the site bar is the only header');
  assert.match(html, /<meta name="description" content="[^"]+">/);
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
  assert.equal(links.at(-1), 'living-universe-expedition-theme.css');
  assert.ok(html.indexOf('living-universe-expedition-theme.css') > html.lastIndexOf('</style>'));
  assert.ok(html.indexOf('<h1>Source-to-Outcome Expedition</h1>') > html.indexOf('<main id="expedition">'));
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
  assert.match(html, /<nav class="related" aria-label="Related pages">/);
  for (const href of ['index.html', 'living-universe.html', 'living-universe-2.html', 'living-universe-explorer.html',
    'evidence-expedition.html', 'tree/index.html', 'pages.html'])
    assert.ok(html.includes(`<a href="${href}">`), `related link ${href}`);
  assert.match(theme, /prefers-reduced-motion:reduce/);
  assert.match(theme, /:focus-visible/);
});

test('expedition keeps its controls, modules and evidence boundary wording', () => {
  for (const id of ['packet', 'clear', 'status', 'search', 'zoom', 'zoom-value', 'stages', 'map', 'records', 'details',
    'breadcrumbs', 'back', 'forward', 'routes', 'readiness-gates', 'journey', 'source-links', 'river-search', 'river-filter',
    'river-reset', 'river-summary', 'river-grid', 'river-visibility', 'quest-stats', 'quest-search', 'quest-order',
    'quest-focus', 'quest-visibility', 'quest-grid', 'campaign-track', 'campaign-stage-title', 'campaign-summary',
    'campaign-missions', 'campaign-gaps'])
    assert.ok(html.includes(`id="${id}"`), id);
  for (const mod of ['living-universe-skill-atlas.mjs', 'living-universe-canopy.mjs'])
    assert.ok(html.includes(mod), mod);
  assert.match(html, /An imported graph is not independent verification\./);
  assert.match(html, /Read-only, local-first exploration · No verified outcome is inferred from graph geometry\./);
});
