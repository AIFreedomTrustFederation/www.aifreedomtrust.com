// Real-Chromium acceptance for living-spectrum.html.
// Requires a server on http://127.0.0.1:4178 and playwright.
// Usage: node tests/living-spectrum-browser.mjs   (screenshots -> artifacts/living-spectrum/)
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const BASE = process.env.LIVING_SPECTRUM_URL || 'http://127.0.0.1:4178/living-spectrum.html';
const OUT = 'artifacts/living-spectrum';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] } : {});
const results = [];

async function page(width, height, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: width < 800, isMobile: width < 800, reducedMotion: opts.reducedMotion ?? 'no-preference' });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(String(e)));
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('requestfailed', r => errors.push(`request failed: ${r.url()}`));
  p.on('request', r => { if (!r.url().startsWith('http://127.0.0.1')) errors.push(`remote request: ${r.url()}`); });
  await p.goto(BASE + (opts.query ?? ''));
  await p.waitForTimeout(1200);
  return { p, ctx, errors };
}

// Fraction of canvas pixels that are clearly lit (not background).
const litFraction = p => p.evaluate(() => {
  const c = document.getElementById('tree');
  const off = document.createElement('canvas'); off.width = 200; off.height = Math.round(200 * c.height / c.width);
  const g = off.getContext('2d'); g.drawImage(c, 0, 0, off.width, off.height);
  const d = g.getImageData(0, 0, off.width, off.height).data;
  let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 120) n++;
  return n / (d.length / 4);
});

for (const [w, h] of [[360, 740], [390, 844], [768, 1024], [1280, 800]]) {
  const { p, ctx, errors } = await page(w, h, { query: '?awakening=preview' });
  assert.equal(await p.isVisible('#tree-portals'),false);
  const dormant = await litFraction(p);
  for (let i = 0; i < 8; i++) await p.click('#next');
  await p.waitForTimeout(2600);
  const status = await p.textContent('#status');
  assert.match(status, /Awakening complete/);
  const awake = await litFraction(p);
  assert.ok(awake > dormant * 1.5 && awake > 0.01, `${w}: illumination did not grow (${dormant} -> ${awake})`);
  // Controls reachable and not overlapping the viewport edge.
  for (const id of ['next', 'reset']) {
    const box = await p.locator('#' + id).boundingBox();
    assert.ok(box && box.x >= 0 && box.y + box.height <= h, `${id} visible at ${w}`);
  }
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(overflow, false, `horizontal overflow at ${w}`);
  await p.screenshot({ path: `${OUT}/awake-${w}x${h}.png` });
  assert.deepEqual(errors, [], `${w}: ${errors.join('; ')}`);
  results.push({ width: w, dormant: +dormant.toFixed(4), awake: +awake.toFixed(4) });
  await ctx.close();
}

// Failure + retry + keyboard focus.
{
  const { p, ctx, errors } = await page(390, 844, { query: '?awakening=preview' });
  await p.click('#next'); await p.click('#next'); await p.click('#fail');
  assert.match(await p.textContent('#status'), /Blocked at Formation/);
  assert.equal(await p.isDisabled('#next'), true);
  await p.click('#retry');
  assert.match(await p.textContent('#status'), /Foundation verified/);
  await p.focus('#tree'); await p.keyboard.press('ArrowRight'); await p.keyboard.press('+');
  assert.deepEqual(errors, []);
  await ctx.close();
}

