import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { PLACES, placeFor, search } from '../assets/world/world.mjs';
const root = new URL('../', import.meta.url);
const read = p => readFileSync(new URL(p, root), 'utf8');
const js = read('assets/world/world.mjs');

test('every place on the world map is a real page; planned places say so', () => {
  for (const p of PLACES) {
    const file = p.href.split('#')[0];
    assert.ok(existsSync(new URL(file, root)), p.href);
  }
  assert.equal(PLACES.find(p => p.id === 'aift-os').status, 'in development');
  assert.match(PLACES.find(p => p.id === 'aetherion').status, /not yet a working companion/);
});

test('current location is recognised for pretty and .html URLs', () => {
  const cases = { '/': 'home', '/index.html': 'home', '/vision/': 'vision', '/vision/index.html': 'vision', '/tree/': 'tree', '/tree/seed': 'tree', '/tree/aetherion': 'aetherion',
    '/tree/aetherion.html': 'aetherion', '/works/aift-os': 'aift-os', '/works/': 'works', '/library/flight-paper': 'library',
    '/living-atlas/': 'atlas', '/connections/x': 'connections', '/explore/': 'explore', '/constellations': 'explore',
    '/living-spectrum.html': 'tree', '/pages': 'explore' };
  for (const [path, place] of Object.entries(cases)) assert.equal(placeFor(path), place, path);
});

test('universal search ranks title matches and needs every word', () => {
  const pages = [{ title: 'Aetherion Flight Paper', section: 'Library', summary: 'post-quantum network', url: 'a' },
    { title: 'Flight Deck', section: 'Works', summary: 'aetherion telemetry', url: 'b' }, { title: 'Seed', section: 'Tree', summary: '', url: 'c' }];
  assert.deepEqual(search(pages, 'aetherion flight').map(p => p.url), ['a', 'b']);
  assert.deepEqual(search(pages, '  '), []);
});

test('world layer is local-first: no network but the site index, storage clearable and optional', () => {
  assert.deepEqual([...js.matchAll(/fetch\(([^)]*)\)/g)].map(m => m[1]), ["url('data/search-index.json'"]);
  assert.doesNotMatch(js, /https?:\/\/(?!www\.w3\.org)/, 'no external hosts');
  for (const token of ['aift.world.remember', 'Forget my journey and saved places', 'Nothing is sent anywhere', 'store.drop(KEYS.journey)'])
    assert.ok(js.includes(token), token);
  assert.match(read('assets/world/world.css'), /prefers-reduced-motion: reduce\) \{ @view-transition \{ navigation: none; \} \}/);
  assert.match(read('assets/world/world.css'), /html\[data-calm\]/);
});

test('the world layer is on public pages except the preserved release and isolated identity entry', () => {
  const pages = [];
  const walk = dir => {
    for (const name of readdirSync(new URL(dir, root))) {
      const rel = dir + name;
      if (statSync(new URL(rel, root)).isDirectory()) {
        if (['tree/', 'works/', 'library/', 'explore/', 'connections/', 'living-atlas/'].some(d => (rel + '/').startsWith(d))) walk(rel + '/');
      } else if (name.endsWith('.html')) pages.push(rel);
    }
  };
  walk('');
  for (const d of ['tree/', 'works/', 'library/', 'explore/', 'connections/', 'living-atlas/']) walk(d);
  for (const page of new Set(pages)) {
    if (page === 'living-universe-full.html' || page === 'login.html') continue;
    const html = read(page);
    assert.match(html, /assets\/world\/world\.mjs/, page);
    assert.match(html, /assets\/world\/world\.css/, page);
  }
  assert.doesNotMatch(read('living-universe-full.html'), /assets\/world\//);
  const login = read('login.html');
  assert.doesNotMatch(login, /<script\b|<form\b|assets\/world\//i);
  assert.match(login, /Continue as a guest/);
});

test('the HUD moves to the top on pages with bottom-edge controls', () => {
  const re = new RegExp(js.match(/const TOP_HUD = \/(.+)\/;/)[1]);
  for (const p of ['/living-spectrum.html', '/living-spectrum', '/cinematic-world.html', '/cinematic-world']) assert.ok(re.test(p), p);
  // The homepage is viewport-dependent: the HUD is top at >=1024px and bottom below that.
  for (const p of ['/', '/index.html', '/tree/index.html', '/living-universe.html']) assert.ok(!re.test(p), p);
});

 test('Vision map destination is the full declaration and the shared menu enhancement is scoped', () => {
  assert.equal(PLACES.find(p => p.id === 'vision').href, 'vision/index.html');
  assert.match(js, /header\.site nav\[aria-label="Main"\]/);
  assert.match(js, /founders-covenant/);
  assert.match(js, /aria-keyshortcuts.*Alt\+M/);
});
