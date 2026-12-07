// Phase II real-browser acceptance: security headers/CSP, new read-only apps,
// workspaces/tiling/drag-and-drop, Files, Aetherion consent + local gateway.
// Usage: AIFT_OS_BASE=<site root> [AIFT_GATEWAY_CODE_FILE=/tmp/code] [AIFT_GATEWAY_REAL=1] node tests/aift-os-phase2-browser.mjs
// The gateway end-to-end block runs only when AIFT_GATEWAY_CODE_FILE is set and
// an Aetherion gateway is listening on 127.0.0.1:8796 with this origin allowed:
// tests/mock-gateway.mjs (emulator: offline → live → ready) or, with
// AIFT_GATEWAY_REAL=1, the real AIFT-Runtime gateway + model (see
// tests/run-real-gateway-e2e.sh); the code file must receive the pairing code.
// With AIFT_LEGACY_DECOY_HITS set (and no gateway), it proves the desktop never
// contacts the legacy 8794/8080 ports (tests/legacy-port-decoy.mjs).
import { mkdir, writeFile, readFile } from 'node:fs/promises';

let pw;
try { pw = await import('playwright'); } catch { pw = await import('playwright-core'); }
const { chromium, devices } = pw;
const base = (process.env.AIFT_OS_BASE || 'http://127.0.0.1:4179/').replace(/\/?$/, '/');
const out = process.env.AIFT_OS_ARTIFACTS || 'artifacts/aift-os-phase2';
const codeFile = process.env.AIFT_GATEWAY_CODE_FILE || '';
const realGateway = process.env.AIFT_GATEWAY_REAL === '1';
const idleMs = Number(process.env.AIFT_GATEWAY_IDLE_MS || 0); // gateway idle-unload timeout (emulator: same env)
const legacyHitsFile = process.env.AIFT_LEGACY_DECOY_HITS || ''; // gateway-only run: no gateway, decoys on 8794/8080 (tests/legacy-port-decoy.mjs)
await mkdir(out, { recursive: true });
const launch = { headless: true, args: ['--no-sandbox'] };
if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH;
const browser = await chromium.launch(launch);
const results = [];
const check = (project, name, ok, detail = '') => { results.push({ project, name, ok: Boolean(ok), detail: String(detail) }); console.log(`${ok ? 'PASS' : 'FAIL'} [${project}] ${name}${detail ? ` — ${detail}` : ''}`); };
const origin = new URL(base).origin;
const winSel = (app) => `.win[data-app="${app}"]`;
function watch(page, sink) {
  page.on('pageerror', (e) => sink.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_CONNECTION_REFUSED|net::ERR|Failed to load resource|127\.0\.0\.1:\d+/.test(m.text())) sink.console.push(m.text()); });
  page.on('request', (r) => { const u = new URL(r.url()); if (/^(127\.0\.0\.1|localhost)$/.test(u.hostname) && u.origin !== origin) sink.loopback.push(r.url()); });
  page.on('response', (r) => { if (r.url().startsWith(origin) && r.status() >= 400) sink.http.push(`${r.status()} ${r.url().slice(origin.length)}`); });
}
async function ready(page) {
  const res = await page.goto(base + 'os/', { waitUntil: 'load', timeout: 45000 });
  await page.waitForSelector('body[data-ready="true"]', { timeout: 20000 });
  return res;
}
async function openApp(page, id) {
  await page.evaluate((x) => window.__aiftOS.openApp(x), id);
  await page.waitForSelector(winSel(id), { timeout: 15000 });
  return page.locator(winSel(id));
}

