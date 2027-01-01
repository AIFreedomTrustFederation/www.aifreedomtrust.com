// Living Home HUD: the fixed world compass must never intercept the homepage's own controls.
// Runs in .github/workflows/living-universe-browser.yml (needs `playwright` and Chromium).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

let server;
let base;
let browser;

before(async () => {
  server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      let file = normalize(join(root, decodeURIComponent(url.pathname)));
      if (!file.startsWith(root)) { res.writeHead(403); res.end('forbidden'); return; }
      if (url.pathname === '/' || url.pathname === '') file = join(root, 'index.html');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404); res.end('not found');
    }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  server?.close();
});

const VIEWPORTS = [
  [320, 568], [360, 640], [360, 800], [390, 844], [412, 915],
  [768, 1024], [1024, 768], [1280, 800], [1920, 1080],
];
// The viewports where the HUD used to sit over the hero's controls (issue #82 8248431557).
const PHONES = [[320, 568], [360, 640], [412, 915]];

async function phone(width, height, options = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, ...options });
  // Record where every real tap or click lands, before any page script runs.
  await context.addInitScript(() => {
    window.__landed = [];
    document.addEventListener('click', e => {
      window.__landed.push(e.target.closest('a, button')?.textContent.trim().replace(/\s+/g, ' ') ?? e.target.tagName);
      if (e.target.closest('a[href]')) e.preventDefault();
    }, true);
  });
  const page = await context.newPage();
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.world-hud', { timeout: 5000 });
  return { context, page };
}

// Every visible control outside the HUD: it must not overlap the HUD, and the point at
// its centre must hit the control itself, not the HUD.
const coverage = () => {
  const hud = document.querySelector('.world-hud');
  if (!hud) return { hud: null, overlaps: [], intercepted: [] };
  const hr = hud.getBoundingClientRect();
  const overlap = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
  const label = el => (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 60);
  const controls = [...document.querySelectorAll('a, button, input, select, textarea, summary, [role="button"]')]
    .filter(el => !el.closest('.world-hud, .world-panel'))
    .filter(el => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false;
      const style = getComputedStyle(el);
      return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) !== 0;
    });
  const overlaps = controls.filter(el => overlap(hr, el.getBoundingClientRect())).map(label);
  const intercepted = controls.filter(el => {
    const r = el.getBoundingClientRect();
    const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1);
    const y = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1);
    return Boolean(document.elementFromPoint(x, y)?.closest('.world-hud'));
  }).map(label);
  return { hud: hr.toJSON(), docked: hud.classList.contains('is-docked'), position: getComputedStyle(hud).position, overlaps, intercepted };
};

test('at first paint the HUD covers and intercepts no control at any supported viewport', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    for (const [width, height] of VIEWPORTS) {
      await page.setViewportSize({ width, height });
      await page.goto(`${base}/`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.world-hud', { timeout: 5000 });
      const result = await page.evaluate(coverage);
      assert.ok(result.hud, `HUD missing at ${width}x${height}`);
      assert.ok(result.hud.width > 0 && result.hud.bottom > 0 && result.hud.top < height, `HUD not visible at ${width}x${height}`);
      assert.deepEqual(result.overlaps, [], `HUD overlaps controls at ${width}x${height}`);
      assert.deepEqual(result.intercepted, [], `HUD intercepts controls at ${width}x${height}`);
    }
  } finally {
    await page.close();
  }
});

