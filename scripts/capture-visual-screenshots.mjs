#!/usr/bin/env node
/**
 * Automated Headless Chromium Visual QA Screenshot Runner for aifreedomtrust.com
 *
 * Supports:
 *   1. Native Playwright Chromium (used in GitHub Actions `ubuntu-24.04` and local Node)
 *   2. Preinstalled `playwright-cli` headless Chromium fallback (sandbox / container envs)
 *
 * Captures both local Cloudflare Pages staged builds (`--url http://127.0.0.1:4179`)
 * and live production (`--url https://aifreedomtrust.com`) across Desktop (1440x900)
 * and Mobile (390x844) viewports, records SHA-256 digests, layout overflow metrics,
 * HTTP status, and console/page errors into `screenshots-manifest.json`.
 *
 * Usage:
 *   node scripts/capture-visual-screenshots.mjs \
 *     --url https://aifreedomtrust.com \
 *     --out validation/visual-qa \
 *     --strict-console \
 *     --strict-overflow
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const DEFAULT_URL = 'http://127.0.0.1:4179';
const DEFAULT_OUT = path.resolve(process.cwd(), 'artifacts/visual-qa');

/** Canonical public routes on aifreedomtrust.com */
const SHOT_PLAN = [
  {
    id: '01-home-desktop',
    route: 'index.html',
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    fullPage: false,
    label: 'Homepage — Hero & Living Tree (Desktop 1440×900)',
  },
  {
    id: '02-home-desktop-full',
    route: 'index.html',
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    fullPage: true,
    label: 'Homepage — Full Scroll (Desktop 1440×900)',
  },
  {
    id: '03-home-mobile',
    route: 'index.html',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    fullPage: false,
    label: 'Homepage — Mobile Portrait (390×844)',
  },
  {
    id: '04-vision-desktop',
    route: 'vision/index.html',
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    fullPage: false,
    label: 'Our Vision — Founder-Approved Vision (Desktop)',
  },
  {
    id: '05-tree-desktop',
    route: 'tree/index.html',
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    fullPage: false,
    label: 'The Tree of Emergence (Desktop)',
  },
  {
    id: '06-works-desktop',
    route: 'works/index.html',
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    fullPage: false,
    label: 'Our Works — Federation Branches (Desktop)',
  },
  {
    id: '07-library-desktop',
    route: 'library/index.html',
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    fullPage: false,
    label: 'Library — Living Memory Treasury (Desktop)',
  },
  {
    id: '08-booksmith-desktop',
    route: 'booksmith/index.html',
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    fullPage: false,
    label: 'Booksmith AI Portal (Desktop)',
  },
  {
    id: '09-living-spectrum-desktop',
    route: 'living-spectrum.html',
    viewport: { width: 1440, height: 900 },
    isMobile: false,
    fullPage: false,
    label: 'Living Spectrum Interactive View (Desktop)',
  },
  {
    id: '10-explore-mobile',
    route: 'explore/index.html',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    fullPage: false,
    label: 'Explore Portal — Mobile Portrait (390×844)',
  },
];

function parseArgs(argv) {
  const opts = {
    url: process.env.VISUAL_QA_URL || DEFAULT_URL,
    outDir: process.env.VISUAL_QA_OUT_DIR ? path.resolve(process.env.VISUAL_QA_OUT_DIR) : DEFAULT_OUT,
    strictConsole: false,
    strictOverflow: false,
    summaryPath: process.env.GITHUB_STEP_SUMMARY || '',
    mode: 'auto',
    only: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--url' && argv[i + 1]) {
      opts.url = argv[++i];
    } else if (arg === '--out' && argv[i + 1]) {
      opts.outDir = path.resolve(argv[++i]);
    } else if (arg === '--strict-console') {
      opts.strictConsole = true;
    } else if (arg === '--strict-overflow') {
      opts.strictOverflow = true;
    } else if (arg === '--summary' && argv[i + 1]) {
      opts.summaryPath = argv[++i];
    } else if (arg === '--mode' && argv[i + 1]) {
      opts.mode = argv[++i];
    } else if (arg === '--only' && argv[i + 1]) {
      opts.only = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    }
  }
  opts.url = opts.url.replace(/\/+$/, '');
  return opts;
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  return { width: 0, height: 0 };
}

function resolveRouteUrl(baseUrl, route) {
  const cleanRoute = route.replace(/^\/+/, '');
  return `${baseUrl}/${cleanRoute}`;
}