{
  const P = 'desktop';
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const sink = { errors: [], console: [], http: [], loopback: [] };
  watch(page, sink);
  const res = await ready(page);
  const csp = res.headers()['content-security-policy'] || '';
  check(P, 'CSP enforced on /os/ (script-src self, no unsafe-inline, frame-ancestors self)', /script-src 'self'/.test(csp) && !/unsafe-inline/.test(csp) && /frame-ancestors 'self'/.test(csp), csp.slice(0, 90));
  check(P, 'no loopback request on load (nothing contacts your device before you allow it)', sink.loopback.length === 0, sink.loopback.join(', '));
  const icons = await page.evaluate(() => [...document.querySelectorAll('#desktop-icons .app-icon')].every((e) => getComputedStyle(e).getPropertyValue('--app-color').trim().startsWith('#')));
  check(P, 'icon colours applied via CSSOM under CSP', icons);

  // Read-only app slices
  const ac = await openApp(page, 'org.aift.aethercoin-simulator');
  await page.waitForFunction((s) => document.querySelector(s)?.querySelector('.win-body')?.dataset.genesisBalance, winSel('org.aift.aethercoin-simulator'), { timeout: 20000 });
  const bal = await ac.locator('.win-body').getAttribute('data-genesis-balance');
  check(P, 'AetherCoin simulator runs the hash-verified upstream policy (2624.6818 ATC, matches biozoe-sim)', bal === '2624.6818', bal);
  check(P, 'AetherCoin shows the education-only, not-money banner', /not money/i.test(await ac.locator('.ac-banner').textContent()));
  const gx = await openApp(page, 'org.aift.genesis-explorer');
  await gx.locator('.gx-table tbody tr').first().waitFor({ timeout: 15000 });
  await gx.locator('summary', { hasText: 'Check a JSON' }).click();
  await gx.locator('.gx-in').fill('{"name": 5}');
  await gx.locator('.gx-run').click();
  const gxOut = await gx.locator('.gx-out').textContent();
  check(P, 'Genesis explorer shows pinned Trust schema and reports validation problems', /problem/.test(gxOut) && /purpose/.test(gxOut), gxOut.slice(0, 80));
  const my = await openApp(page, 'org.aift.mysterion');
  await page.waitForFunction((s) => Number(document.querySelector(s)?.querySelector('.win-body')?.dataset.nodes) > 30, winSel('org.aift.mysterion'), { timeout: 20000 });
  check(P, 'Mysterion graph built from registry + index + library', true, `${await my.locator('.win-body').getAttribute('data-nodes')} nodes / ${await my.locator('.win-body').getAttribute('data-edges')} edges`);
  const fg = await openApp(page, 'org.aift.forge-discovery');
  await page.waitForFunction((s) => Number(document.querySelector(s)?.querySelector('.win-body')?.dataset.packages) > 3, winSel('org.aift.forge-discovery'), { timeout: 20000 });
  check(P, 'Forge discovery lists packages from pinned manifests', true, `${await fg.locator('.win-body').getAttribute('data-packages')} packages`);
  const bs = await openApp(page, 'org.aift.booksmith-reader');
  await bs.locator('.integrity.ok').waitFor({ timeout: 20000 });
  check(P, 'BookSmith reader shows SHA-256-verified pinned documentation', true);

  // Workspaces, tiling, snapping
  const before = await page.evaluate(() => window.__aiftOS.wm.visible().length);
  await page.keyboard.press('Alt+Shift+Digit2');
  const ws2 = await page.evaluate(() => ({ ws: window.__aiftOS.wm.workspace(), vis: [...document.querySelectorAll('.win')].filter((w) => !w.hidden).length }));
  check(P, 'Alt+Shift+2 switches to an empty workspace 2', ws2.ws === 2 && ws2.vis === 0, JSON.stringify(ws2));
  const mon = await openApp(page, 'org.aift.system.monitor');
  check(P, 'apps open on the current workspace', await page.evaluate(() => window.__aiftOS.wm.list().find((w) => w.appId === 'org.aift.system.monitor').ws) === 2);
  await page.keyboard.press('Alt+Shift+Digit1');
  check(P, 'workspace 1 keeps its windows', await page.evaluate(() => window.__aiftOS.wm.visible().length) === before && !(await mon.isVisible()));
  await page.keyboard.press('Alt+Shift+KeyT');
  const tiled = await page.evaluate(() => window.__aiftOS.wm.visible().every((w) => w.tile === 'grid'));
  check(P, 'Alt+Shift+T tiles all windows on the workspace', tiled);
  await page.evaluate(() => window.__aiftOS.wm.focus(window.__aiftOS.wm.findByApp('org.aift.genesis-explorer')[0].id));
  await page.keyboard.press('Alt+Shift+ArrowLeft');
  const snapped = await page.evaluate(() => { const w = window.__aiftOS.wm.findByApp('org.aift.genesis-explorer')[0]; return w.tile === 'left' && w.x === 0; });
  check(P, 'Alt+Shift+← snaps the focused window to the left half', snapped);
  // Drag a desktop icon onto workspace 3
  await page.evaluate(() => window.__aiftOS.wm.list().forEach((w) => window.__aiftOS.wm.minimize(w.id)));
  const dt = await page.evaluateHandle(() => new DataTransfer());
  await page.dispatchEvent('#desktop-icons .desk-icon[data-app="org.aift.system.status"]', 'dragstart', { dataTransfer: dt });
  await page.dispatchEvent('.ws-btn[data-ws="3"]', 'dragover', { dataTransfer: dt });
  await page.dispatchEvent('.ws-btn[data-ws="3"]', 'drop', { dataTransfer: dt });
  await page.waitForSelector(winSel('org.aift.system.status'));
  check(P, 'drag-and-drop: app icon dropped on workspace 3 opens there', await page.evaluate(() => window.__aiftOS.wm.workspace() === 3 && window.__aiftOS.wm.findByApp('org.aift.system.status')[0].ws === 3));

  // Files + drag a file to Aetherion (inter-app messaging through the broker)
  await page.keyboard.press('Alt+Shift+Digit4');
  const files = await openApp(page, 'org.aift.files');
  await files.locator('.fs-list li[data-path="/Documents/welcome.md"]').waitFor();
  check(P, 'Files shows the device-local virtual folder', true);
  page.once('dialog', (d) => d.accept('plan.md'));
  await files.locator('[data-a="newfile"]').click();
  await files.locator('.fs-edit textarea').fill('# Plan\nline two\nline three');
  await files.locator('[data-a="save"]').click();
  check(P, 'Files saves a new file to the virtual folder', await page.evaluate(() => JSON.parse(localStorage.getItem('aift-os.vfs.v1'))['/Documents/plan.md']?.text.startsWith('# Plan')));
  await page.evaluate(() => window.__aiftOS.wm.snap(window.__aiftOS.wm.findByApp('org.aift.files')[0].id, 'left'));
  const ae = await openApp(page, 'org.aift.aetherion');
  await page.evaluate(() => window.__aiftOS.wm.snap(window.__aiftOS.wm.findByApp('org.aift.aetherion')[0].id, 'right'));
  check(P, 'Aetherion opens in deterministic mode, not connected, without contacting loopback', (await ae.locator('.ae-chip').getAttribute('data-state')) === 'not-connected' && sink.loopback.length === 0);
  await ae.locator('.ae-os-status summary').click();
  await ae.locator('.ae-os-check').click();
  check(P, 'Automation check before permission sends no request', sink.loopback.length === 0 && /No request sent/.test(await ae.locator('.ae-os-result').textContent()));
  const dt2 = await page.evaluateHandle(() => new DataTransfer());
  await page.dispatchEvent(`${winSel('org.aift.files')} li[data-path="/Documents/plan.md"]`, 'dragstart', { dataTransfer: dt2 });
  await page.dispatchEvent(winSel('org.aift.aetherion'), 'dragover', { dataTransfer: dt2 });
  await page.dispatchEvent(winSel('org.aift.aetherion'), 'drop', { dataTransfer: dt2 });
  await ae.locator('.ae-attach', { hasText: 'plan.md' }).waitFor({ timeout: 5000 });
  await ae.locator('.ae-in').fill('stats');
  await ae.locator('.ae-in').press('Enter');
  const stats = await ae.locator('.ae-ai').last().textContent();
  check(P, 'drag-and-drop: file sent to Aetherion via the broker; deterministic stats are measured, not invented', /3 lines/.test(stats), stats.slice(0, 90));
  const msgLog = await page.evaluate(() => window.__aiftOS.broker.log.filter((e) => e.kind === 'message' && e.topic === 'file.drop').length);
  check(P, 'inter-app message recorded in the security log', msgLog >= 1);

  // Negative: a page script cannot use the broker to escalate privileges
  const esc = await page.evaluate(async () => {
    const b = window.__aiftOS.broker; const r = [];
    for (const [app, p] of [['org.aift.aethercoin-research', 'financial'], ['org.aift.control-plane', 'admin'], ['org.aift.files', 'network.external']]) r.push(b.can(app, p).ok);
    try { b.grant('org.aift.files', 'network.loopback-ai'); r.push(true); } catch { r.push(false); }
    try { await b.fetch('org.aift.files', 'https://example.org/'); r.push(true); } catch { r.push(false); }
    return r;
  });
  check(P, 'negative: privilege escalation, undeclared grants and unlisted origins are refused', esc.every((x) => x === false), JSON.stringify(esc));
  const n0 = await page.evaluate(() => {
    window.postMessage({ aift: 1, type: 'publish', topic: 'doc.open', data: {} }, '*'); // from self: ignored
    const f = document.createElement('iframe'); f.name = 'rogue'; f.src = 'about:blank'; document.body.append(f);
    return window.__aiftOS.broker.log.length;
  });
  await page.waitForTimeout(200);
  const rogue = page.frame({ name: 'rogue' });
  await rogue.evaluate(() => parent.postMessage({ aift: 1, type: 'publish', topic: 'doc.open', data: {} }, '*'));
  await page.waitForTimeout(300);
  const pm = await page.evaluate((n) => { document.querySelector('iframe[name="rogue"]').remove(); const L = window.__aiftOS.broker.log; return L.slice(0, Math.max(0, L.length - n)).map((e) => e.reason || ''); }, n0);
  check(P, 'negative: postMessage from an unregistered frame is rejected and logged', pm.some((r) => /unknown window/.test(r)), pm.join(' | '));
  const cspBlocked = await page.evaluate(async () => {
    const n0 = window.__aiftOS.state.cspViolations;
    const s = document.createElement('script'); s.textContent = 'window.__inlineRan = true'; document.body.append(s);
    await new Promise((r) => setTimeout(r, 300));
    return { ran: Boolean(window.__inlineRan), violations: window.__aiftOS.state.cspViolations - n0 };
  });
  check(P, 'negative: injected inline script is blocked by CSP and counted', !cspBlocked.ran && cspBlocked.violations >= 1, JSON.stringify(cspBlocked));

  // Aetherion consent flow (no gateway expected unless the e2e block runs)
  await ae.locator('.ae-connect').click();
  check(P, 'Aetherion shows an explicit consent dialog before any loopback request', await ae.locator('.ae-consent').isVisible() && sink.loopback.length === 0);
  if (codeFile) {
    const G = realGateway ? 'gateway (real)' : 'gateway (emulator)';
    await ae.locator('.ae-allow').click();
    await ae.locator('.ae-chip[data-state="not-paired"]').waitFor({ timeout: 15000 });
    check(P, `${G}: found on 127.0.0.1:8796 → “Not paired” shown truthfully`, true, await ae.locator('.ae-rt-detail').textContent());
    check(P, `${G}: edition badge shown from the gateway`, /Community edition/.test(await ae.locator('.ae-edition').textContent()), await ae.locator('.ae-edition').textContent());
    await ae.locator('.ae-pair-start').click();
    let code = '';
    for (let i = 0; i < 40 && !/^\d{6}$/.test(code); i++) { await page.waitForTimeout(250); code = (await readFile(codeFile, 'utf8').catch(() => '')).trim(); }
    await ae.locator('.ae-pair input[name="code"]').fill(code === '000000' ? '111111' : '000000');
    await ae.locator('.ae-pair button[type="submit"]').click();
    await ae.locator('.ae-sys', { hasText: 'Pairing failed' }).last().waitFor({ timeout: 5000 });
    check(P, `${G}: a wrong pairing code is refused (403) and nothing is shown as paired`, (await ae.locator('.ae-chip').getAttribute('data-state')) === 'not-paired');
    await ae.locator('.ae-pair input[name="code"]').fill(code);
    await ae.locator('.ae-pair button[type="submit"]').click();
    if (!realGateway) {
      await ae.locator('.ae-chip[data-state="offline"]').waitFor({ timeout: 10000 });
      check(P, `${G}: paired; runtime “Offline” shown as reported (no inference claimed)`, /Offline/.test(await ae.locator('.ae-chip').textContent()) && (await ae.locator('.ae').getAttribute('data-mode')) === 'deterministic', await ae.locator('.ae-chip').textContent());
      await ae.locator('.ae-chip[data-state="live"]').waitFor({ timeout: 10000 });
      check(P, `${G}: “Live · not accepted” shown, chat stays deterministic`, (await ae.locator('.ae').getAttribute('data-mode')) === 'deterministic');
    }
    await ae.locator('.ae-chip[data-state="ready"]').waitFor({ timeout: 20000 });
    check(P, `${G}: Ready only when the gateway reports health + acceptance`, true, await ae.locator('.ae-rt-detail').textContent());
    if (!realGateway) {
      check(P, 'No automation request before explicit check', !sink.loopback.some(u => u.endsWith('/aetherion/v1/os/automation')));
      await ae.locator('.ae-os-check').click();
      await page.waitForFunction(() => window.__aiftOS.state.automationObservation?.snapshot?.state === 'observed');
      check(P, 'Explicit automation check shows aggregate fixture and no identity credit', /3 queued.*identity not verified/.test(await ae.locator('.ae-os-result').textContent()));
    }
    // Streaming + Stop
    await ae.locator('.ae-in').fill('Write a long numbered list counting from 1 to 200, one number per line.');
    await ae.locator('.ae-in').press('Enter');
    await ae.locator('.ae-stop').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForFunction(() => { const m = document.querySelector('.win[data-app="org.aift.aetherion"] .ae-streaming .ae-msg'); return m && m.textContent !== 'Thinking locally…' && m.textContent.length > 3; }, null, { timeout: 120000 });
    const partial = await ae.locator('.ae-streaming .ae-msg').textContent();
    await ae.locator('.ae-stop').click();
    await ae.locator('.ae-ai small', { hasText: 'Stopped' }).last().waitFor({ timeout: 10000 });
    check(P, `${G}: reply streams token by token and Stop ends it`, (await ae.locator('.ae-send').isVisible()) && partial.length > 0, partial.slice(0, 60).replace(/\n/g, ' '));
    await ae.locator('.ae-in').fill('Reply with one short friendly sentence.');
    await ae.locator('.ae-in').press('Enter');
    await ae.locator('.ae-ai small', { hasText: /^Generated locally/ }).last().waitFor({ timeout: 180000 });
    const reply = await ae.locator('.ae-ai').last().locator('.ae-msg').textContent();
    check(P, `${G}: full streamed reply through the gateway with the bearer token`, reply.trim().length > 0 && (realGateway || /Mock gateway reply/.test(reply)), reply.slice(0, 80));
    check(P, `${G}: with the gateway answering, only 127.0.0.1:8796 is contacted (legacy 8794/8080 not tried; 18080 never)`, sink.loopback.length > 0 && sink.loopback.every((u) => u.startsWith('http://127.0.0.1:8796/')), [...new Set(sink.loopback.map((u) => new URL(u).port))].join(','));
    if (idleMs > 0) {
      // Idle lifecycle: the gateway unloads the model after inactivity; the desktop
      // must show that truthfully (not Error/Offline), stay usable, and the next
      // message must reload the model and answer, keeping the conversation.
      const before = await ae.locator('.ae-log li').count();
      await page.waitForTimeout(idleMs + 1000);
      await ae.locator('.ae-probe').click();
      await ae.locator('.ae-chip[data-state="idle"]').waitFor({ timeout: 10000 });
      check(P, `${G}: idle (model unloaded) is shown as Idle, not Error or Offline, and stays usable`, /Idle/.test(await ae.locator('.ae-chip').textContent()) && (await ae.locator('.ae').getAttribute('data-mode')) === 'local-inference', await ae.locator('.ae-rt-detail').textContent());
      await ae.locator('.ae-in').fill('Reply with one short friendly sentence.');
      await ae.locator('.ae-in').press('Enter');
      await ae.locator('.ae-ai small', { hasText: /^Generated locally/ }).nth(1).waitFor({ timeout: 180000 });
      const woke = await ae.locator('.ae-ai').last().locator('.ae-msg').textContent();
      check(P, `${G}: the next message reloads the idle model and replies locally`, woke.trim().length > 0 && (realGateway || /Mock gateway reply/.test(woke)), woke.slice(0, 80));
      await ae.locator('.ae-chip[data-state="ready"]').waitFor({ timeout: 10000 });
      check(P, `${G}: after the reload the runtime is Ready again and earlier messages are kept`, (await ae.locator('.ae-log li').count()) >= before + 2, `${before} → ${await ae.locator('.ae-log li').count()} messages`);
      check(P, `${G}: idle and reload used only 127.0.0.1:8796`, sink.loopback.every((u) => u.startsWith('http://127.0.0.1:8796/')));
    }
    await ae.locator('.ae-revoke').click();
    await ae.locator('.ae-chip[data-state="not-connected"]').waitFor({ timeout: 5000 });
    check(P, `${G}: Disconnect & revoke unpairs and forgets the token and the grant`, await page.evaluate(() => !window.__aiftOS.broker.hasGrant('org.aift.aetherion', 'network.loopback-ai') && !localStorage.getItem('aift-os.app.org.aift.aetherion.gatewayToken')));
    check(P, 'Revocation clears the in-memory automation observation', await page.evaluate(() => !window.__aiftOS.state.automationObservation));

  } else if (legacyHitsFile) {
    const G = 'gateway-only (no 8796 gateway; decoys on 8794/8080)';
    await ae.locator('.ae-allow').click();
    await page.waitForFunction((sel) => !['not-connected', ''].includes(document.querySelector(sel)?.dataset.state || ''), `${winSel('org.aift.aetherion')} .ae-chip`, { timeout: 15000 });
    await page.waitForTimeout(3000); // give any (removed) fallback time to fire
    check(P, `${G}: runtime shown as unreachable (nothing answered on 8796)`, ['unreachable', 'blocked'].includes(await ae.locator('.ae-chip').getAttribute('data-state')), await ae.locator('.ae-chip').getAttribute('data-state'));
    check(P, `${G}: with no gateway the desktop stays in deterministic mode and reports it truthfully`, (await ae.locator('.ae').getAttribute('data-mode')) === 'deterministic' && /^Deterministic mode/.test(await ae.locator('.ae-text').textContent()), (await ae.locator('.ae-text').textContent()).slice(0, 120));
    check(P, `${G}: the client contacted only 127.0.0.1:8796 (no legacy 8794/8080 fallback)`, sink.loopback.length > 0 && sink.loopback.every((u) => u.startsWith('http://127.0.0.1:8796/')), [...new Set(sink.loopback.map((u) => new URL(u).port))].join(','));
    const hits = (await readFile(legacyHitsFile, 'utf8').catch(() => 'unreadable')).trim();
    check(P, `${G}: the decoys on 8794 and 8080 received zero requests`, hits === '', hits.slice(0, 200));
    await ae.locator('.ae-revoke').click();
    await ae.locator('.ae-chip[data-state="not-connected"]').waitFor({ timeout: 5000 });
  } else {
    await ae.locator('.ae-cancel').click();
  }
  await page.screenshot({ path: `${out}/desktop-phase2.png` });
  const osErrors = await page.evaluate(() => window.__aiftOS.state.errors);
  check(P, '0 JavaScript errors', sink.errors.length === 0 && osErrors.length === 0, [...sink.errors, ...osErrors].join(' | '));
  check(P, '0 same-origin HTTP errors', sink.http.length === 0, sink.http.join(', '));
  check(P, 'only the deliberately injected inline script violated CSP', (await page.evaluate(() => window.__aiftOS.state.cspViolations)) === cspBlocked.violations, String(await page.evaluate(() => window.__aiftOS.state.cspViolations)));
  // Negative: even a page script that bypasses the broker cannot reach a legacy or internal
  // loopback port: the CSP connect-src allows only the 8796 gateway.
  const cspLoop = await page.evaluate(async () => {
    const blocked = [];
    const onV = (e) => { if (e.violatedDirective.startsWith('connect-src')) blocked.push(e.blockedURI); };
    document.addEventListener('securitypolicyviolation', onV);
    const out = {};
    for (const u of ['http://127.0.0.1:8794/aift/v1/companion', 'http://127.0.0.1:8080/health', 'http://127.0.0.1:8080/v1/chat/completions', 'http://127.0.0.1:18080/v1/models', 'http://localhost:8796/aetherion/v1/status']) {
      try { await fetch(u, { cache: 'no-store' }); out[u] = 'fetched'; } catch (e) { out[u] = e.name; }
    }
    await new Promise((r) => setTimeout(r, 300));
    document.removeEventListener('securitypolicyviolation', onV);
    return { out, blocked };
  });
  const ports = ['8794', '8080', '18080'];
  check(P, 'negative: CSP blocks direct requests to legacy 8794/8080 and internal 18080 (and localhost:8796)', Object.values(cspLoop.out).every((x) => x === 'TypeError') && ports.every((p) => cspLoop.blocked.some((u) => u.includes(`:${p}`))) && cspLoop.blocked.some((u) => u.includes('localhost:8796')), JSON.stringify(cspLoop));
  if (legacyHitsFile) {
    const hits = (await readFile(legacyHitsFile, 'utf8').catch(() => 'unreadable')).trim();
    check(P, 'negative: the CSP-blocked requests never reached the 8794/8080 decoys', hits === '', hits.slice(0, 200));
  }

  // Gateway
  const g = await page.goto(base + 'gateway/', { waitUntil: 'load' });
  check(P, 'gateway: 200, noindex, Launch AIFT-OS link to /os/', g.status() === 200 && (await page.locator('meta[name="robots"]').getAttribute('content')) === 'noindex' && (await page.locator('a.gw-launch').getAttribute('href')) === '../os/');
  const jargon = await page.evaluate(() => /registry|manifest|broker|sandbox|CSP|loopback/i.test(document.body.innerText));
  check(P, 'gateway: plain language (no internal jargon)', !jargon);
  await page.screenshot({ path: `${out}/gateway.png` });
  await ctx.close();
}

