import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PAGES, apply } from '../scripts/site-bar.mjs';
import { MENU } from '../scripts/site-shell.mjs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('every older root page carries the current shared site bar', () => {
  const listed = new Set(PAGES.map(([f]) => f));
  const preserved = new Set(['index.html', 'pages.html', 'living-universe-full.html']);
  for (const f of readdirSync(new URL('../', import.meta.url)).filter(f => f.endsWith('.html')))
    if (!preserved.has(f)) assert.ok(listed.has(f), `${f} has no site bar entry`);
  for (const [file, tag, text] of PAGES) {
    const html = read(file);
    assert.equal(apply(html, file, tag, text), html, `${file} site bar is stale`);
    const bar = html.slice(html.indexOf('<!-- aift:site-bar -->'), html.indexOf('<!-- /aift:site-bar -->'));
    assert.ok(html.indexOf('<!-- aift:site-bar -->') > html.search(/<body[^>]*>/), `${file}: bar is inside body`);
    const depth = file.includes('/') ? '../' : '';
    for (const [label, path] of MENU) assert.ok(bar.includes(`href="${depth}${path}">${label}</a>`), `${file}: menu item ${label}`);
    assert.match(bar, /class="aift-bar__note"/);
  }
});

test('the byte-preserved Living Universe release is left untouched', () => {
  assert.doesNotMatch(read('living-universe-full.html'), /aift:site-bar/);
});

test('pages.html lists every older page and is current', async () => {
  const { render } = await import('../scripts/build-pages-map.mjs');
  const html = read('pages.html');
  assert.equal(render(), html, 'run node scripts/build-pages-map.mjs');
  for (const [file] of PAGES) assert.ok(html.includes(`href="${file}"`), file);
  assert.ok(html.includes('href="living-universe-full.html"'));
  assert.match(html, /<h1>Every page on this site<\/h1>/);
});