// The Play button is unhidden by home-tree.mjs after first paint. Its slot is reserved in
// home.css, so the caption links must sit exactly where they were before any script ran.
test('the Tree caption does not reflow when the Play button appears', async () => {
  const caption = () => [...document.querySelectorAll('.home-hero__tree figcaption a')]
    .map(a => { const r = a.getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)}`; });
  for (const [width, height] of [...PHONES, [768, 1024], [1280, 800]]) {
    const still = await browser.newContext({ viewport: { width, height }, javaScriptEnabled: false });
    const live = await browser.newContext({ viewport: { width, height } });
    try {
      const before = await still.newPage();
      await before.goto(`${base}/`, { waitUntil: 'networkidle' });
      const after = await live.newPage();
      await after.goto(`${base}/`, { waitUntil: 'networkidle' });
      await after.waitForFunction(() => !document.querySelector('.tree-motion').hidden, null, { timeout: 4000 });
      assert.deepEqual(await after.evaluate(caption), await before.evaluate(caption), `caption reflowed at ${width}x${height}`);
    } finally {
      await still.close();
      await live.close();
    }
  }
});

test('real taps on the hero, Tree and Math controls reach them on narrow phones', async () => {
  for (const [width, height] of PHONES) {
    const { context, page } = await phone(width, height);
    try {
      for (const name of ['Open the living Tree of Emergence', 'Explore the living geometry →', 'Mathematical foundations →', 'Explore Creative Intelligence']) {
        const target = page.getByRole('link', { name, exact: true }).first();
        await target.tap({ timeout: 4000 });
        const landed = await page.evaluate(() => window.__landed.at(-1));
        const expected = name === 'Open the living Tree of Emergence' ? '' : name;
        assert.equal(landed, expected, `tap on "${name}" at ${width}x${height} landed on "${landed}"`);
      }
      const play = page.locator('figure[data-live-tree] .tree-motion');
      if (await play.isVisible()) {
        await play.tap({ timeout: 4000 });
        assert.equal(await page.evaluate(() => window.__landed.at(-1)), 'Play', `Play tap at ${width}x${height}`);
        await page.waitForFunction(() => /Loading…|Pause|Play/.test(document.querySelector('.tree-motion').textContent), null, { timeout: 3000 });
      }
    } finally {
      await context.close();
    }
  }
});

test('the Math link navigates for real at 320x568', async () => {
  const context = await browser.newContext({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  try {
    await page.goto(`${base}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.world-hud', { timeout: 5000 });
    await Promise.all([
      page.waitForURL(/\/living-mathematics\.html$/, { timeout: 5000 }),
      page.getByRole('link', { name: 'Mathematical foundations →', exact: true }).tap(),
    ]);
  } finally {
    await context.close();
  }
});

test('scrolling: the HUD rests in its row over the hero, floats after the Tree, and nothing below moves', async () => {
  for (const [width, height] of PHONES) {
    const { context, page } = await phone(width, height);
    try {
      let state = await page.evaluate(coverage);
      assert.equal(state.docked, true, `HUD should rest in its row at the top at ${width}x${height}`);
      const figureTop = () => page.evaluate(() => document.querySelector('[data-live-tree]').getBoundingClientRect().top + scrollY);
      const before = await figureTop();

      // Scroll through the hero a step at a time: the docked HUD scrolls with the page and
      // never lands on a hero control.
      const heroEnd = await page.evaluate(() => document.querySelector('[data-live-tree]').getBoundingClientRect().bottom + scrollY);
      for (let y = 0; y < heroEnd; y += Math.round(height / 4)) {
        await page.evaluate(top => window.scrollTo(0, top), y);
        await page.waitForTimeout(60);
        state = await page.evaluate(coverage);
        if (state.docked) assert.deepEqual(state.intercepted, [], `docked HUD intercepts at scroll ${y}, ${width}x${height}`);
      }

      await page.evaluate(top => window.scrollTo(0, top), Math.ceil(heroEnd + 40));
      await page.waitForFunction(() => !document.querySelector('.world-hud').classList.contains('is-docked'), null, { timeout: 2000 });
      state = await page.evaluate(coverage);
      assert.equal(state.position, 'fixed', `HUD should float past the Tree at ${width}x${height}`);
      assert.ok(state.hud.bottom <= height && state.hud.right <= width && state.hud.top > height / 2, `floating HUD should sit bottom right at ${width}x${height}: ${JSON.stringify(state.hud)}`);
      assert.equal(await figureTop(), before, `layout moved when the HUD floated at ${width}x${height}`);

      // The floating compass still works by touch, and its panel fits the screen.
      await page.locator('.world-compass').tap();
      await page.waitForFunction(() => !document.querySelector('.world-panel').hidden, null, { timeout: 3000 });
      const panel = await page.evaluate(() => document.querySelector('.world-panel').getBoundingClientRect().toJSON());
      assert.ok(panel.top >= 0 && panel.bottom <= height && panel.left >= 0 && panel.right <= width, `panel off screen at ${width}x${height}: ${JSON.stringify(panel)}`);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('.world-panel').hidden, null, { timeout: 3000 });

      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForFunction(() => document.querySelector('.world-hud').classList.contains('is-docked'), null, { timeout: 2000 });
      assert.equal(await figureTop(), before, `layout moved when the HUD docked again at ${width}x${height}`);

      // Opened while docked, the panel opens below the HUD, inside the screen.
      await page.locator('.world-compass').tap();
      await page.waitForFunction(() => !document.querySelector('.world-panel').hidden, null, { timeout: 3000 });
      const docked = await page.evaluate(() => ({ hud: document.querySelector('.world-hud').getBoundingClientRect().toJSON(), panel: document.querySelector('.world-panel').getBoundingClientRect().toJSON() }));
      assert.ok(docked.panel.top >= docked.hud.bottom && docked.panel.bottom <= height, `docked panel placement at ${width}x${height}: ${JSON.stringify(docked)}`);
    } finally {
      await context.close();
    }
  }
});

