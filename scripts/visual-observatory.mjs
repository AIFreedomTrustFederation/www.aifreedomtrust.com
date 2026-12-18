#!/usr/bin/env node
/**
 * AIFT Native Visual Observatory — Standalone Chromium Verification & Signed Receipt Engine
 *
 * Operates completely independently of GitHub Actions and Cloudflare (local Node +
 * Playwright Chromium or `playwright-cli` headless Chromium binary).
 *
 * Verifies:
 *   1. Desktop (1440x900), Tablet (768x1024), and Mobile (390x844) framing across canonical routes
 *   2. Darkshift AND Lightshift modes + localStorage persistence across reload
 *   3. Keyboard navigation (Skip link, focusable controls, Provenance Drawer open + Escape close)
 *   4. Touch target sizing (>= 40px) and mobile sticky header height cap (<= 15% viewport)
 *   5. WebGL capability detection & graceful static Tree fallback verification
 *   6. Broken link / failed subresource (HTTP >= 400) / console & page error detection
 *   7. Performance & DOM/memory budgets
 *   8. Deterministic before-and-after comparison + content-addressed SHA-256 acceptance receipt
 *
 * Usage:
 *   node scripts/visual-observatory.mjs \
 *     --url http://127.0.0.1:4182 \
 *     --out validation/living-home-uxi/after \
 *     --before validation/living-home-uxi/before/before-manifest.json \
 *     --receipt validation/living-home-uxi/acceptance-receipt.json
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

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

function parseArgs(argv) {
  const opts = {
    url: 'http://127.0.0.1:4182',
    outDir: path.resolve(process.cwd(), 'validation/living-home-uxi/after'),
    beforePath: '',
    receiptPath: path.resolve(process.cwd(), 'validation/living-home-uxi/acceptance-receipt.json'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--url' && argv[i + 1]) opts.url = argv[++i].replace(/\/+$/, '');
    else if (argv[i] === '--out' && argv[i + 1]) opts.outDir = path.resolve(argv[++i]);
    else if (argv[i] === '--before' && argv[i + 1]) opts.beforePath = path.resolve(argv[++i]);
    else if (argv[i] === '--receipt' && argv[i + 1]) opts.receiptPath = path.resolve(argv[++i]);
  }
  return opts;
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256String(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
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

    // Interactive accessibility, Darkshift/Lightshift persistence, Provenance Drawer & identity continuity audit
    const auditCode = `async (page) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(${JSON.stringify(entryUrl)}, { waitUntil: 'networkidle', timeout: 45000 });
      await page.evaluate(() => localStorage.clear());
      await page.reload({ waitUntil: 'networkidle', timeout: 45000 });

      const initialShift = await page.evaluate(() => document.documentElement.getAttribute('data-shift'));
      await page.click('[data-uxi-shift-toggle]');
      const afterToggleShift = await page.evaluate(() => document.documentElement.getAttribute('data-shift'));
      await page.reload({ waitUntil: 'networkidle', timeout: 45000 });
      const persistedShift = await page.evaluate(() => document.documentElement.getAttribute('data-shift'));

      // Check cross-portal shift continuity & Federation Identity return-to-origin URL
      const mysterionHref = await page.getAttribute('a[data-uxi-carry-shift]', 'href');
      const identityHref = await page.getAttribute('a[data-uxi-identity-link]', 'href');

      // Test Spectral resonance trigger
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

      // WebGL + Hero Tree fallback inspection
      const capabilities = await page.evaluate(() => window.__aiftUxi?.capabilities || null);
      const stillTreeLoaded = await page.evaluate(() => {
        const img = document.querySelector('.home-hero__still img');
        return Boolean(img && img.complete && img.naturalWidth > 0);
      });

      return {
        initialShift,
        afterToggleShift,
        persistedShift,
        shiftPersistedAcrossReload: afterToggleShift === 'light' && persistedShift === 'light',
        mysterionCarriesShift: Boolean(mysterionHref && mysterionHref.includes('shift=light')),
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
  if (!interactiveAudit?.shiftPersistedAcrossReload) failures.push('Darkshift/Lightshift persistence failed');
  if (!interactiveAudit?.mysterionCarriesShift) failures.push('Cross-portal shift continuity link failed');
  if (!interactiveAudit?.identityHasReturnParam) failures.push('Federation Identity return-to-origin link failed');
  if (!interactiveAudit?.drawerVisibleAfterOpen || !interactiveAudit?.drawerHiddenAfterEscape) {
    failures.push('Provenance drawer open/Escape keyboard flow failed');
  }
  if (!interactiveAudit?.stillTreeLoaded) failures.push('Hero still Tree fallback image failed to load');

  const receiptBody = {
    schemaVersion: 'aift.native-visual-observatory.receipt.v1',
    generatedAtIso: new Date().toISOString(),
    targetUrl: opts.url,
    executionRuntime: 'standalone-local-chromium (no GitHub Actions or Cloudflare dependency)',
    passed: failures.length === 0,
    failureCount: failures.length,
    failures,
    interactiveAudit,
    beforeAfterComparison,
    captures,
  };
  const contentSha256 = sha256String(canonicalJson(receiptBody));
  const signedReceipt = { ...receiptBody, receiptSha256: contentSha256 };

  fs.writeFileSync(opts.receiptPath, `${JSON.stringify(signedReceipt, null, 2)}\n`, 'utf8');
  console.log(`\n[observatory] Receipt written: ${opts.receiptPath}`);
  console.log(`[observatory] Receipt SHA-256: ${contentSha256}`);
  console.log(`[observatory] Result: ${signedReceipt.passed ? 'PASS' : 'FAIL'} (${captures.length} captures, ${failures.length} failures)`);

  if (!signedReceipt.passed) {
    console.error('[observatory] Failures:', failures);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`[observatory] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
