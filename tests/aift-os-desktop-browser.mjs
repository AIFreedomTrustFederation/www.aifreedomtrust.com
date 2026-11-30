// Real-browser acceptance for the AIFT-OS Universal Desktop slice (/os/).
// Usage: AIFT_OS_BASE=http://127.0.0.1:4179/ node tests/aift-os-desktop-browser.mjs
// Works against a local static server or a Cloudflare Pages preview URL.
import { mkdir, writeFile } from 'node:fs/promises';

let pw;
try { pw = await import('playwright'); } catch { pw = await import('playwright-core'); }
const { chromium, devices } = pw;
const base = (process.env.AIFT_OS_BASE || 'http://127.0.0.1:4179/').replace(/\/?$/, '/');
const out = process.env.AIFT_OS_ARTIFACTS || 'artifacts/aift-os';
await mkdir(out, { recursive: true });
const launch = { headless: true, args: ['--no-sandbox'] };
if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH;
const browser = await chromium.launch(launch);
const results = [];
const check = (project, name, ok, detail = '') => { results.push({ project, name, ok: Boolean(ok), detail: String(detail) }); console.log(`${ok ? 'PASS' : 'FAIL'} [${project}] ${name}${detail ? ` — ${detail}` : ''}`); };
const origin = new URL(base).origin;

function watch(page, sink) {
  page.on('pageerror', (e) => sink.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/127\.0\.0\.1:8080|ERR_CONNECTION_REFUSED|net::ERR|Failed to load resource/.test(m.text())) sink.console.push(m.text()); });
  page.on('response', (r) => { if (r.url().startsWith(origin) && r.status() >= 400) sink.http.push(`${r.status()} ${r.url().slice(origin.length)}`); });
}
async function ready(page) {
  const res = await page.goto(base + 'os/', { waitUntil: 'load', timeout: 45000 });
  await page.waitForSelector('body[data-ready="true"]', { timeout: 20000 });
  return res;
}
const winSel = (app) => `.win[data-app="${app}"]`;

