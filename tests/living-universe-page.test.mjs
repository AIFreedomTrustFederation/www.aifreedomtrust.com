// living-universe.html on the newcomer look: one header, theme last, every module and caveat kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../living-universe.html', import.meta.url), 'utf8');
const theme = fs.readFileSync(new URL('../living-universe-theme.css', import.meta.url), 'utf8');

test('living universe has one site header, a description and the theme loaded last', () => {
  assert.doesNotMatch(html, /<header[\s>]/, 'the site bar is the only header');
  assert.match(html, /<meta name="description" content="[^"]+">/);
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
  assert.equal(links.at(-1), 'living-universe-theme.css');
  assert.ok(html.indexOf('living-universe-theme.css') > html.lastIndexOf('<style'), 'theme follows every inline style block');
  assert.match(html, /<nav class="related" aria-label="Related pages">/);
  for (const href of ['index.html', 'atlas.html', 'constellations.html', 'tree/index.html', 'semantic-scene.html', 'pages.html'])
    assert.ok(html.includes(`<a href="${href}">`), `related link ${href}`);
  assert.match(theme, /prefers-reduced-motion:reduce/);
  assert.match(theme, /:focus-visible/);
  assert.doesNotMatch(theme, /(^|[,{\s])body>section\s*\{/, 'never restyle the shared world panel by accident');
});

test('living universe gives module sub-headings one scale and unstyled buttons a readable default', () => {
  assert.match(theme, /h3:not\(\.lu-guide__group h3\)\{\s*font-size:clamp\([^)]*\)!important/, 'one h3 scale outside the guide');
  assert.match(theme, /:where\(main,body>section:not\(#world-panel\)\) button\{font-size:15px\}/, 'button text never falls back to 13px');
  assert.match(theme, /:where\(main,body>section:not\(#world-panel\)\) button:not\(\[class\]\):not\(\[style\]\)\{background:var\(--lu-panel2\)/, 'classless buttons get the calm surface');
});

test('living universe keeps its modules in order and every caveat', () => {
  const mods = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]).filter(src => !src.includes('assets/world/'));
  assert.deepEqual(mods, ['evidence-odyssey.mjs', 'world-lineage-theatre.mjs', 'genesis-bridge.js', 'provenance-lab.mjs',
    'evidence-garden.js', 'lineage-observatory.mjs', 'federation-flightdeck.mjs', 'world-evolution.mjs',
    'world-constellation.mjs', 'world-evidence-atlas.mjs', 'world-evidence-studio.mjs']);
  for (const words of [/not a live record of deployments, dependencies, builds \(CI\) or health/,
    /Only a public experience you can actually open is shown as a fruit/, /Proposed or unverified outcomes are left out on purpose/,
    /keeps the source code apart from the products it supports/, /Phase I/,
    /Organizational membership is not proof of contribution/, /No verified CI or product achievements are inferred\./,
    /not deployment or CI achievements/, /Exploration is not a CI certification/])
    assert.match(html, words);
});
