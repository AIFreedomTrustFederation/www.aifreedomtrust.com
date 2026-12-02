import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('semantic-scene.html', 'utf8');
const theatre = fs.readFileSync('semantic-unified-theatre.mjs', 'utf8');
const theme = fs.readFileSync('semantic-scene-theme.css', 'utf8');

test('living lineage has one site header, a description and the theme loaded last', () => {
  assert.doesNotMatch(html, /<header[\s>]/, 'the site bar is the only header');
  assert.match(html, /<meta name="description" content="[^"]+">/);
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
  assert.equal(links.at(-1), 'semantic-scene-theme.css');
  assert.match(html, /<nav class="related" aria-label="Related pages">/);
  assert.match(theme, /prefers-reduced-motion:reduce/);
  assert.match(theme, /:focus-visible/);
});

test('living lineage keeps its modules in order and every caveat', () => {
  // The page's own modules, in order (the shared world layer, assets/world/world.mjs, loads separately).
  const mods = [...html.matchAll(/<script type="module" src="([^"]+)">/g)].map(m => m[1]).filter(src => !src.includes('assets/world/'));
  assert.deepEqual(mods, ['semantic-scene-ui.mjs', 'semantic-journey-studio.mjs', 'semantic-lineage-comparison.mjs',
    'semantic-lineage-paths-ui.mjs', 'semantic-expedition-atlas.mjs', 'semantic-evidence-cockpit.mjs', 'semantic-growth-voyage.mjs',
    'semantic-explorer-navigation.mjs', 'semantic-evidence-quest-board.mjs', 'semantic-living-canopy.mjs',
    'semantic-unified-theatre.mjs', 'semantic-spectral-journey.mjs']);
  for (const words of [/not live runtime status/i, /without inventing|Nothing here invents progress, achievements or live status/,
    /Only connections backed by evidence count as lineage/, /never personal points \(XP\), a live build \(CI\) result or an earned achievement/,
    /This is not a live integration check/, /illustrative, not geographic/,
    /Nothing here implies build \(CI\) readiness, deployments, system health, security certifications or achievements/])
    assert.match(html, words);
});

test('workspace cards reveal sections hidden by the explorer navigator', () => {
  // replaceState fires no hashchange; the theatre must announce the new hash
  // before scrolling, or six of its eight cards scroll to a hidden section.
  const show = theatre.slice(theatre.indexOf('const show='), theatre.indexOf('const render='));
  const dispatch = show.indexOf("new win.HashChangeEvent('hashchange')");
  assert.ok(dispatch > show.indexOf('replaceState('), 'hashchange after the hash is set');
  assert.ok(dispatch < show.indexOf('scrollIntoView'), 'hashchange before scrolling');
});