// Reduced motion -> calm, static, no animation loop.
{
  const { p, ctx, errors } = await page(390, 844, { reducedMotion: 'reduce' });
  const st = await p.evaluate(() => window.__livingSpectrum.renderer.state);
  assert.equal(st.mode, 'calm'); assert.equal(st.running, false); assert.equal(st.tier, 'calm');
  assert.equal(st.illumination, 1); assert.ok(await litFraction(p) > 0.01, 'default Calm Tree is visibly lit');
  assert.equal(await p.isVisible('#preview-controls'), false);
  assert.ok(await p.locator('#tree-portals a:visible').count() > 0,'at least one projected discovery link visible');
  assert.equal(await p.locator('.public-controls a[href="index.html#docs-title"]').count(),1);
  assert.equal(await p.isVisible('#quality'),false,'technical diagnostics collapsed');
  await p.locator('.journey-details summary').click();
  await p.click('#toggle-preview'); assert.equal(await p.isVisible('#preview-controls'), true);
  assert.equal(await p.evaluate(() => window.__livingSpectrum.renderer.state.illumination), 0);
  await p.click('#toggle-preview'); assert.equal(await p.isVisible('#preview-controls'), false);
  assert.equal(await p.evaluate(() => window.__livingSpectrum.renderer.state.illumination), 1);
  assert.equal(await p.getAttribute('[data-mode="calm"]', 'aria-pressed'), 'true');
  assert.ok(await p.locator('#tree-portals a:visible').count()>0,'fruits return after demonstration');
  await p.screenshot({ path: `${OUT}/calm-reduced-motion-390x844.png` });
  const dock = await p.locator('#awaken').boundingBox();
  assert.ok(dock.height < 844*.37,'compact public discovery dock with zoom tools');
  assert.equal(await p.locator('#tree-portals a').count(),28);
  assert.equal(await p.locator('#tree-portals a').first().textContent(),'');
  const colors=await p.locator('#tree-portals a[data-horizon]').evaluateAll(nodes=>nodes.map(n=>({outer:n.dataset.horizon,color:n.style.getPropertyValue('--fruit')})));
  assert.ok(colors.filter(f=>f.outer==='true').length>=8,'white outer horizon has discovery fruits');
  assert.ok(colors.filter(f=>f.outer==='true').every(f=>f.color.replace(/\s/g,'')==='rgb(255,255,255)'));
  assert.ok(new Set(colors.filter(f=>f.outer==='false').map(f=>f.color)).size>=4,'inner fruit colors follow the spectrum');
  const fruit=p.locator('#tree-portals a:visible').first();
  const target=await fruit.getAttribute('href');
  await fruit.click();
  assert.equal(await p.isVisible('#fruit-world'),true);
  assert.equal(await p.locator('#fruit-enter').getAttribute('href'),target);
  assert.ok((await p.textContent('#fruit-story')).length>35);
  await p.click('#fruit-return');
  assert.equal(await p.isVisible('#fruit-world'),false);
  for(let i=0;i<8;i++)await p.click('#zoom-in');
  assert.equal(await p.evaluate(()=>window.__livingSpectrum.renderer.state.zoom),16);
  await p.focus('#tree');await p.keyboard.press('ArrowRight');
  assert.notEqual(await p.evaluate(()=>window.__livingSpectrum.renderer.state.panX),0);
  await p.click('#home-view');
  assert.equal(await p.evaluate(()=>window.__livingSpectrum.renderer.state.zoom),1);
  assert.equal(await p.evaluate(()=>window.__livingSpectrum.renderer.state.panX),0);
  assert.deepEqual(errors, []);
  await ctx.close();
}

// Hidden tab stops the animation loop.
{
  const { p, ctx } = await page(1280, 800);
  assert.equal(await p.evaluate(() => window.__livingSpectrum.renderer.state.running), true);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  assert.equal(await p.evaluate(() => window.__livingSpectrum.renderer.state.running), false);
  await ctx.close();
}


// Homepage transparency: actual computed styles at phone and desktop sizes.
for (const width of [390, 1280]) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  await p.goto(BASE.replace('living-spectrum.html', 'index.html'));
  const selectors = ['main > section', '.founder-ribbon', '.cards a', '.principles article', '.status-card', '.project-card', '.structure-list > div', '.roadmap li', '.status-badge', '.tree-source-strip span', '.paper-button', '#fruit-atlas .fruit-atlas__shell', '#fruit-atlas .fruit-atlas__toolbar', '#fruit-atlas .fruit-atlas__details', 'footer.site'];
  for (const selector of selectors) {
    const styles = await p.locator(selector).evaluateAll(nodes => nodes.map(n => {
      const s = getComputedStyle(n);
      return {background:s.backgroundColor,image:s.backgroundImage,opacity:s.opacity,filter:s.backdropFilter};
    }));
    assert.ok(styles.length, selector);
    for (const s of styles) {
      assert.equal(s.background, 'rgba(0, 0, 0, 0)', selector);
      assert.equal(s.image, 'none', selector);
      assert.equal(s.opacity, '1', selector);
      assert.equal(s.filter, 'none', selector);
    }
  }
  assert.notEqual(await p.locator('.home-actions .begin').evaluate(n=>getComputedStyle(n).backgroundColor), 'rgba(0, 0, 0, 0)', 'primary action stays visible');
  assert.equal(await p.locator('.home-actions a[href="https://mysterion.aifreedomtrust.com/"]').count(),1);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth > innerWidth),false);
  await p.screenshot({path:OUT+'/homepage-transparent-'+width+'.png'});
  await p.goto(BASE.replace('living-spectrum.html', 'tree/index.html'));
  assert.notEqual(await p.locator('.hub-hero').evaluate(n=>getComputedStyle(n).backgroundColor),'rgba(0, 0, 0, 0)','other pages keep their existing styles');
  await ctx.close();
}
results.push({ homepageTransparency:'pass' });

