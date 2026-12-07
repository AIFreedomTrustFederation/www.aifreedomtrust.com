// living-universe-explorer.html (Tree of Emergence explorer) on the newcomer look: one header, theme last,
// behaviour and wording kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../living-universe-explorer.html', import.meta.url), 'utf8');
const theme = fs.readFileSync(new URL('../living-universe-explorer-theme.css', import.meta.url), 'utf8');

test('explorer has one site header, its title in main, and the theme loaded last', () => {
  assert.doesNotMatch(html, /<header[\s>]/, 'the site bar is the only header');
  assert.doesNotMatch(html, /class="ribbon"/);
  assert.match(html, /<meta name="description" content="[^"]+">/);
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
  assert.equal(links.at(-1), 'living-universe-explorer-theme.css');
  assert.ok(links.includes('./living-universe-spectrum.css'), 'shared spectral stylesheet still linked');
  assert.ok(html.indexOf('living-universe-explorer-theme.css') > html.lastIndexOf('</style>'));
  assert.ok(html.indexOf('<h1>Tree of Emergence</h1>') > html.indexOf('<main class="layout" id="explorer">'));
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
  assert.match(html, /<nav class="related" aria-label="Related pages">/);
  for (const href of ['./', 'living-universe.html', 'living-spectrum.html', 'evidence-expedition.html',
    'portable-evidence-theatre.html', 'living-universe-expedition.html', 'tree/index.html', 'pages.html'])
    assert.ok(html.includes(`<a href="${href}">`), `related link ${href}`);
  assert.match(theme, /prefers-reduced-motion:reduce/);
  assert.match(theme, /:focus-visible/);
});

test('explorer keeps its controls, script and evidence boundary wording', () => {
  for (const id of ['explorer', 'stages', 'search', 'back', 'next', 'reset', 'crumbs', 'tree', 'legend', 'status', 'mini',
    'detail', 'lineage', 'share', 'dossier-handoff-link', 'evidence-handoff', 'directory', 'journey-theatre', 'journey-rail',
    'journey-stage-summary', 'journey-stage-results', 'atlas', 'journeys', 'evidence-workbench', 'workbench-outcome',
    'workbench-routes', 'workbench-path', 'workbench-audit', 'lineage-cinema', 'cinema-graph', 'cinema-status',
    'cinema-directory', 'quests', 'journey-journal', 'journal-export', 'journal-clear', 'journal-track', 'journal-summary',
    'journal-log'])
    assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /Curated relationships are not live attestations\./);
  assert.match(html, /This is not a live attestation or a MoBox deployment\./);
  assert.match(html, /<a href="\.\/">Return to the published portal<\/a>/);
});
