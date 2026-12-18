#!/usr/bin/env node
/**
 * AIFT Native Visual Observatory — Standalone Chromium Verification & Cryptographically Signed Receipt Engine
 *
 * Operates independently of GitHub Actions and Cloudflare (local Node + `playwright-cli`
 * headless Chromium binary).
 *
 * Cryptographic honesty (Section 15):
 *   - `contentDigest` (SHA-256) is a content-addressed integrity hash ONLY — NEVER a digital signature.
 *   - `digitalSignature` (Ed25519) cryptographically signs the canonical JSON receipt payload and is
 *     verified locally against its public key. Key custody is explicitly disclosed (`configured-custodian-key`
 *     vs `ephemeral-session-key`).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CANONICAL_CAPTURES = [
  { id: 'after-home-desktop-dark', route: 'index.html', viewport: { width: 1440, height: 900 }, shift: 'dark', fullPage: false },
  { id: 'after-home-desktop-light', route: 'index.html', viewport: { width: 1440, height: 900 }, shift: 'light', fullPage: false },
  { id: 'after-home-tablet-dark', route: 'index.html', viewport: { width: 768, height: 1024 }, shift: 'dark', fullPage: false },
  { id: 'after-home-mobile-dark', route: 'index.html', viewport: { width: 390, height: 844 }, shift: 'dark', fullPage: false },
  { id: 'after-home-mobile-light', route: 'index.html', viewport: { width: 390, height: 844 }, shift: 'light', fullPage: false },
  { id: 'after-vision-desktop', route: 'vision/index.html', viewport: { width: 1440, height: 900 }, shift: 'dark', fullPage: false },
  { id: 'after-tree-desktop', route: 'tree/index.html', viewport: { width: 1440, height: 900 }, shift: 'dark', fullPage: false },
  { id: 'after-booksmith-desktop', route: 'booksmith/index.html', viewport: { width: 1440, height: 900 }, shift: 'dark', fullPage: false },
];

export const TRANSPARENCY_SELECTORS = Object.freeze([
  'main > section',
  '.founder-ribbon',
  '.cards a',
  '.principles article',
  '.status-card',
  '.project-card',
  '.structure-list > div',
  '.roadmap li',
  '.status-badge',
  '.tree-source-strip span',
  '.paper-button',
  '#fruit-atlas .fruit-atlas__shell',
  '#fruit-atlas .fruit-atlas__toolbar',
  '#fruit-atlas .fruit-atlas__details',
  'footer.site',
]);

function parseArgs(argv) {
  const opts = {
    url: 'http://127.0.0.1:4182',
    targetUrl: '',
    commit: '',
    manifest: '',
    allowEphemeral: false,
    outDir: path.resolve(process.cwd(), 'validation/living-home-uxi/after'),
    beforePath: '',
    receiptPath: path.resolve(process.cwd(), 'validation/living-home-uxi/acceptance-receipt.json'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--url' && argv[i + 1]) opts.url = argv[++i].replace(/\/+$/, '');
    else if (argv[i] === '--target-url' && argv[i + 1]) opts.targetUrl = argv[++i].replace(/\/+$/, '');
    else if (argv[i] === '--commit' && argv[i + 1]) opts.commit = argv[++i];
    else if (argv[i] === '--manifest' && argv[i + 1]) opts.manifest = path.resolve(argv[++i]);
    else if (argv[i] === '--allow-ephemeral') opts.allowEphemeral = true;
    else if (argv[i] === '--out' && argv[i + 1]) opts.outDir = path.resolve(argv[++i]);
    else if (argv[i] === '--before' && argv[i + 1]) opts.beforePath = path.resolve(argv[++i]);
    else if (argv[i] === '--receipt' && argv[i + 1]) opts.receiptPath = path.resolve(argv[++i]);
  }
  return opts;
}

export function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function sha256String(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

export function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
}

export function signObservatoryReceipt(receiptBody, privateKeyPemOverride = '', options = {}) {
  const {
    requirePersistentKey = false,
    commitSha = '',
    targetUrl = '',
    manifestDigest = '',
    keyId = '',
  } = options;
  const envPem = privateKeyPemOverride || process.env.AIFT_OBSERVATORY_ED25519_PRIVATE_KEY_PEM || '';
  const hasPersistentKey = envPem.includes('BEGIN PRIVATE KEY');
  if (requirePersistentKey && !hasPersistentKey) {
    throw new Error('Persistent Ed25519 signer required: set AIFT_OBSERVATORY_ED25519_PRIVATE_KEY_PEM or pass a private key override; ephemeral signing is not allowed for this receipt.');
  }

  let privateKey;
  let publicKeyPem;
  let keyCustody;
  if (hasPersistentKey) {
    privateKey = crypto.createPrivateKey(envPem);
    publicKeyPem = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
    keyCustody = 'configured-custodian-key';
  } else {
    const pair = crypto.generateKeyPairSync('ed25519');
    privateKey = pair.privateKey;
    publicKeyPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    keyCustody = 'ephemeral-test-key';
  }
  const publicKeyFingerprintSha256 = sha256String(publicKeyPem.trim());
  const boundSignerKeyId = keyId || publicKeyFingerprintSha256.slice(0, 16);
  const boundBody = {
    ...receiptBody,
    commitSha,
    targetUrl: targetUrl || receiptBody.targetUrl || '',
    ...(manifestDigest ? { manifestDigest } : {}),
    signer: {
      keyId: boundSignerKeyId,
      keyCustody,
      keyFingerprintSha256: publicKeyFingerprintSha256,
    },
  };
  const canonicalPayload = canonicalJson(boundBody);
  const contentSha256 = sha256String(canonicalPayload);
  const sigBuf = crypto.sign(null, Buffer.from(canonicalPayload, 'utf8'), privateKey);
  const signatureBase64 = sigBuf.toString('base64');

  const receipt = {
    ...boundBody,
    contentDigest: {
      algorithm: 'SHA-256',
      hex: contentSha256,
      isDigitalSignature: false,
      note: 'Content-addressed digest of canonical payload only; not a cryptographic signature.',
    },
    digitalSignature: {
      algorithm: 'Ed25519',
      signatureBase64,
      publicKeyPem: publicKeyPem.trim(),
      publicKeyFingerprintSha256,
      keyId: boundSignerKeyId,
      keyCustody,
    },
  };

  const verification = verifyObservatoryReceipt(receipt, {
    expectedCommitSha: commitSha,
    expectedTargetUrl: boundBody.targetUrl,
    expectedManifestDigest: manifestDigest,
    requirePersistentKey,
  });
  if (!verification.ok) {
    throw new Error(`Self-verification of Ed25519 receipt failed: ${verification.reason}`);
  }
  return receipt;
}

export function verifyObservatoryReceipt(receipt, expected = {}) {
  if (!receipt || typeof receipt !== 'object') {
    return { ok: false, digestValid: false, signatureValid: false, bindingValid: false, reason: 'Receipt must be an object' };
  }
  const { contentDigest, digitalSignature, ...receiptBody } = receipt;
  if (!contentDigest?.hex || !digitalSignature?.signatureBase64 || !digitalSignature?.publicKeyPem) {
    return { ok: false, digestValid: false, signatureValid: false, bindingValid: false, reason: 'Missing contentDigest or digitalSignature fields' };
  }
  const canonicalPayload = canonicalJson(receiptBody);
  const expectedDigest = sha256String(canonicalPayload);
  const digestValid = contentDigest.hex === expectedDigest;
  let signatureValid = false;
  try {
    const publicKey = crypto.createPublicKey(digitalSignature.publicKeyPem);
    signatureValid = crypto.verify(
      null,
      Buffer.from(canonicalPayload, 'utf8'),
      publicKey,
      Buffer.from(digitalSignature.signatureBase64, 'base64')
    );
  } catch {
    signatureValid = false;
  }
  const signer = receiptBody.signer || {};
  const actualFingerprint = sha256String(digitalSignature.publicKeyPem.trim());
  const binding = {
    commitSha: receiptBody.commitSha || '',
    targetUrl: receiptBody.targetUrl || '',
    manifestDigest: receiptBody.manifestDigest || '',
    keyFingerprintSha256: signer.keyFingerprintSha256 || '',
    keyId: signer.keyId || '',
    keyCustody: signer.keyCustody || '',
  };
  const expectedCommit = expected.commitSha ?? expected.expectedCommitSha;
  const expectedTarget = expected.targetUrl ?? expected.expectedTargetUrl;
  const expectedManifest = expected.manifestDigest ?? expected.expectedManifestDigest;
  const bindingValid = (!expectedCommit || binding.commitSha === expectedCommit)
    && (!expectedTarget || binding.targetUrl === expectedTarget)
    && (!expectedManifest || binding.manifestDigest === expectedManifest)
    && (!expected.keyId || binding.keyId === expected.keyId)
    && binding.keyFingerprintSha256 === actualFingerprint
    && binding.keyId === digitalSignature.keyId
    && binding.keyCustody === digitalSignature.keyCustody;
  const persistentKey = binding.keyCustody === 'configured-custodian-key';
  const requirePersistentKey = Boolean(expected.requirePersistentKey);
  const ok = digestValid && signatureValid && bindingValid && (!requirePersistentKey || persistentKey);
  return {
    ok,
    digestValid,
    signatureValid,
    bindingValid,
    persistentKey,
    commitSha: binding.commitSha,
    targetUrl: binding.targetUrl,
    manifestDigest: binding.manifestDigest,
    keyFingerprintSha256: binding.keyFingerprintSha256,
    reason: ok ? 'verified' : (!digestValid ? 'SHA-256 content digest mismatch' : (!signatureValid ? 'Ed25519 signature verification failed' : (!bindingValid ? 'Revision/key binding mismatch' : 'Persistent signer required but not configured'))),
  };
}

function runCli(session, args) {
  return execFileSync('playwright-cli', [`-s=${session}`, ...args], {
    encoding: 'utf8',
    timeout: 90000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function parseCliResult(raw, label) {
  const block = (raw.split('### Result')[1] || raw).split(/\n###\s/)[0].trim();
  const s = block.indexOf('{');
  const e = block.lastIndexOf('}');
  if (s === -1 || e <= s) throw new Error(`Failed to parse result for ${label}: ${block.slice(0, 200)}`);
  return JSON.parse(block.slice(s, e + 1));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(opts.outDir, { recursive: true });
  fs.mkdirSync(path.dirname(opts.receiptPath), { recursive: true });

  const session = `aift-obs-${Date.now()}`;
  const captures = [];
  let interactiveAudit = null;
  let transparencyAudit = null;
  let constrainedAudit = null;
  let opened = false;

  try {
    const entryUrl = `${opts.url}/index.html`;
    runCli(session, ['open', entryUrl]);
    opened = true;

    for (const cap of CANONICAL_CAPTURES) {
      const targetUrl = `${opts.url}/${cap.route}?shift=${cap.shift}`;
      const outFile = path.join(opts.outDir, `${cap.id}.png`);
      const code = `async (page) => {
        const consoleErrors = [];
        const pageErrors = [];
        const failedResources = [];
        const onConsole = (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); };
        const onPageError = (e) => pageErrors.push(e?.message || String(e));
        const onResp = (r) => {
          if (r.status() >= 400 && r.url().startsWith(${JSON.stringify(opts.url)})) {
            failedResources.push({ url: r.url(), status: r.status() });
          }
        };
        page.on('console', onConsole);
        page.on('pageerror', onPageError);
        page.on('response', onResp);
        const t0 = Date.now();
        await page.setViewportSize({ width: ${cap.viewport.width}, height: ${cap.viewport.height} });
        const resp = await page.goto(${JSON.stringify(targetUrl)}, { waitUntil: 'networkidle', timeout: 45000 });
        await page.evaluate(() => document.fonts?.ready?.catch(() => {}));
        await page.waitForTimeout(550);
        const loadMs = Date.now() - t0;
        const metrics = await page.evaluate(() => {
          const docEl = document.documentElement;
          const header = document.querySelector('header.site');
          const headerStyle = header ? getComputedStyle(header) : null;
          const stickyHeaderPx = header && (headerStyle.position === 'sticky' || headerStyle.position === 'fixed')
            ? Math.round(header.getBoundingClientRect().height)
            : 0;
          const navLinks = [...document.querySelectorAll('header.site nav a')];
          const minTouchHeight = navLinks.length
            ? Math.min(...navLinks.map((a) => Math.round(a.getBoundingClientRect().height)))
            : 44;
          const memMb = performance.memory ? Math.round((performance.memory.usedJSHeapSize / (1024 * 1024)) * 10) / 10 : null;
          return {
            title: document.title,
            shiftAttr: docEl.getAttribute('data-shift') || 'dark',
            modeAttr: docEl.getAttribute('data-uxi-mode') || 'explore',
            webglAttr: docEl.getAttribute('data-webgl') || 'unknown',
            scrollHeight: docEl.scrollHeight,
            scrollWidth: docEl.scrollWidth,
            innerWidth: window.innerWidth,
            overflowPx: Math.max(0, Math.round(docEl.scrollWidth - window.innerWidth)),
            domNodeCount: document.querySelectorAll('*').length,
            navLinkCount: navLinks.length,
            sectionCount: document.querySelectorAll('main section').length,
            stickyHeaderPx,
            stickyViewportRatio: Math.round((stickyHeaderPx / window.innerHeight) * 1000) / 1000,
            minTouchHeight,
            jsHeapMb: memMb,
          };
        });
        await page.screenshot({
          path: ${JSON.stringify(outFile)},
          type: 'png',
          fullPage: ${cap.fullPage ? 'true' : 'false'},
          animations: 'disabled',
          timeout: 60000,
        });
        page.off('console', onConsole);
        page.off('pageerror', onPageError);
        page.off('response', onResp);
        return {
          status: resp ? resp.status() : 0,
          loadMs,
          metrics,
          consoleErrors,
          pageErrors,
          failedResources,
        };
      }`;

      const res = parseCliResult(runCli(session, ['run-code', code]), cap.id);
      const buf = fs.readFileSync(outFile);
      const sha256 = sha256Buffer(buf);
      captures.push({
        id: cap.id,
        route: cap.route,
        shiftRequested: cap.shift,
        viewport: cap.viewport,
        status: res.status,
        loadMs: res.loadMs,
        bytes: buf.length,
        sha256,
        metrics: res.metrics,
        consoleErrors: res.consoleErrors,
        pageErrors: res.pageErrors,
        failedResources: res.failedResources,
      });
      console.log(
        `[observatory] ${cap.id}: HTTP ${res.status} | shift=${res.metrics.shiftAttr} | ${Math.round(buf.length / 1024)}KB | H=${res.metrics.scrollHeight}px | overflow=${res.metrics.overflowPx}px | DOM=${res.metrics.domNodeCount} | errors=${res.consoleErrors.length + res.pageErrors.length + res.failedResources.length}`
      );
    }

    // Homepage genuine transparency audit (mirrors tests/living-spectrum-browser.mjs at 390px and 1280px)
    const transparencyCode = `async (page) => {
      const selectors = ${JSON.stringify(TRANSPARENCY_SELECTORS)};
      const violations = [];
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto(${JSON.stringify(entryUrl)}, { waitUntil: 'networkidle', timeout: 45000 });
        await page.evaluate(() => localStorage.clear());
        await page.reload({ waitUntil: 'networkidle', timeout: 45000 });
        const check = await page.evaluate((sels) => {
          const issues = [];
          for (const sel of sels) {
            const nodes = [...document.querySelectorAll(sel)];
            if (!nodes.length) {
              issues.push({ selector: sel, reason: 'no matching elements' });
              continue;
            }
            for (const n of nodes) {
              const s = getComputedStyle(n);
              if (s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none' || s.opacity !== '1' || s.backdropFilter !== 'none') {
                issues.push({
                  selector: sel,
                  backgroundColor: s.backgroundColor,
                  backgroundImage: s.backgroundImage,
                  opacity: s.opacity,
                  backdropFilter: s.backdropFilter,
                });
                break;
              }
            }
          }
          const beginEl = document.querySelector('.home-actions .begin');
          const beginBg = beginEl ? getComputedStyle(beginEl).backgroundColor : 'rgba(0, 0, 0, 0)';
          const mysterionDefaultCount = document.querySelectorAll('.home-actions a[href="https://mysterion.aifreedomtrust.com/"]').length;
          const overflow = document.documentElement.scrollWidth > window.innerWidth;
          return { issues, beginBg, mysterionDefaultCount, overflow };
        }, selectors);
        if (check.issues.length) violations.push({ width, issues: check.issues });
        if (check.beginBg === 'rgba(0, 0, 0, 0)') violations.push({ width, reason: 'primary .begin action transparent' });
        if (check.mysterionDefaultCount !== 1) violations.push({ width, reason: 'mysterion default href count=' + check.mysterionDefaultCount });
        if (check.overflow) violations.push({ width, reason: 'horizontal overflow' });
      }
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      return { passed: violations.length === 0, selectorCount: selectors.length, violations };
    }`;
    transparencyAudit = parseCliResult(runCli(session, ['run-code', transparencyCode]), 'transparency-audit');
    console.log('[observatory] Transparency audit:', JSON.stringify(transparencyAudit));

    // Constrained-device / zero-remote-dependency check (360px, reduced motion, external requests aborted)
    const constrainedCode = `async (page) => {
      const originPrefix = ${JSON.stringify(opts.url)};
      const errors = [];
      const onConsole = (m) => { if (m.type() === 'error') errors.push(m.text()); };
      const onPageError = (e) => errors.push(e?.message || String(e));
      page.on('console', onConsole);
      page.on('pageerror', onPageError);
      const routeHandler = (route) => route.request().url().startsWith(originPrefix) ? route.continue() : route.abort();
      await page.route('**/*', routeHandler);
      await page.setViewportSize({ width: 360, height: 800 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const resp = await page.goto(${JSON.stringify(entryUrl)}, { waitUntil: 'load', timeout: 30000 });
      await page.waitForTimeout(300);
      const metrics = await page.evaluate(() => ({
        overflowPx: Math.max(0, Math.round(document.documentElement.scrollWidth - window.innerWidth)),
        h1: document.querySelector('h1')?.textContent?.trim() || '',
        stillTreeLoaded: Boolean(document.querySelector('.home-hero__still img')?.complete && document.querySelector('.home-hero__still img')?.naturalWidth > 0),
      }));
      await page.unroute('**/*', routeHandler);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      return {
        viewport: { width: 360, height: 800 },
        reducedMotion: true,
        externalRequestsBlocked: true,
        status: resp ? resp.status() : 0,
        ...metrics,
        errors,
      };
    }`;
    constrainedAudit = parseCliResult(runCli(session, ['run-code', constrainedCode]), 'constrained-audit');
    console.log('[observatory] Constrained 360px offline audit:', JSON.stringify(constrainedAudit));

    // Interactive accessibility, Darkshift/Lightshift persistence, Three Modes, Six Dimensions & Provenance Drawer
    const auditCode = `async (page) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(${JSON.stringify(entryUrl)}, { waitUntil: 'networkidle', timeout: 45000 });
      await page.evaluate(() => localStorage.clear());
      await page.reload({ waitUntil: 'networkidle', timeout: 45000 });

      const initialShift = await page.evaluate(() => document.documentElement.getAttribute('data-shift'));
      const initialMysterionHref = await page.getAttribute('.home-actions a[data-uxi-portal="mysterion"]', 'href');
      await page.click('[data-uxi-shift-toggle]');
      const afterToggleShift = await page.evaluate(() => document.documentElement.getAttribute('data-shift'));
      await page.reload({ waitUntil: 'networkidle', timeout: 45000 });
      const persistedShift = await page.evaluate(() => document.documentElement.getAttribute('data-shift'));

      // Check cross-portal shift & mode continuity + Federation Identity return-to-origin URL
      const mysterionHref = await page.getAttribute('.home-actions a[data-uxi-portal="mysterion"]', 'href');
      const identityHref = await page.getAttribute('a[data-uxi-identity-link]', 'href');

      // Test Three Universal Modes
      await page.click('[data-uxi-mode-trigger="contemplate"]');
      const activeMode = await page.evaluate(() => document.documentElement.getAttribute('data-uxi-mode'));
      const mysterionHrefWithMode = await page.getAttribute('.home-actions a[data-uxi-portal="mysterion"]', 'href');

      // Test Six Dimensions spectral resonance trigger
      await page.click('[data-spectral-trigger="violet"]');
      const spectralFocus = await page.evaluate(() => document.documentElement.getAttribute('data-spectral-focus'));

      // Test Living Reader controls & Source Provenance Drawer keyboard Escape
      await page.click('[data-uxi-reading-scale]');
      const readingScale = await page.evaluate(() => document.documentElement.getAttribute('data-reading-scale'));

      await page.click('[data-provenance-open="second-genesis"]');
      const drawerOpenTitle = await page.textContent('[data-drawer-title]');
      const drawerVisibleAfterOpen = await page.evaluate(() => !document.getElementById('uxi-provenance-drawer').hidden);
      await page.keyboard.press('Escape');
      const drawerHiddenAfterEscape = await page.evaluate(() => document.getElementById('uxi-provenance-drawer').hidden);

      const capabilities = await page.evaluate(() => window.__aiftUxi?.capabilities || null);
      const stillTreeLoaded = await page.evaluate(() => {
        const img = document.querySelector('.home-hero__still img');
        return Boolean(img && img.complete && img.naturalWidth > 0);
      });

      return {
        initialShift,
        initialMysterionHref,
        afterToggleShift,
        persistedShift,
        shiftPersistedAcrossReload: afterToggleShift === 'light' && persistedShift === 'light',
        defaultMysterionPreserved: initialMysterionHref === 'https://mysterion.aifreedomtrust.com/',
        mysterionCarriesShift: Boolean(mysterionHref && mysterionHref.includes('shift=light')),
        mysterionCarriesMode: Boolean(mysterionHrefWithMode && mysterionHrefWithMode.includes('mode=contemplate')),
        activeMode,
        identityHasReturnParam: Boolean(identityHref && identityHref.includes('return=')),
        spectralFocus,
        readingScale,
        drawerOpenTitle,
        drawerVisibleAfterOpen,
        drawerHiddenAfterEscape,
        stillTreeLoaded,
        capabilities,
      };
    }`;
    interactiveAudit = parseCliResult(runCli(session, ['run-code', auditCode]), 'interactive-audit');
    console.log('[observatory] Interactive audit:', JSON.stringify(interactiveAudit, null, 2));
  } finally {
    if (opened) {
      try { runCli(session, ['close']); } catch {}
    }
    fs.rmSync(path.join(process.cwd(), '.playwright-cli'), { recursive: true, force: true });
  }

  // Deterministic Before-and-After Comparison
  let beforeAfterComparison = null;
  if (opts.beforePath && fs.existsSync(opts.beforePath)) {
    const before = JSON.parse(fs.readFileSync(opts.beforePath, 'utf8'));
    const pairMap = [
      ['before-home-desktop', 'after-home-desktop-dark'],
      ['before-home-tablet', 'after-home-tablet-dark'],
      ['before-home-mobile', 'after-home-mobile-dark'],
    ];
    beforeAfterComparison = pairMap.map(([bId, aId]) => {
      const b = before.shots.find((s) => s.id === bId);
      const a = captures.find((s) => s.id === aId);
      return {
        viewport: b?.viewport || a?.viewport,
        beforeId: bId,
        afterId: aId,
        beforeSha256: b?.sha256 || null,
        afterSha256: a?.sha256 || null,
        changed: Boolean(b && a && b.sha256 !== a.sha256),
        scrollHeightBeforePx: b?.metrics?.scrollHeight ?? null,
        scrollHeightAfterPx: a?.metrics?.scrollHeight ?? null,
        heightDeltaPx: b && a ? a.metrics.scrollHeight - b.metrics.scrollHeight : null,
        navLinksBefore: b?.metrics?.navLinkCount ?? null,
        navLinksAfter: a?.metrics?.navLinkCount ?? null,
        sectionsBefore: b?.metrics?.sectionCount ?? null,
        sectionsAfter: a?.metrics?.sectionCount ?? null,
      };
    });
  }

  const failures = [];
  for (const c of captures) {
    if (c.status !== 200) failures.push(`${c.id}: HTTP ${c.status}`);
    if (c.metrics.overflowPx > 2) failures.push(`${c.id}: overflow ${c.metrics.overflowPx}px`);
    if (c.consoleErrors.length > 0) failures.push(`${c.id}: ${c.consoleErrors.length} console errors`);
    if (c.pageErrors.length > 0) failures.push(`${c.id}: ${c.pageErrors.length} page errors`);
    if (c.failedResources.length > 0) failures.push(`${c.id}: ${c.failedResources.length} failed subresources`);
    if (c.viewport.width <= 420 && c.metrics.stickyViewportRatio > 0.15) {
      failures.push(`${c.id}: mobile sticky ratio ${c.metrics.stickyViewportRatio} > 0.15`);
    }
    if (c.metrics.minTouchHeight < 40) failures.push(`${c.id}: nav touch height ${c.metrics.minTouchHeight}px < 40px`);
  }
  if (!transparencyAudit?.passed) failures.push(`Homepage transparency audit failed: ${JSON.stringify(transparencyAudit?.violations)}`);
  if (!constrainedAudit || constrainedAudit.status !== 200 || constrainedAudit.overflowPx > 2 || !constrainedAudit.stillTreeLoaded || constrainedAudit.errors.length > 0) {
    failures.push(`Constrained 360px offline audit failed: ${JSON.stringify(constrainedAudit)}`);
  }
  if (!interactiveAudit?.shiftPersistedAcrossReload) failures.push('Darkshift/Lightshift persistence failed');
  if (!interactiveAudit?.defaultMysterionPreserved) failures.push('Default canonical Mysterion href was unexpectedly mutated');
  if (!interactiveAudit?.mysterionCarriesShift) failures.push('Cross-portal shift continuity link failed');
  if (!interactiveAudit?.mysterionCarriesMode) failures.push('Cross-portal mode continuity link failed');
  if (!interactiveAudit?.identityHasReturnParam) failures.push('Federation Identity return-to-origin link failed');
  if (!interactiveAudit?.drawerVisibleAfterOpen || !interactiveAudit?.drawerHiddenAfterEscape) {
    failures.push('Provenance drawer open/Escape keyboard flow failed');
  }
  if (!interactiveAudit?.stillTreeLoaded) failures.push('Hero still Tree fallback image failed to load');

  const targetUrl = opts.targetUrl || opts.url;
  const manifestDigest = opts.manifest ? sha256File(opts.manifest) : '';
  if (opts.manifest && !opts.commit) throw new Error('--manifest requires --commit for exact revision binding');
  const localTarget = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/?$/.test(targetUrl);
  const requirePersistentKey = !opts.allowEphemeral && (Boolean(opts.commit) || Boolean(opts.manifest) || Boolean(opts.targetUrl) || !localTarget);
  const receiptBody = {
    schemaVersion: 'aift.native-visual-observatory.receipt.v2',
    generatedAtIso: new Date().toISOString(),
    targetUrl,
    commitSha: opts.commit,
    ...(manifestDigest ? { manifestDigest } : {}),
    executionRuntime: 'standalone-local-chromium (no GitHub Actions or Cloudflare dependency)',
    passed: failures.length === 0,
    failureCount: failures.length,
    failures,
    transparencyAudit,
    constrainedAudit,
    interactiveAudit,
    beforeAfterComparison,
    captures,
  };

  const signedReceipt = signObservatoryReceipt(receiptBody, '', {
    requirePersistentKey,
    commitSha: opts.commit,
    targetUrl,
    manifestDigest,
  });
  fs.writeFileSync(opts.receiptPath, `${JSON.stringify(signedReceipt, null, 2)}\n`, 'utf8');

  console.log(`\n[observatory] Receipt written: ${opts.receiptPath}`);
  console.log(`[observatory] Content Digest (SHA-256, not a signature): ${signedReceipt.contentDigest.hex}`);
  console.log(`[observatory] Digital Signature (Ed25519): ${signedReceipt.digitalSignature.signatureBase64.slice(0, 32)}...`);
  console.log(`[observatory] Public Key Fingerprint: ${signedReceipt.digitalSignature.publicKeyFingerprintSha256.slice(0, 24)}...`);
  console.log(`[observatory] Signer: ${signedReceipt.signer.keyId} (${signedReceipt.signer.keyCustody})`);
  console.log(`[observatory] Revision: commit=${opts.commit || 'none'} target=${targetUrl}${manifestDigest ? ` manifest=sha256:${manifestDigest}` : ''}`);
  console.log(`[observatory] Result: ${signedReceipt.passed ? 'PASS' : 'FAIL'} (${captures.length} captures, ${failures.length} failures)`);
  if (!signedReceipt.passed) {
    console.error('[observatory] Failures:', failures);
    process.exit(1);
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error(`[observatory] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
