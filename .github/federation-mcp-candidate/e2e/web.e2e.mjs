// Browser end-to-end for the public Booksmith AI web app (Playwright, Chromium).
// Usage (from a directory where `playwright` is installed):
//   node /path/to/web.e2e.mjs <base-url> [artifact-dir]
// Flow: sign up -> create book -> add chapter -> edit + save -> illustrate
// (PNG upload, converted to JPEG in the browser) -> Aetherion conversation ->
// export PDF/DOCX/EPUB/Markdown (real downloads, signature checks) -> sign out
// -> sign in again (persistence) -> second user sees nothing (isolation) ->
// both accounts deleted. Also: Federation Identity layout at six widths in both
// appearances, and the recovery-key journey (enrol -> sign out -> reset -> sign in).
// Recovery keys are held only in memory here and are never printed or captured.
// Exit 0 only if every step passes.
import { createRequire } from 'node:module';
import { deflateSync } from 'node:zlib';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openLocalCapture } from './local-email-capture.mjs';
import { openHttpInbox } from './http-inbox.mjs';
import { CF_EXCEPTION_HOST, cloudflareInjectedHashes, classifyConsoleError } from './csp-exception.mjs';

const require = createRequire(join(process.cwd(), 'noop.js'));
const { chromium } = require('playwright');
const base = (process.argv[2] || '').replace(/\/+$/, '');
const outDir = process.argv[3] || 'web-e2e-artifacts';
if (!/^https?:\/\//.test(base)) { console.error('usage: web.e2e.mjs <base-url> [artifact-dir]'); process.exit(2); }
mkdirSync(outDir, { recursive: true });

function png(w, h) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = (x * 255 / w) | 0; raw[o + 1] = 120; raw[o + 2] = (y * 255 / h) | 0; }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function enterStudio(p) {
  await p.waitForSelector('#studio:not([hidden])', { timeout: 20000 }).catch(async (e) => {
    throw new Error(`studio did not open; auth message: ${await p.textContent('#auth-msg').catch(() => '?')} (${e.message.split('\n')[0]})`);
  });
}

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: String(detail).slice(0, 300) }); console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${ok ? '' : ` — ${detail}`}`); };
const tag = `web-${Date.now().toString(36)}`;
const users = [
  { u: `${tag}-a`, p: `pw-${crypto.randomUUID()}`, email: process.env.FIAM_INBOX_EMAIL_A || `${tag}-a@example.test` },
  { u: `${tag}-b`, p: `pw-${crypto.randomUUID()}`, email: process.env.FIAM_INBOX_EMAIL_B || `${tag}-b@example.test` },
];

// Local fixture mode is explicit and impossible against a public gateway.
// Production needs a separately authorized real-inbox acceptance path.
const baseUrl = new URL(base);
const loopback = ['127.0.0.1', 'localhost'].includes(baseUrl.hostname);
const realInbox = process.env.FIAM_REAL_INBOX === '1';
let capture;
let inboxMode = '';
if (realInbox) {
  const inboxUrl = process.env.FIAM_INBOX_URL;
  const inboxToken = process.env.FIAM_INBOX_TOKEN;
  if (!inboxUrl || !inboxToken) {
    console.error('FIAM_REAL_INBOX=1 requires FIAM_INBOX_URL and FIAM_INBOX_TOKEN.');
    process.exit(2);
  }
  try {
    capture = await openHttpInbox({ url: inboxUrl, token: inboxToken, allowLocal: process.env.FIAM_ALLOW_LOCAL === '1' });
    inboxMode = capture.mode;
  } catch (error) {
    console.error(`real inbox adapter unavailable: ${error.message}`);
    process.exit(2);
  }
  if (!loopback && inboxMode !== 'imap') {
    console.error(`production browser acceptance requires an imap inbox adapter, got ${inboxMode}.`);
    process.exit(2);
  }
  if (loopback && inboxMode === 'ingest' && process.env.FIAM_ALLOW_LOCAL !== '1') {
    console.error('ingest inbox is a local test seam; set FIAM_ALLOW_LOCAL=1 for plumbing tests only.');
    process.exit(2);
  }
  if (inboxMode === 'imap' && process.env.FIAM_ALLOW_LOCAL !== '1') {
    const emailA = process.env.FIAM_INBOX_EMAIL_A || '';
    const emailB = process.env.FIAM_INBOX_EMAIL_B || '';
    if (!emailA || !emailB || emailA.endsWith('@example.test') || emailB.endsWith('@example.test')) {
      console.error('production browser acceptance requires dedicated verified addresses via FIAM_INBOX_EMAIL_A/B.');
      process.exit(2);
    }
  }
} else if (loopback && process.env.FIAM_LOCAL_CAPTURE_TOKEN) {
  capture = await openLocalCapture({ token: process.env.FIAM_LOCAL_CAPTURE_TOKEN, port: Number(process.env.FIAM_LOCAL_CAPTURE_PORT || 8788) });
  inboxMode = 'local';
} else {
  console.error('Email-enabled browser acceptance requires FIAM_REAL_INBOX=1 with a real IMAP adapter, or an isolated local capture on loopback.');
  process.exit(2);
}
const browser = await chromium.launch().catch(async () => { await capture.close(); throw new Error('browser launch failed'); });
async function signupAndVerify(page, user) {
  const email = user.email;
  await page.click('#tab-signup');
  await page.fill('#username', user.u);
  await page.fill('#email', email);
  await page.fill('#password', user.p);
  await page.click('#auth-submit');
  await page.waitForSelector('#verify-pending:not([hidden])');
  check('registration requires email verification before studio access', await page.locator('#studio').isHidden());
  const link = await capture.takeLink(email, 'verify-email', base);
  if (user === users[0]) {
    // The sign-up "Resend verification email" button must call the resend API for
    // the pending address and show the generic answer. Within the server's minimum
    // resend interval no new link is issued, so the first link stays valid.
    const resent = page.waitForResponse((r) => r.url().endsWith('/accounts/v1/resend-verification') && r.request().method() === 'POST');
    await page.click('#verify-resend');
    const response = await resent;
    const sentBody = JSON.parse(response.request().postData() || '{}');
    await page.waitForFunction(() => /new link has been sent/.test(document.querySelector('#auth-msg')?.textContent || ''));
    check('sign-up resend button requests a new link for the pending address', response.status() === 202 && sentBody.email === email, response.status());
  }
  user.lastVerificationAt = Date.now();
  // The token must never appear in CI error logs, screenshots or artifacts.
  try {
    await page.goto(link, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelector('#auth-msg')?.textContent.includes('Your email is verified') && !location.hash);
  } catch { throw new Error('email verification link did not complete'); }
  await page.click('#tab-signin');
  await page.fill('#username', user.u);
  await page.fill('#password', user.p);
  await page.click('#auth-submit');
  await enterStudio(page);
}
const errors = [];
let tokenA = null;
let tokenB = null;
async function deleteTestAccount(user, token) {
  const headers = { 'content-type': 'application/json' };
  const attempt = async (auth) => {
    if (auth) headers.authorization = auth;
    else delete headers.authorization;
    const response = await fetch(`${base}/accounts/v1/delete`, { method: 'POST', headers, body: JSON.stringify({ password: user.p }) });
    const body = await response.json().catch(() => ({}));
    return { ok: response.status === 200 && body.deleted === true, status: response.status, workspacePurge: body.workspacePurge };
  };
  let result = await attempt(token ? `Bearer ${token}` : null);
  if (!result.ok) {
    const login = await fetch(`${base}/accounts/v1/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: user.u, password: user.p }) });
    if (login.ok) {
      const session = await login.json();
      result = await attempt(`Bearer ${session.token}`);
    }
  }
  return result;
}
async function cleanupAccounts() {
  for (const [user, token] of [[users[0], tokenA], [users[1], tokenB]]) {
    const result = await deleteTestAccount(user, token);
    check(`cleanup: ${user.u} deleted`, result.ok, result.status);
    // The local Worker is a disposable, isolated fixture. Do not impose the
    // candidate-only erasure receipt contract on existing production releases.
    if (loopback && inboxMode === 'local' && result.ok && token) {
      check('local Worker confirms logical workspace purge', result.workspacePurge === 'purged');
      const stale = await fetch(`${base}/accounts/v1/me`, { headers: { authorization: `Bearer ${token}` } });
      check('deleted account bearer is revoked', stale.status === 401, stale.status);
      const repeated = await fetch(`${base}/accounts/v1/delete`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ password: user.p }),
      });
      check('deleted account cannot repeat deletion with stale bearer', repeated.status === 401, repeated.status);
      if (user === users[0] && tokenB) {
        const neighbour = await fetch(`${base}/accounts/v1/me`, { headers: { authorization: `Bearer ${tokenB}` } });
        check('deleting one account preserves the other account session', neighbour.status === 200, neighbour.status);
      }
    }
  }
}
// Console errors are classified at the end, after every document response
// has been hashed (see csp-exception.mjs for the single authorized exception).
const consoleErrors = [];
const cfHashes = new Set();
const pendingDocs = [];
const expectedWarnings = [];
try {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push({ text: m.text(), url: m.location()?.url || page.url() }); });
  page.on('response', (r) => {
    if (r.request().resourceType() !== 'document') return;
    let host = '';
    try { host = new URL(r.url()).host; } catch { return; }
    if (host !== CF_EXCEPTION_HOST) return;
    pendingDocs.push(r.text().then((html) => { for (const h of cloudflareInjectedHashes(html)) cfHashes.add(h); }).catch(() => {}));
  });
  const resp = await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  const csp = resp.headers()['content-security-policy'] || '';
  check('app loads with strict CSP', resp.status() === 200 && csp.includes("script-src 'self'"), `status=${resp.status()} csp=${csp}`);
  check('build stamp shows the served commit', /Build [0-9a-f]{12}|Build UNSET/.test(await page.locator('#build').textContent({ timeout: 10000 }).catch(() => '')), await page.locator('#build').textContent().catch(() => ''));

  const login = await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  check('canonical login path opens sign-in mode without caching', login.status() === 200 &&
    login.headers()['cache-control'] === 'no-store' &&
    await page.getAttribute('#tab-signin', 'aria-selected') === 'true');
  if (base.startsWith('https:')) check('HTTPS login declares HSTS', /max-age=31536000/.test(login.headers()['strict-transport-security'] || ''));
  check('password autofill uses current-password on sign-in', await page.getAttribute('#password', 'autocomplete') === 'current-password');
  await page.focus('#tab-signin'); await page.keyboard.press('ArrowRight');
  check('account tabs follow arrow keys with roving focus', await page.getAttribute('#tab-signup', 'aria-selected') === 'true' &&
    await page.evaluate(() => document.activeElement?.id) === 'tab-signup' && await page.getAttribute('#tab-signin', 'tabindex') === '-1');
  await page.click('#tab-signup');
  check('registration supports password manager generation', await page.getAttribute('#password', 'autocomplete') === 'new-password');
  await page.click('#password-generate');
  const generated = await page.inputValue('#password');
  await page.click('#password-generate');
  const another = await page.inputValue('#password');
  check('cryptographic password generation produces distinct 32-character values', /^[A-Za-z0-9_-]{32}$/.test(generated) && /^[A-Za-z0-9_-]{32}$/.test(another) && generated !== another);
  await page.click('#password-visibility');
  check('password visibility accessible toggle', await page.getAttribute('#password', 'type') === 'text' && await page.getAttribute('#password-visibility', 'aria-pressed') === 'true');
  await page.click('#password-visibility');
  check('password is masked again', await page.getAttribute('#password', 'type') === 'password');

  // sign up
  await signupAndVerify(page, users[0]);
  check('verified sign-up creates an account and opens the studio', (await page.textContent('#who-name')).includes(users[0].u));

  // Account-wide session management (the same account, a second bearer).
  const otherSession = await page.evaluate(async u => {
    const res = await fetch('/accounts/v1/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u.u, password: u.p }) });
    if (!res.ok) throw new Error('second session failed');
    return (await res.json()).token;
  }, users[0]);
  await page.click('#security-open');
  await page.waitForFunction(() => document.querySelectorAll('#security-sessions li').length === 2);
  check('security dashboard shows both active sessions', await page.locator('#security-sessions li').count() === 2);
  await page.fill('#security-revoke input[name=password]', users[0].p);
  await page.click('#security-revoke button:not([name])');
  await page.waitForFunction(() => document.querySelectorAll('#security-sessions li').length === 1);
  const revoked = (await ctx.request.get(`${base}/accounts/v1/me`, { headers: { authorization: 'Bearer ' + otherSession } })).status();
  check('other session revoked server-side', revoked === 401);
  await page.click('#security-close');

  // create book + chapter
  await page.fill('#new-book-title', 'My Valley Story'); await page.click('#new-book button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#book-title')?.textContent === 'My Valley Story', null, { timeout: 15000 });
  check('book created', true);
  await page.fill('#new-chapter-title', 'Morning'); await page.click('#new-chapter button[type=submit]');
  await page.waitForSelector('#editor:not([hidden])', { timeout: 15000 });
  check('chapter created and opened in the editor', (await page.inputValue('#chapter-title')) === 'Morning');

  // edit + save
  await page.fill('#chapter-text', 'The fog lifted over the river.\n\nA heron waited in the reeds.');
  await page.click('#save');
  await page.waitForFunction(() => /Saved · 12 words ·/.test(document.querySelector('#save-state')?.textContent || ''), null, { timeout: 15000 });
  check('edit saved (12 words)', true);

  // illustrate (PNG -> JPEG in browser)
  await page.fill('#figure-caption', 'Heron at dawn');
  await page.setInputFiles('#figure-file', { name: 'heron.png', mimeType: 'image/png', buffer: png(320, 200) });
  await page.click('#figure-form button[type=submit]');
  await page.waitForSelector('#figures img', { timeout: 20000 });
  check('illustration uploaded and shown', (await page.locator('#figures img').count()) === 1, await page.textContent('#figure-msg'));

  // Aetherion
  await page.fill('#chat-input', 'write in morning: The sun rose at last.'); await page.click('#chat-form button');
  await page.waitForFunction(() => [...document.querySelectorAll('#chat-log li.ai')].some((li) => /now has 17 words/.test(li.textContent)), null, { timeout: 15000 });
  check('Aetherion edits the chapter through MCP tools', true);
  await page.waitForFunction(() => /The sun rose at last\./.test(document.querySelector('#chapter-text').value), null, { timeout: 10000 });
  check('editor refreshes with Aetherion’s saved text', true);
  await page.fill('#chat-input', 'how many words'); await page.click('#chat-form button');
  await page.waitForFunction(() => [...document.querySelectorAll('#chat-log li.ai')].some((li) => /1 chapter, 17 words, 1 figure/.test(li.textContent)), null, { timeout: 15000 });
  check('Aetherion reports the book status', true);

  // exports
  const sig = { pdf: '%PDF-1.4', docx: 'PK', epub: 'PK', markdown: '# My Valley Story' };
  for (const fmt of ['pdf', 'docx', 'epub', 'markdown']) {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click(`[data-export=${fmt}]`)]);
    const file = join(outDir, dl.suggestedFilename());
    await dl.saveAs(file);
    const head = readFileSync(file).subarray(0, sig[fmt].length).toString('latin1');
    check(`export ${fmt} downloads a real file (${dl.suggestedFilename()})`, head === sig[fmt], `head=${JSON.stringify(head)}`);
  }

  // Change password from the account security center; preserve the workspace.
  const previousToken = await page.evaluate(() => sessionStorage.getItem('bs.token'));
  const replacement = 'pw-' + crypto.randomUUID();
  await page.click('#security-open');
  await page.fill('#security-password input[name=currentPassword]', users[0].p);
  await page.fill('#security-password input[name=newPassword]', replacement);
  await page.fill('#security-password input[name=confirmation]', replacement);
  await page.click('#security-password button[type=submit]');
  await page.waitForSelector('#auth:not([hidden])');
  const previousStatus = (await ctx.request.get(`${base}/accounts/v1/me`, { headers: { authorization: 'Bearer ' + previousToken } })).status();
  check('password change revokes previous bearer', previousStatus === 401);
  check('password change notice survives sign-out navigation', (await page.textContent('#auth-msg')).includes('Password changed'));
  users[0].p = replacement;
  check('signed-out document contains no manuscript text', (await page.inputValue('#chapter-text')) === '');

  // sign in again: persistence
  await page.waitForSelector('#auth:not([hidden])');
  await page.click('#tab-signin');
  await page.fill('#username', users[0].u); await page.fill('#password', users[0].p);
  await page.click('#auth-submit');
  await enterStudio(page);
  await page.click('#books button');
  await page.waitForFunction(() => /The sun rose at last\./.test(document.querySelector('#chapter-text')?.value || ''), null, { timeout: 15000 });
  check('manuscript persists across sign-out / sign-in', true);

  // Recovery key: enrol in the security center, shown once, never persisted.
  await page.click('#security-open');
  await page.waitForFunction(() => /Not set up/.test(document.querySelector('#recovery-state')?.textContent || ''), null, { timeout: 15000 });
  check('security center reports no recovery key yet', true);
  await page.fill('#recovery-form input[name=password]', users[0].p);
  await page.click('#recovery-enroll');
  await page.waitForSelector('#recovery-reveal:not([hidden])');
  const recoveryKey = (await page.textContent('#recovery-key')).trim();
  check('recovery key is displayed once in the expected format', /^[A-Za-z0-9_-]{43}$/.test(recoveryKey));
  const leaked = await page.evaluate((k) => [location.href, JSON.stringify(sessionStorage), JSON.stringify(localStorage)].some((v) => v.includes(k)), recoveryKey);
  check('recovery key is not in the URL or browser storage', !leaked);
  await page.click('#recovery-done');
  check('recovery key is removed from the page after confirmation', (await page.textContent('#recovery-key')) === '' && await page.locator('#recovery-reveal').isHidden());
  await page.waitForFunction(() => /^Set up/.test(document.querySelector('#recovery-state')?.textContent || ''), null, { timeout: 15000 });
  check('security center reports the recovery key as set up', true);
  await page.click('#security-close');

  // Forgot password: reset with the key from the signed-out Federation Identity screen.
  await page.click('#signout');
  await page.waitForSelector('#auth:not([hidden])');
  await page.goto(`${base}/login#recover`, { waitUntil: 'networkidle' });
  check('recovery panel opens from /login#recover', await page.locator('#recover-form').isVisible() && await page.locator('#auth-form').isHidden());
  const recovered = 'pw-' + crypto.randomUUID();
  await page.fill('#recover-key', recoveryKey);
  await page.fill('#recover-password', recovered); await page.fill('#recover-confirm', recovered);
  await page.locator('#recover-confirm').press('Enter');
  await page.waitForFunction(() => /password has been reset/.test(document.querySelector('#auth-msg')?.textContent || ''), null, { timeout: 15000 });
  check('password reset with the recovery key returns to sign-in', await page.locator('#auth-form').isVisible() && (await page.inputValue('#recover-key')) === '');
  const reused = await fetch(`${base}/accounts/v1/recover-password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recoveryKey, newPassword: 'pw-' + crypto.randomUUID() }) });
  check('a used recovery key cannot be used again', reused.status === 401, reused.status);
  users[0].p = recovered;
  await page.fill('#username', users[0].u); await page.fill('#password', users[0].p);
  await page.click('#auth-submit');
  await enterStudio(page);
  await page.click('#books button');
  await page.waitForFunction(() => /The sun rose at last\./.test(document.querySelector('#chapter-text')?.value || ''), null, { timeout: 15000 });
  check('manuscript and account survive a recovery-key reset', true);
  // Real UI path using the isolated transport: email reset is independent of the recovery key.
  await page.click('#signout');
  await page.waitForSelector('#auth:not([hidden])');
  await page.click('#recover-open');
  await page.locator('#recover-key-tab').focus();
  await page.keyboard.press('ArrowRight');
  check('recovery tabs support arrow navigation and roving focus', await page.locator('#recover-email-tab').getAttribute('aria-selected') === 'true' && await page.locator('#recover-key-tab').getAttribute('tabindex') === '-1' && await page.locator('#recover-email-tab').evaluate(el => el === document.activeElement));
  await page.keyboard.press('Home');
  check('recovery Home selects the key tab', await page.locator('#recover-key-tab').getAttribute('aria-selected') === 'true');
  await page.keyboard.press('End');
  check('recovery End selects email tab and shows its labelled panel', await page.locator('#recover-email-panel').isVisible() && await page.locator('#recover-email-panel').getAttribute('aria-labelledby') === 'recover-email-tab');
  check('recovery tabs expose aria-controls and tabpanel roles',
    await page.getAttribute('#recover-key-tab', 'aria-controls') === 'recover-key-panel' &&
    await page.getAttribute('#recover-email-tab', 'aria-controls') === 'recover-email-panel' &&
    await page.getAttribute('#recover-key-panel', 'role') === 'tabpanel' &&
    await page.getAttribute('#recover-email-panel', 'role') === 'tabpanel');
  const email = users[0].email;
  await page.fill('#recover-email', email);
  // Keep the production resend/rate-limit policy intact.
  await new Promise(resolve => setTimeout(resolve, Math.max(0, 61000 - (Date.now() - users[0].lastVerificationAt))));
  const resetRequest = page.waitForResponse(r => r.url().endsWith('/accounts/v1/forgot-password') && r.request().method() === 'POST');
  await page.locator('#recover-email').press('Enter');
  check('Enter submits the email reset form', (await resetRequest).status() === 202);
  const resetLink = await capture.takeLink(email, 'reset-password', base);
  const emailResetPassword = 'pw-' + crypto.randomUUID();
  try {
    await page.goto(resetLink, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => !location.hash && !document.querySelector('#recover-password-panel').hidden);
    await page.fill('#recover-password', emailResetPassword);
    await page.fill('#recover-confirm', emailResetPassword);
    await page.click('#recover-submit');
    await page.waitForFunction(() => /password has been reset/.test(document.querySelector('#auth-msg')?.textContent || ''));
  } catch { throw new Error('emailed password reset did not complete'); }
  const resetToken = new URL(resetLink).hash.slice('#reset-password='.length);
  const resetReplay = await fetch(`${base}/accounts/v1/reset-password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: resetToken, newPassword: 'pw-' + crypto.randomUUID() }) });
  check('emailed password reset link is single-use', resetReplay.status === 410, resetReplay.status);
  const oldLogin = await fetch(`${base}/accounts/v1/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: users[0].u, password: users[0].p }) });
  check('previous password rejected after email reset', oldLogin.status === 401, oldLogin.status);
  users[0].p = emailResetPassword;
  await page.fill('#username', users[0].u);
  await page.fill('#password', users[0].p);
  await page.click('#auth-submit');
  await enterStudio(page);
  check('email password reset permits sign-in with new password', true);
  tokenA = await page.evaluate(() => sessionStorage.getItem('bs.token'));

  // second user: isolation
  const ctxB = await browser.newContext();
  const pb = await ctxB.newPage();
  await pb.goto(`${base}/`);
  await signupAndVerify(pb, users[1]);
  await pb.waitForSelector('#books li');
  check('a second author sees an empty, private library', (await pb.textContent('#books')).includes('No books yet'), await pb.textContent('#books'));
  tokenB = await pb.evaluate(() => sessionStorage.getItem('bs.token'));

  // Federation Identity layout: six widths x paper/night. No horizontal overflow,
  // WCAG 2.2 target size (>= 24px) on the controls, a restrained heading, and the
  // Federation (not the application) brand while signed out. Screenshots kept.
  for (const width of [360, 375, 430, 768, 1024, 1440]) {
    for (const scheme of ['dark', 'light']) {
      const lc = await browser.newContext({ viewport: { width, height: width < 768 ? 800 : 900 }, colorScheme: scheme });
      const lp = await lc.newPage();
      lp.on('pageerror', (e) => errors.push(`pageerror (${width} ${scheme}): ${e.message}`));
      await lp.goto(`${base}/login`, { waitUntil: 'networkidle' });
      const m = await lp.evaluate(() => {
        const size = (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r ? Math.min(r.width, r.height) : 0; };
        return { overflow: document.documentElement.scrollWidth - innerWidth,
          targets: Math.min(...['#tab-signin', '#tab-signup', '#auth-submit', '#password-visibility', '#recover-open', 'a.guest'].map(size)),
          h1: parseFloat(getComputedStyle(document.querySelector('#auth-title')).fontSize),
          federation: !!document.querySelector('.house-identity')?.offsetParent && !document.querySelector('.house-studio')?.offsetParent };
      });
      await lp.screenshot({ path: join(outDir, `identity-${width}-${scheme === 'dark' ? 'night' : 'paper'}.png`), fullPage: true });
      await lp.click('#recover-open');
      const recOverflow = await lp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      check(`identity layout ${width}px ${scheme === 'dark' ? 'night' : 'paper'}`, m.overflow <= 0 && recOverflow <= 0 && m.targets >= 24 && m.h1 <= 56 && m.federation, JSON.stringify({ ...m, recOverflow }));
      await lc.close();
    }
  }

  await page.screenshot({ path: join(outDir, 'studio.png'), fullPage: true }).catch(() => {});
  await Promise.all(pendingDocs);
  for (const c of consoleErrors) {
    if (classifyConsoleError(c.text, c.url, cfHashes) === 'expected-cloudflare-bot-detection') expectedWarnings.push(c);
    else errors.push(`console: ${c.text}`);
  }
  for (const w of expectedWarnings) {
    console.log(`[EXPECTED-WARN] Cloudflare bot-detection inline script (__CF$cv$params, /cdn-cgi/challenge-platform/) blocked by the app CSP on ${CF_EXCEPTION_HOST} — authorized exception t89u (#82): ${w.text.slice(0, 160)}`);
  }
  check('no page errors or console errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('unexpected failure', false, e.stack || e.message);
} finally {
  await cleanupAccounts();
  await browser.close();
  await capture.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(JSON.stringify({ base, passed: results.length - failed, failed, total: results.length,
  expectedWarnings: { cloudflareBotDetectionCsp: expectedWarnings.length } }));
console.log(`EXPECTED CSP WARNINGS (Cloudflare bot detection, authorized exception): ${expectedWarnings.length}`);
console.log(failed ? `WEB E2E FAILED: ${failed}/${results.length}` : `WEB E2E PASSED: ${results.length}/${results.length}`);
process.exit(failed ? 1 : 0);
