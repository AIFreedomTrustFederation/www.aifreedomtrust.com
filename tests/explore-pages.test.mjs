// The Explore hub (/explore/) and the one site menu shared by every generated page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { build, DOORS, pageDescription } from '../scripts/build-explore-pages.mjs';
import { MENU } from '../scripts/site-shell.mjs';

const root = new URL('../', import.meta.url);
const files = build();
const SECTIONS = { tree: 'tree', library: 'library', connections: 'explore', 'living-atlas': 'explore', works: 'works', explore: 'explore' };

test('explore/ is current and has only the hub', () => {
  const onDisk = readdirSync(new URL('explore/', root)).filter(f => f.endsWith('.html'));
  assert.deepEqual(onDisk, ['index.html']);
  assert.equal(readFileSync(new URL('explore/index.html', root), 'utf8'), files['index.html']);
});

test('Explore opens the Living Universe, the Living Atlas and the Tree connections, and each target exists', () => {
  const hub = files['index.html'];
  assert.deepEqual(DOORS.map(d => d.href), ['../living-universe.html', '../living-atlas/index.html', '../connections/index.html']);
  for (const d of DOORS) {
    assert.ok(hub.includes(`href="${d.href}"`), d.href);
    assert.ok(existsSync(new URL(d.href.replace('../', ''), root)), d.href);
  }
  assert.equal(DOORS[0].quote, pageDescription('living-universe.html'), 'Living Universe is quoted in its own words');
  const atlas = JSON.parse(readFileSync(new URL('data/living-atlas/living-atlas.manifest.json', root), 'utf8'));
  const tree = JSON.parse(readFileSync(new URL('data/tree-of-emergence/tree.manifest.json', root), 'utf8'));
  assert.ok(hub.includes(`${atlas.entities.length} are recorded so far`));
  assert.ok(hub.includes(`all ${tree.edges.length} connections`));
});

test('every generated page carries the same five-item menu, in order, with the right item marked', () => {
  assert.deepEqual(MENU.map(([l]) => l), ['Our vision', 'The Tree', 'Our works', 'Library', 'Explore']);
  let pages = 0;
  for (const [dir, section] of Object.entries(SECTIONS)) {
    for (const f of readdirSync(new URL(`${dir}/`, root)).filter(f => f.endsWith('.html'))) {
      const html = readFileSync(new URL(`${dir}/${f}`, root), 'utf8');
      const nav = html.match(/<nav aria-label="Main">([\s\S]*?)<\/nav>/)?.[1];
      assert.ok(nav, `${dir}/${f} has the site menu`);
      const items = [...nav.matchAll(/<a href="([^"]+)"([^>]*)>([^<]+)<\/a>/g)];
      assert.deepEqual(items.map(m => [m[3], m[1].replace(/^(\.\.\/)+/, '')]), MENU, `${dir}/${f}`);
      const current = items.filter(m => m[2].includes('aria-current="page"')).map(m => m[3]);
      const expected = { tree: 'The Tree', library: 'Library', works: 'Our works', explore: 'Explore' }[section];
      assert.deepEqual(current, [expected], `${dir}/${f} marks ${expected}`);
      pages++;
    }
  }
  assert.ok(pages > 150, `checked ${pages} pages`);
});
