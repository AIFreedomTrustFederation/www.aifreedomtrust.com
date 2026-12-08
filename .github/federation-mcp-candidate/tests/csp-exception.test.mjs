// The single authorized browser-test exception (owner t89u, #82) must match
// only Cloudflare's injected bot-detection inline script on the custom domain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cloudflareInjectedHashes, classifyConsoleError, CF_EXCEPTION_HOST } from '../e2e/csp-exception.mjs';

const CF = "(function(){window.__CF$cv$params={r:'a66d',t:'MTc5'};var a=document.createElement('script');a.src='/cdn-cgi/challenge-platform/scripts/jsd/main.js';})();";
const OTHER = "window.evil=1;";
const sha = (t) => createHash('sha256').update(t, 'utf8').digest('base64');
const html = `<html><head><script type="module" src="/app.js"></script></head><body><script>${CF}</script><script>${OTHER}</script></body></html>`;
const refusal = (h) => `Refused to execute inline script because it violates the following Content Security Policy directive: "script-src 'self'". Either the 'unsafe-inline' keyword, a hash ('sha256-${h}'), or a nonce ('nonce-...') is required to enable inline execution.\n`;
const URL_OK = `https://${CF_EXCEPTION_HOST}/`;

test('only inline scripts with both Cloudflare signatures are hashed', () => {
  assert.deepEqual(cloudflareInjectedHashes(html), [sha(CF)]);
  assert.deepEqual(cloudflareInjectedHashes(`<script>window.__CF$cv$params={}</script>`), []);
  assert.deepEqual(cloudflareInjectedHashes(`<script src="/cdn-cgi/challenge-platform/x.js">window.__CF$cv$params</script>`), []);
});

test('the Cloudflare injection on the custom domain is the expected warning', () => {
  const hashes = new Set(cloudflareInjectedHashes(html));
  assert.equal(classifyConsoleError(refusal(sha(CF)), URL_OK, hashes), 'expected-cloudflare-bot-detection');
});

test('everything else still fails', () => {
  const hashes = new Set(cloudflareInjectedHashes(html));
  // another inline script (not Cloudflare's) on the same host
  assert.equal(classifyConsoleError(refusal(sha(OTHER)), URL_OK, hashes), 'error');
  // the same Cloudflare hash on any other host, including workers.dev
  assert.equal(classifyConsoleError(refusal(sha(CF)), 'https://aift-mcp-gateway.aifreedomtrust.workers.dev/', hashes), 'error');
  assert.equal(classifyConsoleError(refusal(sha(CF)), 'https://evil.booksmith.aifreedomtrust.com/', hashes), 'error');
  assert.equal(classifyConsoleError(refusal(sha(CF)), 'not a url', hashes), 'error');
  // a different directive or an external script refusal (e.g. the Web Analytics beacon)
  assert.equal(classifyConsoleError(refusal(sha(CF)).replace("script-src 'self'", "script-src 'self' 'unsafe-eval'"), URL_OK, hashes), 'error');
  assert.equal(classifyConsoleError(`Refused to load the script 'https://static.cloudflareinsights.com/beacon.min.js' because it violates the following Content Security Policy directive: "script-src 'self'".`, URL_OK, hashes), 'error');
  // ordinary JS errors
  assert.equal(classifyConsoleError('TypeError: x is undefined', URL_OK, hashes), 'error');
  // no hashes seen in this run -> nothing is excused
  assert.equal(classifyConsoleError(refusal(sha(CF)), URL_OK, new Set()), 'error');
});
