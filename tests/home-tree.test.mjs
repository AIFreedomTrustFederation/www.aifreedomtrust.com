import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const html = read('index.html');
const js = read('home-tree.mjs');

test('homepage hero is the Tree: still image first, live renderer optional', () => {
  const fig = html.slice(html.indexOf('data-live-tree'), html.indexOf('</figure>', html.indexOf('data-live-tree')));
  assert.ok(fig.length > 0, 'hero figure present');
  const srcs = [...fig.matchAll(/assets\/immutable\/tree-of-emergence-\d+\.[0-9a-f]{10}\.webp/g)].map(m => m[0]);
  assert.ok(srcs.length >= 2, 'fingerprinted still images in srcset');
  for (const src of srcs) assert.ok(existsSync(new URL('../' + src, import.meta.url)), src);
  assert.match(fig, /<canvas class="home-hero__live" hidden aria-hidden="true"/);
  assert.match(fig, /alt="The Tree of Emergence:/);
  assert.match(fig, /class="tree-motion" hidden aria-pressed="false"/);
  assert.match(html, /<script type="module" src="home-tree\.mjs"><\/script>/);
  assert.ok(html.indexOf('data-live-tree') < html.indexOf('id="hero-title"') + 4000, 'tree sits in the hero');
});

test('live Tree respects motion, data and device limits and never captures scrolling', () => {
  for (const token of ["prefers-reduced-motion: reduce", 'saveData', '2g', 'deviceMemory', 'hardwareConcurrency',
    'wheelZoom: false', 'IntersectionObserver', 'visibilitychange', 'renderer.stop()', "aria-pressed", 'requestIdleCallback'])
    assert.ok(js.includes(token), token);
  assert.match(js, /import\('\.\/assets\/living-spectrum\/tree-renderer\.mjs'\)/, 'renderer loaded lazily, unchanged');
  assert.doesNotMatch(js, /fetch\(|Math\.random/);
});

test('every page shares the Tree link preview with an absolute URL', () => {
  const img = 'https://aifreedomtrust.com/assets/aift-share-tree.jpg';
  assert.ok(existsSync(new URL('../assets/aift-share-tree.jpg', import.meta.url)));
  for (const page of ['index.html', 'tree/index.html', 'works/index.html', 'library/index.html', 'explore/index.html', 'pages.html']) {
    const h = read(page);
    assert.ok(h.includes(`<meta property="og:image" content="${img}">`), page);
    assert.ok(h.includes('<meta name="twitter:card" content="summary_large_image">'), page);
  }
});

test('spectrum runs crown to roots on dark glass', () => {
  const css = read('tree/tree.css');
  const order = ['161,43,240', '90,59,224', '47,107,255', '0,201,223', '0,200,83', '245,183,0', '232,66,18', '224,33,63'];
  const body = css.slice(css.indexOf('body{background-color'));
  const pos = order.map(c => body.indexOf(c));
  assert.ok(pos.every(p => p > 0), 'all phase colours present');
  assert.deepEqual([...pos].sort((a, b) => a - b), pos, 'violet → indigo → blue → cyan → green → yellow → orange → red');
  assert.match(body, /#000 100%/, 'black at the deepest roots');
  assert.match(css, /--glass:rgba\(4,6,11,\.8\d?\)/);
});

test('toroidal field: a vertical torus in spectrum order around the Tree, still when calm', async () => {
  const src = read('assets/world/torus-field.mjs');
  const { spectrumAt, loopPoints } = await import('../assets/world/torus-field.mjs');
  assert.deepEqual(spectrumAt(0), [0, 200, 83], 'green equilibrium plane at the centre');
  assert.deepEqual(spectrumAt(-1), [245, 248, 255], 'white crown');
  assert.ok(spectrumAt(0.7)[0] > 200 && spectrumAt(0.7)[1] < 60, 'red toward the roots');
  for (const L of [0.3, 1]) {
    const ys = loopPoints(L).map(p => p[1]);
    assert.ok(Math.min(...ys) < -0.5 * (0.55 + 0.45 * L) && Math.max(...ys) > 0.5 * (0.55 + 0.45 * L), 'each loop spans crown to roots');
  }
  for (const token of ['prefers-reduced-motion: reduce', 'data-calm', 'aift:calm', 'IntersectionObserver', 'visibilitychange', 'Math.max(0, (now - t0)'])
    assert.ok(src.includes(token), token);
  assert.match(html, /<canvas class="home-hero__field" data-torus-field aria-hidden="true"><\/canvas>/);
  assert.match(html, /<script type="module" src="assets\/world\/torus-field\.mjs"><\/script>/);
  assert.match(js, /querySelector\('canvas\.home-hero__live'\)/, 'live Tree never draws on the field canvas');
});

 test('hero rendering waits for explicit Play and the atlas waits until visible', () => {
  assert.match(js, /button\.addEventListener\('click', begin\)/);
  assert.doesNotMatch(js, /addEventListener\('load', begin/);
  const field = read('assets/world/torus-field.mjs');
  assert.match(field, /animate: false/);
  assert.match(field, /aift:hero-motion/);
  const atlas = read('fruit-atlas.js');
  assert.match(atlas, /if \(visible\) init\(\)/);
  assert.match(read('living-spectrum.html'), /<main id="main"/);
});
