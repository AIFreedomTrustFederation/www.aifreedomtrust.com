// The ONE authorized exception to the browser test's "no console errors" rule.
//
// Owner decision t89u (issue #82), 2026-12-08: on the custom domain
// booksmith.aifreedomtrust.com, Cloudflare's zone bot detection (JavaScript
// detections / Bot Fight Mode, kept ON deliberately) injects one inline
// <script> into HTML responses. It sets window.__CF$cv$params and loads
// /cdn-cgi/challenge-platform/. The app's CSP (script-src 'self') blocks it by
// design, and Chromium logs a console error. Neither the CSP nor the zone
// protection is weakened to hide it.
//
// A console error is classified as this expected warning ONLY when all hold:
//   1. the document host is exactly booksmith.aifreedomtrust.com;
//   2. it is Chromium's inline-script refusal for directive "script-src 'self'";
//   3. the sha256 it reports equals the hash of an inline <script> served in a
//      document response of THIS run on that host whose text contains BOTH
//      "__CF$cv$params" and "/cdn-cgi/challenge-platform/".
// Anything else, including any other CSP violation, stays an error. Matches
// are counted and reported separately as EXPECTED-WARN, never silently.
import { createHash } from 'node:crypto';

export const CF_EXCEPTION_HOST = 'booksmith.aifreedomtrust.com';
export const CF_SIGNATURES = ['__CF$cv$params', '/cdn-cgi/challenge-platform/'];
const REFUSAL = /^Refused to execute inline script because it violates the following Content Security Policy directive: "script-src 'self'"\. Either the 'unsafe-inline' keyword, a hash \('sha256-([A-Za-z0-9+/]+={0,2})'\), or a nonce \('nonce-\.\.\.'\) is required to enable inline execution\.\s*$/;

/** sha256 (base64) of every inline script in the HTML that carries both Cloudflare signatures. */
export function cloudflareInjectedHashes(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    const text = m[1];
    if (CF_SIGNATURES.every((s) => text.includes(s))) out.push(createHash('sha256').update(text, 'utf8').digest('base64'));
  }
  return out;
}

/** 'expected-cloudflare-bot-detection' or 'error'. */
export function classifyConsoleError(text, documentUrl, cfHashes) {
  let host = '';
  try { host = new URL(documentUrl).host; } catch { return 'error'; }
  if (host !== CF_EXCEPTION_HOST) return 'error';
  const m = REFUSAL.exec(String(text).trim() + '\n');
  if (!m) return 'error';
  return cfHashes.has(m[1]) ? 'expected-cloudflare-bot-detection' : 'error';
}