function hasPlaywrightCli() {
  try {
    execFileSync('playwright-cli', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function tryImportPlaywright() {
  for (const modName of ['playwright', 'playwright-core']) {
    try {
      const mod = await import(modName);
      if (mod?.chromium) return { mod, name: modName };
    } catch {
      // try next
    }
  }
  return null;
}

function isIgnorableConsoleError(msg) {
  const text = String(msg || '').trim();
  if (!text) return true;
  return (
    text.startsWith('###') ||
    text.startsWith('Errors:') ||
    text.startsWith('Total messages:') ||
    text.startsWith('Returning 0 messages')
  );
}

async function captureWithNativePlaywright(chromium, shots, opts) {
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const executablePath = typeof chromium.executablePath === 'function' ? chromium.executablePath() : 'chromium';
  const results = [];
  const allConsoleErrors = [];
  const allPageErrors = [];

  try {
    for (const shot of shots) {
      const context = await browser.newContext({
        viewport: shot.viewport,
        isMobile: shot.isMobile,
        hasTouch: shot.isMobile,
        reducedMotion: 'reduce',
        deviceScaleFactor: shot.isMobile ? 2 : 1,
      });
      const page = await context.newPage();
      const shotConsoleErrors = [];
      const shotPageErrors = [];

      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = `[${shot.id}] ${msg.text()}`;
          if (!isIgnorableConsoleError(msg.text())) {
            shotConsoleErrors.push(text);
            allConsoleErrors.push(text);
          }
        }
      });
      page.on('pageerror', (err) => {
        const text = `[${shot.id}] ${err?.message || String(err)}`;
        shotPageErrors.push(text);
        allPageErrors.push(text);
      });

      const targetUrl = resolveRouteUrl(opts.url, shot.route);
      const response = await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 45000 });
      const status = response ? response.status() : 0;
      await page.evaluate(() => document.fonts?.ready?.catch(() => {}));
      await page.waitForTimeout(900);

      const metrics = await page.evaluate(() => {
        const docEl = document.documentElement;
        return {
          title: document.title || '',
          scrollWidth: docEl.scrollWidth,
          innerWidth: window.innerWidth,
          scrollHeight: docEl.scrollHeight,
          overflowPx: Math.max(0, Math.round(docEl.scrollWidth - window.innerWidth)),
          bodyTextLength: (document.body?.innerText || '').trim().length,
        };
      });

      const fileName = `${shot.id}.png`;
      const outFile = path.join(opts.outDir, fileName);
      await page.screenshot({
        path: outFile,
        type: 'png',
        fullPage: shot.fullPage,
        animations: 'disabled',
        timeout: 60000,
      });

      const stat = fs.statSync(outFile);
      const dims = readPngDimensions(outFile);
      results.push({
        id: shot.id,
        label: shot.label,
        route: shot.route,
        url: targetUrl,
        status,
        viewport: shot.viewport,
        isMobile: shot.isMobile,
        fullPage: shot.fullPage,
        file: fileName,
        bytes: stat.size,
        dimensions: dims,
        sha256: sha256File(outFile),
        title: metrics.title,
        overflowPx: metrics.overflowPx,
        bodyTextLength: metrics.bodyTextLength,
        consoleErrors: shotConsoleErrors,
        pageErrors: shotPageErrors,
      });
      console.log(
        `[visual-qa] ${shot.id}: HTTP ${status} | ${dims.width}x${dims.height} | ${Math.round(stat.size / 1024)}KB | overflow=${metrics.overflowPx}px | errors=${shotConsoleErrors.length + shotPageErrors.length}`
      );
      await context.close();
    }
  } finally {
    await browser.close();
  }

  return {
    engine: 'playwright-native-chromium',
    chromiumBinary: executablePath,
    results,
    consoleErrors: allConsoleErrors,
    pageErrors: allPageErrors,
  };
}