// Homepage Fruit Atlas: six section fruits plus Mysterion Cortex.
{
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(String(e)));
  await p.goto(BASE.replace('living-spectrum.html', 'index.html'));
  await p.waitForTimeout(1200);
  await p.locator('#fruit-atlas-tree').scrollIntoViewIfNeeded();
  await p.waitForTimeout(1500);
  const fruits = await p.locator('.fruit-atlas__fruits a[data-fruit]').evaluateAll(n => n.map(a => ({ id: a.dataset.fruit, hidden: a.hidden, color: a.style.getPropertyValue('--fruit') })));
  assert.deepEqual(fruits.map(f => f.id), ['umbrella', 'tree-explorer', 'projects', 'structure', 'roadmap', 'docs-title', 'mysterion-cortex']);
  assert.ok(fruits.every(f => !f.hidden), 'all seven fruits on screen');
  assert.equal(new Set(fruits.slice(0,6).map(f => f.color)).size, 6, 'original six spectral colours preserved');
  assert.ok(fruits[6].color, 'Mysterion fruit is projected');
  // Hold the slow rotation still so the tap targets a stationary fruit.
  await p.evaluate(() => window.__fruitAtlas.renderer.stop());
  await p.waitForTimeout(100);
  const mysterion = p.locator('.fruit-atlas__fruits a[data-fruit="mysterion-cortex"]');
  await mysterion.click();
  assert.equal(await p.textContent('#fruit-detail-title'), 'Mysterion Cortex');
  assert.equal(await p.getAttribute('#fruit-detail-link', 'href'), 'https://mysterion.aifreedomtrust.com/');
  const fr = p.locator('.fruit-atlas__fruits a[data-fruit="roadmap"]');
  await fr.click();
  assert.equal(await p.textContent('#fruit-detail-title'), 'Path Ahead');
  assert.equal(await p.getAttribute('#fruit-detail-link', 'href'), '#roadmap');
  assert.doesNotMatch(p.url(), /#roadmap/, 'first touch selects, does not navigate');
  await p.click('#fruit-detail-link');
  await p.waitForTimeout(600);
  assert.match(p.url(), /#roadmap$/);
  await p.locator('#roadmap .fruit-return').click();
  await p.waitForTimeout(600);
  assert.match(p.url(), /#fruit-atlas$/);
  assert.equal(await p.$eval('#fruit-atlas-tree', c => getComputedStyle(c).touchAction), 'pan-y', 'vertical swipes scroll the page');
  // The embedded Tree must never cancel a plain wheel event (the page keeps scrolling),
  // and only Ctrl/Cmd + wheel zooms it.
  const wheel = ctrl => p.evaluate(c => {
    const ev = new WheelEvent('wheel', { deltaY: 200, ctrlKey: c, bubbles: true, cancelable: true });
    document.getElementById('fruit-atlas-tree').dispatchEvent(ev);
    return ev.defaultPrevented;
  }, ctrl);
  assert.equal(await wheel(false), false, 'plain wheel over the Tree scrolls the page');
  assert.equal(await p.evaluate(() => window.__fruitAtlas.renderer.state.zoom), 1);
  assert.equal(await wheel(true), true, 'Ctrl + wheel zooms the Tree');
  await p.evaluate(() => window.__fruitAtlas.renderer.resetView());
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await p.waitForTimeout(500);
  assert.equal(await p.evaluate(() => window.__fruitAtlas.renderer.state.running), false, 'animation pauses off screen');
  await p.evaluate(() => document.getElementById('fruit-atlas').scrollIntoView());
  await p.waitForTimeout(1200);
  await p.screenshot({ path: `${OUT}/homepage-fruit-atlas-412x915.png` });
  assert.deepEqual(errors, []);
  results.push({ homepageAtlas: 'pass' });
  await ctx.close();
}

await browser.close();
console.log(JSON.stringify({ ok: true, results }, null, 2));