// ------------------------------------------------------------------ desktop
{
  const P = 'desktop';
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const sink = { errors: [], console: [], http: [] };
  watch(page, sink);
  const res = await ready(page);
  check(P, 'os/ loads with HTTP 200', res.status() === 200, res.status());
  const reg = await page.evaluate(() => ({ count: window.__aiftOS.registry.count, by: window.__aiftOS.registry.byStatus }));
  check(P, 'registry.json loaded', reg.count >= 20, JSON.stringify(reg));
  const icons = await page.locator('#desktop-icons .desk-icon').count();
  check(P, 'launcher icons are driven by registry (launchable apps only)', icons >= 6, `${icons} icons`);

  // Launch the repo-backed Living Universe app.
  await page.locator('#desktop-icons .desk-icon[data-app="org.aift.living-universe"]').click();
  await page.waitForSelector(winSel('org.aift.living-universe'));
  const frame = page.frameLocator(`${winSel('org.aift.living-universe')} iframe`);
  await page.waitForFunction((s) => { const f = document.querySelector(s); try { return f?.contentDocument?.readyState === 'complete' && f.contentDocument.title.length > 0; } catch { return false; } }, `${winSel('org.aift.living-universe')} iframe`, { timeout: 30000 });
  const luTitle = await page.evaluate((s) => document.querySelector(s).contentDocument.title, `${winSel('org.aift.living-universe')} iframe`);
  check(P, 'Living Universe window renders the Awakening of the Tree page', /Awakening of the Tree/.test(luTitle), luTitle);
  await page.selectOption(`${winSel('org.aift.living-universe')} select`, 'atlas');
  await page.waitForFunction((s) => { try { return /Atlas/.test(document.querySelector(s).contentDocument.title); } catch { return false; } }, `${winSel('org.aift.living-universe')} iframe`, { timeout: 20000 });
  check(P, 'Living Universe view switch loads the Atlas', true);
  void frame;

  // Launch the Covenant Library via the dock.
  await page.locator('.dock-item[data-app="org.aift.covenant-library"]').click();
  await page.waitForSelector(`${winSel('org.aift.covenant-library')} .integrity.ok`, { timeout: 20000 });
  const h1 = await page.locator(`${winSel('org.aift.covenant-library')} .md h1`).first().textContent();
  check(P, 'Covenant Library renders a SHA-256-verified canonical document', /Doctrine and Covenant/.test(h1), h1);
  await page.locator(`${winSel('org.aift.covenant-library')} .lib-list button`, { hasText: 'Federation Governance' }).click();
  await page.waitForFunction(() => /Governance/.test(document.querySelector('.win[data-app="org.aift.covenant-library"] .md h1')?.textContent || ''));
  check(P, 'Library opens a second pinned document', true);

  // Window operations on the Library window.
  const lib = page.locator(winSel('org.aift.covenant-library'));
  const lu = page.locator(winSel('org.aift.living-universe'));
  await lu.locator('.win-title').click();
  check(P, 'focus: clicking a window focuses it', await lu.evaluate((e) => e.classList.contains('focused')));
  const b0 = await lu.boundingBox();
  const bb = await lu.locator('.win-title').boundingBox();
  await page.mouse.move(bb.x + 20, bb.y + bb.height / 2);
  await page.mouse.down();
  await page.mouse.move(bb.x + 140, bb.y + bb.height / 2 + 60, { steps: 8 });
  await page.mouse.up();
  const b1m = await lu.boundingBox();
  check(P, 'move: dragging the title bar moves the window', Math.abs(b1m.x - b0.x - 120) < 6 && Math.abs(b1m.y - b0.y - 60) < 6, `${Math.round(b0.x)},${Math.round(b0.y)} → ${Math.round(b1m.x)},${Math.round(b1m.y)}`);
  const lb = await lib.boundingBox();
  await page.mouse.click(lb.x + 30, lb.y + lb.height - 12);
  check(P, 'focus: clicking a partly covered window raises it', await lib.evaluate((e) => e.classList.contains('focused')));
  const b1 = await lib.boundingBox();
  await lib.locator('.win-bar').focus();
  await page.keyboard.press('ArrowRight');
  const b2 = await lib.boundingBox();
  check(P, 'keyboard: arrow key moves the focused window', Math.abs(b2.x - b1.x - 16) < 3, `${Math.round(b1.x)} → ${Math.round(b2.x)}`);
  await lib.locator('[data-act="max"]').click();
  const bm = await lib.boundingBox();
  check(P, 'maximize fills the desktop', await lib.evaluate((e) => e.classList.contains('maximized')) && bm.width > 1400, Math.round(bm.width));
  await lib.locator('[data-act="max"]').click();
  check(P, 'restore from maximize', !(await lib.evaluate((e) => e.classList.contains('maximized'))));
  await lib.locator('[data-act="min"]').click();
  check(P, 'minimize hides the window', await lib.isHidden());
  await page.locator('.dock-item[data-app="org.aift.covenant-library"]').click();
  check(P, 'dock restores a minimized window', await lib.isVisible() && await lib.evaluate((e) => e.classList.contains('focused')));

  // Permissions display.
  await lib.locator('[data-act="info"]').click();
  await page.waitForSelector('#appinfo:not([hidden]) .perm-table');
  const perms = await page.locator('#appinfo .perm-table tbody tr').count();
  check(P, 'per-app permissions are displayed with enforcement notes', perms >= 2, `${perms} permissions`);
  await page.keyboard.press('Escape');
  check(P, 'Escape closes the dialog', await page.locator('#appinfo').isHidden());

  // Command palette → Registry Health (verified system service).
  await page.keyboard.press('Control+k');
  check(P, 'Ctrl+K opens the command palette', await page.locator('#palette').isVisible());
  await page.keyboard.type('registry health');
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${winSel('org.aift.system.health')} tbody tr`, { timeout: 60000 });
  await page.waitForFunction(() => /passed/.test(document.querySelector('.win[data-app="org.aift.system.health"] .summary')?.textContent || ''), null, { timeout: 60000 });
  const health = await page.evaluate(() => window.__aiftOS.state.healthResults.map((r) => ({ id: r.id, ok: r.ok, detail: r.detail })));
  const must = ['org.aift.living-universe', 'org.aift.covenant-library', 'org.aift.system.health', 'org.aift.system.status', 'org.aift.app-center', 'org.aift.system.settings', 'org.aift.aetherion'];
  const local = health.filter((h) => must.includes(h.id));
  check(P, 'Registry Health measures same-site entry points and all pass', local.length === must.length && local.every((h) => h.ok === true), local.map((h) => `${h.id.split('.').pop()}:${h.ok}`).join(' '));
  const lib14 = health.find((h) => h.id === 'org.aift.covenant-library');
  check(P, 'Library content-hash check verifies every pinned document', /14\/14 documents match/.test(lib14.detail), lib14.detail);
  const summary = await page.locator(`${winSel('org.aift.system.health')} .summary`).textContent();
  check(P, 'health summary (informational, includes external sites)', true, summary);

  // Aetherion: truthful mode.
  await page.keyboard.press('Control+k');
  await page.keyboard.type('open aetherion');
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${winSel('org.aift.aetherion')}[data-app] .ae[data-mode]`, { timeout: 15000 });
  const mode = await page.locator(`${winSel('org.aift.aetherion')} .ae`).getAttribute('data-mode');
  const statusText = await page.locator(`${winSel('org.aift.aetherion')} .ae-text`).textContent();
  check(P, 'Aetherion reports a truthful connection mode', mode === 'deterministic' ? /Deterministic mode/.test(statusText) : mode === 'local-inference', `${mode}: ${statusText.slice(0, 110)}`);
  if (mode === 'deterministic') {
    await page.locator(`${winSel('org.aift.aetherion')} .ae-in`).fill('status');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /Registry: \d+ apps/.test(document.querySelector('.win[data-app="org.aift.aetherion"] .ae-log')?.textContent || ''));
    check(P, 'deterministic mode answers from real system state, labelled "no AI"', /Deterministic mode · no AI/.test(await page.locator(`${winSel('org.aift.aetherion')} .ae-log`).textContent()));
    await page.locator(`${winSel('org.aift.aetherion')} .ae-in`).fill('what is the meaning of life');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
    const last = await page.locator(`${winSel('org.aift.aetherion')} .ae-ai .ae-msg`).last().textContent();
    check(P, 'deterministic mode does not fabricate free-form answers', /keyword match, not an answer|can't answer free-form/.test(last), last.slice(0, 120));
  }

  // Launcher search + truthful readiness.
  await page.locator('#btn-launcher').click();
  await page.locator('#launcher-search').fill('mobox');
  const lg = await page.locator('#launcher-grid').textContent();
  check(P, 'launcher search shows real readiness (MoBox not available in browser)', /Not available here/.test(lg) && /MoBox/.test(lg));
  await page.keyboard.press('Escape');

  // Notifications.
  const notes = await page.evaluate(() => window.__aiftOS.notifications.length);
  check(P, 'notifications are recorded in the notification center', notes >= 2, `${notes}`);

  // Session recovery.
  const before = await page.evaluate(() => window.__aiftOS.wm.list().map((w) => w.appId).sort());
  await page.waitForTimeout(400);
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('body[data-ready="true"]');
  const after = await page.evaluate(() => window.__aiftOS.wm.list().map((w) => w.appId).sort());
  check(P, 'session recovery reopens the same windows after reload', JSON.stringify(before) === JSON.stringify(after) && after.length >= 4, after.join(','));
  const restoredNote = await page.evaluate(() => window.__aiftOS.notifications.some((n) => n.title === 'Session restored'));
  check(P, 'session restore is announced', restoredNote);
  await page.screenshot({ path: `${out}/desktop-session.png` });

  // Close.
  const n0 = await page.locator('.win').count();
  await page.locator(`${winSel('org.aift.system.health')} [data-act="close"]`).click();
  check(P, 'close removes the window', (await page.locator('.win').count()) === n0 - 1);

  // Accessibility modes.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('body[data-ready="true"]');
  check(P, 'prefers-reduced-motion is honoured', await page.evaluate(() => document.body.classList.contains('reduced-motion')));
  await page.evaluate(() => window.__aiftOS.updateSettings({ contrast: 'high' }));
  check(P, 'high-contrast setting applies', await page.evaluate(() => document.body.classList.contains('high-contrast')));
  await page.screenshot({ path: `${out}/desktop-high-contrast.png` });
  await page.evaluate(() => window.__aiftOS.updateSettings({ contrast: 'auto' }));
  const tabStops = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => !b.hasAttribute('aria-label') && !b.textContent.trim()).length);
  check(P, 'every button has an accessible name', tabStops === 0, `${tabStops} unnamed`);

  const osErrors = await page.evaluate(() => window.__aiftOS.state.errors);
  check(P, '0 JavaScript errors', sink.errors.length === 0 && osErrors.length === 0, [...sink.errors, ...osErrors].join(' | '));
  check(P, '0 same-origin HTTP errors', sink.http.length === 0, sink.http.join(', '));
  await ctx.close();
}