function runPlaywrightCli(session, args) {
  return execFileSync('playwright-cli', [`-s=${session}`, ...args], {
    encoding: 'utf8',
    timeout: 90000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function captureWithPlaywrightCli(shots, opts) {
  const session = `aift-www-${Date.now()}`;
  const results = [];
  const allConsoleErrors = [];
  const allPageErrors = [];
  let opened = false;

  try {
    for (const shot of shots) {
      const targetUrl = resolveRouteUrl(opts.url, shot.route);
      if (!opened) {
        runPlaywrightCli(session, ['open', targetUrl]);
        opened = true;
      }
      const fileName = `${shot.id}.png`;
      const outFile = path.join(opts.outDir, fileName);

      const code = `async (page) => {
        const consoleErrors = [];
        const pageErrors = [];
        const onConsole = (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); };
        const onPageError = (e) => pageErrors.push(e?.message || String(e));
        page.on('console', onConsole);
        page.on('pageerror', onPageError);
        await page.setViewportSize({ width: ${shot.viewport.width}, height: ${shot.viewport.height} });
        const resp = await page.goto(${JSON.stringify(targetUrl)}, { waitUntil: 'networkidle', timeout: 45000 });
        await page.evaluate(() => document.fonts?.ready?.catch(() => {}));
        await page.waitForTimeout(900);
        const metrics = await page.evaluate(() => ({
          title: document.title || '',
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          scrollHeight: document.documentElement.scrollHeight,
          overflowPx: Math.max(0, Math.round(document.documentElement.scrollWidth - window.innerWidth)),
          bodyTextLength: (document.body?.innerText || '').trim().length,
        }));
        await page.screenshot({
          path: ${JSON.stringify(outFile)},
          type: 'png',
          fullPage: ${shot.fullPage ? 'true' : 'false'},
          animations: 'disabled',
          timeout: 60000,
        });
        page.off('console', onConsole);
        page.off('pageerror', onPageError);
        return {
          status: resp ? resp.status() : 0,
          metrics,
          consoleErrors,
          pageErrors,
        };
      }`;

      const raw = runPlaywrightCli(session, ['run-code', code]);
      let parsed = null;
      const resultBlock = raw.split('### Result')[1] || raw;
      const blockBeforeNextHeading = resultBlock.split(/\n###\s/)[0].trim();
      const firstBrace = blockBeforeNextHeading.indexOf('{');
      const lastBrace = blockBeforeNextHeading.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        try {
          parsed = JSON.parse(blockBeforeNextHeading.slice(firstBrace, lastBrace + 1));
        } catch {
          // try unquoting if returned as JSON string
          try {
            const unquoted = JSON.parse(blockBeforeNextHeading);
            parsed = typeof unquoted === 'string' ? JSON.parse(unquoted) : unquoted;
          } catch {
            // fall through
          }
        }
      }
      if (!parsed || typeof parsed !== 'object') {
        throw new Error(`Could not parse playwright-cli metrics JSON for ${shot.id}: ${blockBeforeNextHeading.slice(0, 240)}`);
      }

      const shotConsoleErrors = (parsed.consoleErrors || [])
        .filter((e) => !isIgnorableConsoleError(e))
        .map((e) => `[${shot.id}] ${e}`);
      const shotPageErrors = (parsed.pageErrors || []).map((e) => `[${shot.id}] ${e}`);
      allConsoleErrors.push(...shotConsoleErrors);
      allPageErrors.push(...shotPageErrors);

      const stat = fs.statSync(outFile);
      const dims = readPngDimensions(outFile);
      results.push({
        id: shot.id,
        label: shot.label,
        route: shot.route,
        url: targetUrl,
        status: parsed.status ?? 200,
        viewport: shot.viewport,
        isMobile: shot.isMobile,
        fullPage: shot.fullPage,
        file: fileName,
        bytes: stat.size,
        dimensions: dims,
        sha256: sha256File(outFile),
        title: parsed.metrics?.title || '',
        overflowPx: parsed.metrics?.overflowPx ?? 0,
        bodyTextLength: parsed.metrics?.bodyTextLength ?? 0,
        consoleErrors: shotConsoleErrors,
        pageErrors: shotPageErrors,
      });
      console.log(
        `[visual-qa] ${shot.id}: HTTP ${parsed.status ?? 200} | ${dims.width}x${dims.height} | ${Math.round(stat.size / 1024)}KB | overflow=${parsed.metrics?.overflowPx ?? 0}px | errors=${shotConsoleErrors.length + shotPageErrors.length}`
      );
    }
  } finally {
    if (opened) {
      try {
        runPlaywrightCli(session, ['close']);
      } catch {
        // ignore close error
      }
    }
    const cliDir = path.join(process.cwd(), '.playwright-cli');
    if (fs.existsSync(cliDir)) {
      fs.rmSync(cliDir, { recursive: true, force: true });
    }
  }

  let chromiumBinary = 'playwright-cli';
  try {
    const found = execFileSync(
      'sh',
      ['-c', 'ls /ms-playwright/chromium*/chrome-*/chrome* 2>/dev/null | head -n 1'],
      { encoding: 'utf8' }
    ).trim();
    if (found) chromiumBinary = found;
  } catch {
    // keep default
  }

  return {
    engine: 'playwright-cli-chromium',
    chromiumBinary,
    results,
    consoleErrors: allConsoleErrors,
    pageErrors: allPageErrors,
  };
}

function buildMarkdownSummary(manifest) {
  const lines = [
    `## Automated Chromium Visual QA — aifreedomtrust.com`,
    ``,
    `- **Target URL**: \`${manifest.targetUrl}\``,
    `- **Engine**: \`${manifest.engine}\` (\`${manifest.chromiumBinary}\`)`,
    `- **Captured At**: \`${manifest.capturedAtIso}\``,
    `- **Screenshots Captured**: **${manifest.screenshotCount}**`,
    `- **Console Errors**: **${manifest.consoleErrorCount}** | **Page Errors**: **${manifest.pageErrorCount}** | **Overflow Failures**: **${manifest.overflowFailureCount}**`,
    ``,
    `| Shot | Route | Viewport | HTTP | PNG Size | Overflow | SHA-256 (12) |`,
    `| --- | --- | --- | --- | --- | --- | --- |`,
  ];
  for (const r of manifest.screenshots) {
    lines.push(
      `| \`${r.id}\` | \`${r.route}\` | ${r.viewport.width}×${r.viewport.height}${r.fullPage ? ' (full)' : ''} | ${r.status} | ${Math.round(r.bytes / 1024)} KB (${r.dimensions.width}×${r.dimensions.height}) | ${r.overflowPx}px | \`${r.sha256.slice(0, 12)}\` |`
    );
  }
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(opts.outDir, { recursive: true });

  const shots = opts.only
    ? SHOT_PLAN.filter((s) => opts.only.includes(s.id) || opts.only.includes(s.route))
    : SHOT_PLAN;

  if (shots.length === 0) {
    throw new Error('No screenshots matched --only filter.');
  }

  let runResult;
  const nativePw = opts.mode === 'cli' ? null : await tryImportPlaywright();
  if (nativePw) {
    runResult = await captureWithNativePlaywright(nativePw.mod.chromium, shots, opts);
  } else if (hasPlaywrightCli()) {
    runResult = await captureWithPlaywrightCli(shots, opts);
  } else {
    throw new Error(
      'No Chromium runner found. Install Playwright (`npm install --no-save playwright && npx playwright install chromium`) or `playwright-cli`.'
    );
  }

  const httpFailures = runResult.results.filter((r) => r.status !== 200);
  const overflowFailures = runResult.results.filter((r) => r.overflowPx > 2);
  const emptyPageFailures = runResult.results.filter((r) => r.bodyTextLength < 40);

  const manifest = {
    schemaVersion: 'aift.www.visual-qa.manifest.v1',
    site: 'AIFreedomTrustFederation/www.aifreedomtrust.com',
    targetUrl: opts.url,
    capturedAtIso: new Date().toISOString(),
    engine: runResult.engine,
    chromiumBinary: runResult.chromiumBinary,
    screenshotCount: runResult.results.length,
    httpFailureCount: httpFailures.length,
    overflowFailureCount: overflowFailures.length,
    emptyPageFailureCount: emptyPageFailures.length,
    consoleErrorCount: runResult.consoleErrors.length,
    pageErrorCount: runResult.pageErrors.length,
    consoleErrors: runResult.consoleErrors,
    pageErrors: runResult.pageErrors,
    screenshots: runResult.results,
  };

  const manifestPath = path.join(opts.outDir, 'screenshots-manifest.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  const mdSummary = buildMarkdownSummary(manifest);
  if (opts.summaryPath) {
    fs.appendFileSync(opts.summaryPath, `\n${mdSummary}\n`, 'utf8');
  }

  console.log(`\n[visual-qa] Manifest written: ${manifestPath}`);
  console.log(
    `[visual-qa] Summary: ${manifest.screenshotCount} PNGs | httpFail=${manifest.httpFailureCount} | overflowFail=${manifest.overflowFailureCount} | consoleErrors=${manifest.consoleErrorCount} | pageErrors=${manifest.pageErrorCount}`
  );

  if (httpFailures.length > 0) {
    throw new Error(`HTTP failure on ${httpFailures.map((r) => `${r.route} (${r.status})`).join(', ')}`);
  }
  if (emptyPageFailures.length > 0) {
    throw new Error(`Empty page body on ${emptyPageFailures.map((r) => r.route).join(', ')}`);
  }
  if (opts.strictOverflow && overflowFailures.length > 0) {
    throw new Error(
      `Horizontal overflow detected on: ${overflowFailures.map((r) => `${r.id} (+${r.overflowPx}px)`).join(', ')}`
    );
  }
  if (opts.strictConsole && (runResult.consoleErrors.length > 0 || runResult.pageErrors.length > 0)) {
    throw new Error(
      `Console/page errors detected:\n${[...runResult.consoleErrors, ...runResult.pageErrors].join('\n')}`
    );
  }
}

main().catch((err) => {
  console.error(`[visual-qa] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