{
  const P = 'pixel7';
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  const page = await ctx.newPage();
  const sink = { errors: [], console: [], http: [], loopback: [] };
  watch(page, sink);
  await ready(page);
  check(P, 'workspace switcher hidden in mobile mode', !(await page.locator('#workspaces').isVisible()));
  await page.evaluate(() => window.__aiftOS.openApp('org.aift.aethercoin-simulator'));
  await page.waitForFunction(() => document.querySelector('.win[data-app="org.aift.aethercoin-simulator"] .win-body')?.dataset.genesisBalance);
  const vp = page.viewportSize();
  const box = await page.locator(winSel('org.aift.aethercoin-simulator')).boundingBox();
  check(P, 'new apps open full-screen on mobile', Math.abs(box.width - vp.width) <= 1);
  await page.evaluate(() => window.__aiftOS.openApp('org.aift.files'));
  await page.waitForSelector(`${winSel('org.aift.files')} .fs-list li`);
  check(P, 'Files usable on mobile, no horizontal overflow', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  await page.screenshot({ path: `${out}/pixel7-files.png` });
  const g = await page.goto(base + 'gateway/', { waitUntil: 'load' });
  check(P, 'gateway renders on mobile without overflow', g.status() === 200 && !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  check(P, '0 JavaScript errors', sink.errors.length === 0, sink.errors.join(' | '));
  await ctx.close();
}

{
  const P = 'reduced-motion';
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await ready(page);
  check(P, 'reduced motion honoured', await page.evaluate(() => document.body.classList.contains('reduced-motion')));
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
const report = { base, at: new Date().toISOString(), gatewayE2E: codeFile ? (realGateway ? 'real' : 'emulator') : (legacyHitsFile ? 'gateway-only-negative' : 'none'), total: results.length, passed: results.length - failed.length, failed: failed.length, results };
await writeFile(`${out}/acceptance.json`, JSON.stringify(report, null, 2));
console.log(`\n${report.passed}/${report.total} checks passed against ${base}`);
process.exit(failed.length ? 1 : 0);
