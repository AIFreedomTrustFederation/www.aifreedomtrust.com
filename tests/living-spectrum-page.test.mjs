// living-spectrum.html (The Tree of Emergence) on the newcomer look: the title and the
// Cinematic/Calm switch follow the site bar in flow, theme loaded last, behaviour kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('living-spectrum.html', 'utf8');
const theme = fs.readFileSync('living-spectrum-theme.css', 'utf8');

test('tree of emergence loads its theme last and keeps the mode switch inside the title block', () => {
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map(m => m[1]);
  assert.equal(links.at(-1), 'living-spectrum-theme.css');
  assert.ok(html.indexOf('living-spectrum-theme.css') > html.lastIndexOf('</script>'));
  const header = html.match(/<header>([\s\S]*?)<\/header>/)[1];
  assert.match(header, /<h1>The Tree of Emergence<\/h1>/);
  assert.match(header, /<div class="modes" role="group" aria-label="Experience mode">/);
  assert.equal((html.match(/<header[\s>]/g) || []).length, 1);
  // The site bar is in flow; the title must not be fixed beneath it.
  assert.match(theme, /header\{position:relative;top:auto;left:auto/);
  assert.match(theme, /header \.modes\{position:static/);
  assert.match(theme, /:focus-visible/);
  assert.match(theme, /prefers-reduced-motion:reduce/);
});

test('tree of emergence keeps its controls, dock and simulation wording', () => {
  for (const id of ['tree', 'tree-portals', 'awaken', 'zoom-in', 'zoom-out', 'zoom-level', 'turn-tree', 'home-view',
    'toggle-preview', 'preview-controls', 'stages', 'status', 'next', 'fail', 'retry', 'reset', 'quality', 'seed',
    'fruit-world', 'fruit-title', 'fruit-story', 'fruit-enter', 'fruit-return', 'fruit-close'])
    assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /data-mode="cinematic"/);
  assert.match(html, /data-mode="calm"/);
  assert.match(html, /Simulation only\. No runtime is connected\./);
  assert.match(html, /document\.querySelector\('header'\)\.getBoundingClientRect\(\)/);
});