// ------------------------------------------------------------------- mobile
{
  const P = 'pixel7';
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await ctx.newPage();
  const sink = { errors: [], console: [], http: [] };
  watch(page, sink);
  await ready(page);
  check(P, 'mobile mode active', await page.evaluate(() => document.body.classList.contains('mobile')));
  check(P, 'mobile home grid visible', await page.locator('#mobile-home .desk-icon').first().isVisible());
  await page.screenshot({ path: `${out}/pixel7-home.png` });
  await page.locator('#mobile-home .desk-icon[data-app="org.aift.covenant-library"]').tap();
  await page.waitForSelector(`${winSel('org.aift.covenant-library')} .integrity.ok`, { timeout: 20000 });
  const vp = page.viewportSize();
  const box = await page.locator(winSel('org.aift.covenant-library')).boundingBox();
  check(P, 'apps open full-screen', Math.abs(box.width - vp.width) <= 1, `${Math.round(box.width)} of ${vp.width}`);
  await page.screenshot({ path: `${out}/pixel7-library.png` });
  await page.locator('#btn-palette').tap();
  await page.locator('#palette-input').fill('open living universe');
  await page.keyboard.press('Enter');
  await page.waitForSelector(winSel('org.aift.living-universe'));
  await page.waitForTimeout(300);
  const visible = await page.evaluate(() => [...document.querySelectorAll('.win')].filter((w) => !w.hidden).length);
  check(P, 'only one app is visible at a time', visible === 1, `${visible} visible`);
  await page.locator('.dock-home').tap();
  await page.waitForTimeout(200);
  check(P, 'Home returns to the app grid', await page.locator('#mobile-home .desk-icon').first().isVisible() && (await page.evaluate(() => [...document.querySelectorAll('.win')].filter((w) => !w.hidden).length)) === 0);
  await page.locator('.dock-item[data-app="org.aift.covenant-library"]').tap();
  check(P, 'dock switches back to a running app', await page.locator(winSel('org.aift.covenant-library')).isVisible());
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  check(P, 'no horizontal overflow', !overflow);
  const osErrors = await page.evaluate(() => window.__aiftOS.state.errors);
  check(P, '0 JavaScript errors', sink.errors.length === 0 && osErrors.length === 0, [...sink.errors, ...osErrors].join(' | '));
  check(P, '0 same-origin HTTP errors', sink.http.length === 0, sink.http.join(', '));
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
const report = { base, at: new Date().toISOString(), total: results.length, passed: results.length - failed.length, failed: failed.length, results };
await writeFile(`${out}/acceptance.json`, JSON.stringify(report, null, 2));
console.log(`\n${report.passed}/${report.total} checks passed against ${base}`);
process.exit(failed.length ? 1 : 0);
