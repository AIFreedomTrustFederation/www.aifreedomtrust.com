// release-readiness.html on the newcomer look: one header, theme last, behaviour and caveats kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('release-readiness.html', 'utf8');
const theme = fs.readFileSync('release-readiness-theme.css', 'utf8');

test('release readiness has one site header, a description and the theme loaded last', () => {
  assert.doesNotMatch(html, /<header[\s>]/, 'the site bar is the only header');
  assert.match(html, /<meta name="description" content="[^"]+">/);
  assert.match(html, /<meta name="theme-color" content="#05070d">/);
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
  assert.equal(links.at(-1), 'release-readiness-theme.css');
  assert.ok(html.indexOf('release-readiness-theme.css') > html.lastIndexOf('</style>'));
  assert.match(html, /<nav class="related" aria-label="Related pages">/);
  for (const href of ['index.html', 'works/index.html', 'living-universe.html', 'explore/index.html', 'pages.html'])
    assert.ok(html.includes(`<a href="${href}">`), `related link ${href}`);
  assert.match(theme, /prefers-reduced-motion:reduce/);
  assert.match(theme, /:focus-visible/);
  assert.match(theme, /min-height:44px/);
});

test('release readiness keeps its controls, script and caveats', () => {
  for (const id of ['repoCount', 'prCount', 'readyCount', 'unknownCount', 'refresh', 'export', 'sync', 'search',
    'repository', 'status', 'type', 'risk', 'class', 'roots', 'prs', 'dependencies', 'timeline', 'docs'])
    assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /<strong id="readyCount">0<\/strong>/);
  for (const words of [/This page does not authorize any merge/,
    /Exact-head CI, reviews, rulesets and mergeability are NOT automatically certified/,
    /shown as unknown, never as passed/,
    /Dependency links are intentionally not inferred from PR numbering or titles/,
    /No unverified edges are rendered/,
    /No PR is promoted by title alone/,
    /limitations:"CI, review, ruleset and merge readiness not certified"/,
    /readiness:"unknown"/])
    assert.match(html, words);
});