test('keyboard: the compass is in the tab order, opens with Enter or Alt+M and returns focus on Escape', async () => {
  for (const [width, height] of [[320, 568], [1280, 800]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    try {
      await page.goto(`${base}/`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.world-hud', { timeout: 5000 });
      let reached = false;
      for (let i = 0; i < 40 && !reached; i++) {
        await page.keyboard.press('Tab');
        reached = await page.evaluate(() => document.activeElement?.classList.contains('world-compass'));
      }
      assert.ok(reached, `Tab never reached the compass at ${width}x${height}`);
      const focusRing = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
      assert.notEqual(focusRing, 'none', `compass has no visible focus at ${width}x${height}`);
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.querySelector('.world-panel').hidden, null, { timeout: 3000 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('.world-panel').hidden, null, { timeout: 3000 });
      assert.ok(await page.evaluate(() => document.activeElement?.classList.contains('world-compass')), `focus not returned at ${width}x${height}`);
      await page.evaluate(() => document.activeElement.blur());
      await page.keyboard.press('Alt+m');
      await page.waitForFunction(() => !document.querySelector('.world-panel').hidden, null, { timeout: 3000 });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('.world-panel').hidden, null, { timeout: 3000 });
    } finally {
      await page.close();
    }
  }
});

test('reduced motion: same clear layout, compass still opens', async () => {
  for (const [width, height] of PHONES) {
    const { context, page } = await phone(width, height, { reducedMotion: 'reduce' });
    try {
      const result = await page.evaluate(coverage);
      assert.deepEqual(result.overlaps, [], `reduced motion: HUD overlaps controls at ${width}x${height}`);
      assert.deepEqual(result.intercepted, [], `reduced motion: HUD intercepts controls at ${width}x${height}`);
      await page.locator('.world-compass').tap();
      await page.waitForFunction(() => !document.querySelector('.world-panel').hidden, null, { timeout: 3000 });
    } finally {
      await context.close();
    }
  }
});

test('both DreamWeaver entrances open the /dreamweaver route and keep carrying the shift', async () => {
  const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
  try {
    await page.goto(`${base}/`, { waitUntil: 'networkidle' });
    const read = () => page.evaluate(() => [...document.querySelectorAll('a[data-uxi-portal="dreamweaver"]')]
      .map(a => ({ href: a.getAttribute('href'), carry: a.hasAttribute('data-uxi-carry-shift') })));
    let links = await read();
    assert.equal(links.length, 2);
    for (const link of links) {
      assert.equal(link.href, 'https://mysterion.aifreedomtrust.com/dreamweaver');
      assert.equal(link.carry, true);
    }
    await page.locator('[data-uxi-shift-toggle]').first().click();
    links = await read();
    for (const link of links) assert.equal(link.href, 'https://mysterion.aifreedomtrust.com/dreamweaver?shift=light');
  } finally {
    await page.close();
  }
});
