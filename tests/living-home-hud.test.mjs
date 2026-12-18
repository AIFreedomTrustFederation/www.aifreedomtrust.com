import test from 'node:test';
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

const server = createServer(async (req, res) => {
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
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });

const VIEWPORTS = [
  [320, 568], [360, 800], [390, 844], [412, 915],
  [768, 1024], [1024, 768], [1280, 800], [1920, 1080],
];

const overlapInViewport = (hud, el) => !(hud.right <= el.left || hud.left >= el.right || hud.bottom <= el.top || hud.top >= el.bottom);

test('Living Home HUD never covers interactive controls at supported viewports', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    for (const [width, height] of VIEWPORTS) {
      await page.setViewportSize({ width, height });
      await page.goto(`${base}/`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.world-hud', { timeout: 5000 });
      const result = await page.evaluate(() => {
        const hud = document.querySelector('.world-hud');
        if (!hud) return { hud: null, overlaps: [] };
        const hr = hud.getBoundingClientRect();
        const overlap = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
        const controls = [...document.querySelectorAll('a, button, input, select, textarea, [role="button"]')]
          .filter(el => !el.closest('.world-hud'))
          .filter(el => {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) return false;
            if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false;
            const style = getComputedStyle(el);
            return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) !== 0;
          })
          .map(el => ({ tag: el.tagName, id: el.id, aria: el.getAttribute('aria-label'), r: el.getBoundingClientRect().toJSON() }));
        const overlaps = controls.filter(el => overlap(hr, el.r)).slice(0, 20);
        return { hud: hr.toJSON(), controls: controls.length, overlaps };
      });
      assert.ok(result.hud, `HUD missing at ${width}x${height}`);
      assert.equal(result.overlaps.length, 0, `HUD covers ${result.overlaps.length} control(s) at ${width}x${height}: ${JSON.stringify(result.overlaps)}`);
    }

    // Pointer and keyboard interaction with the HUD itself.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.world-hud', { timeout: 5000 });
    const compass = page.locator('.world-hud button').first();
    await compass.click();
    await page.waitForFunction(() => !document.querySelector('.world-panel')?.hidden, null, { timeout: 3000 });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.world-panel')?.hidden, null, { timeout: 3000 });
    await compass.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.world-panel')?.hidden, null, { timeout: 3000 });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.world-panel')?.hidden, null, { timeout: 3000 });
  } finally {
    await browser.close();
    server.close();
  }
});