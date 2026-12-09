// FIAM-03 III / F3: Turnstile Siteverify. Cloudflare's documented TEST keys only
// (https://developers.cloudflare.com/turnstile/troubleshooting/testing/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { turnstileConfig, turnstilePublic, turnstileCspSources, verifyTurnstile, SITEVERIFY_URL } from '../src/turnstile.mjs';

const PASS_SECRET = '1x0000000000000000000000000000000AA';
const FAIL_SECRET = '2x0000000000000000000000000000000AA';
const SPENT_SECRET = '3x0000000000000000000000000000000AA';
const TEST_SITEKEY = '1x00000000000000000000AA';
const DUMMY = 'XXXX.DUMMY.TOKEN.XXXX';
const PROD = { TURNSTILE_SITE_KEY: '0x4AAAAAAAexample', TURNSTILE_SECRET: '0x4AAAAAAAexample-secret-value', TURNSTILE_HOSTNAMES: 'booksmith.aifreedomtrust.com,aift-mcp-gateway.aifreedomtrust.workers.dev' };
const code = (p) => p.then((v) => v, (e) => e.code);
const fakeFetch = (body, { ok = true, capture } = {}) => async (url, init) => {
  if (capture) capture.push({ url, body: Object.fromEntries(init.body) });
  return { ok, json: async () => body };
};

test('configuration states are explicit and never silently open', () => {
  assert.equal(turnstileConfig({ TURNSTILE_MODE: 'disabled' }).state, 'disabled');
  assert.equal(turnstileConfig({}).state, 'misconfigured');
  assert.equal(turnstileConfig({ TURNSTILE_SITE_KEY: 'k', TURNSTILE_MODE: 'disabled' }).state, 'misconfigured');
  assert.equal(turnstileConfig({ TURNSTILE_SECRET: 's' }).state, 'misconfigured');
  assert.equal(turnstileConfig({ ...PROD, TURNSTILE_HOSTNAMES: '' }).state, 'misconfigured');
  assert.equal(turnstileConfig({ ...PROD, TURNSTILE_MODE: 'disabled' }).state, 'misconfigured');
  assert.equal(turnstileConfig(PROD).state, 'enforced');
  // a test secret with real hostnames is refused (cannot ship test keys to production)
  assert.equal(turnstileConfig({ ...PROD, TURNSTILE_SECRET: PASS_SECRET }).state, 'misconfigured');
  assert.equal(turnstileConfig({ TURNSTILE_SITE_KEY: TEST_SITEKEY, TURNSTILE_SECRET: PASS_SECRET, TURNSTILE_HOSTNAMES: 'example.com' }).state, 'enforced');
});

test('public view and CSP never expose the secret and change only when enforced', () => {
  assert.deepEqual(turnstilePublic({ TURNSTILE_MODE: 'disabled' }), { state: 'disabled', siteKey: null });
  const pub = turnstilePublic(PROD);
  assert.deepEqual(pub, { state: 'enforced', siteKey: PROD.TURNSTILE_SITE_KEY });
  assert.ok(!JSON.stringify(pub).includes(PROD.TURNSTILE_SECRET));
  assert.equal(turnstileCspSources({ TURNSTILE_MODE: 'disabled' }), '');
  assert.equal(turnstileCspSources(PROD), ' https://challenges.cloudflare.com');
});

test('enforced: success needs success, the exact action and an allowlisted hostname', async () => {
  const cap = [];
  const ok = { success: true, action: 'login', hostname: 'booksmith.aifreedomtrust.com' };
  assert.deepEqual(await verifyTurnstile(PROD, { token: 't', action: 'login', ip: '203.0.113.5', fetchImpl: fakeFetch(ok, { capture: cap }) }), { verified: true, state: 'enforced' });
  assert.equal(cap[0].url, SITEVERIFY_URL);
  assert.equal(cap[0].body.secret, PROD.TURNSTILE_SECRET);
  assert.equal(cap[0].body.remoteip, '203.0.113.5');
  assert.match(cap[0].body.idempotency_key, /^[0-9a-f-]{36}$/);
  const bad = [
    { ...ok, success: false }, { ...ok, action: 'register' }, { ...ok, action: undefined },
    { ...ok, hostname: 'evil.example' }, { ...ok, hostname: undefined }, {},
  ];
  for (const b of bad) assert.equal(await code(verifyTurnstile(PROD, { token: 't', action: 'login', fetchImpl: fakeFetch(b) })), 'challenge_failed');
});

test('enforced: missing, oversized tokens and Siteverify outages fail closed', async () => {
  const ok = fakeFetch({ success: true, action: 'login', hostname: 'booksmith.aifreedomtrust.com' });
  for (const token of [undefined, '', 42, 'x'.repeat(2049)]) assert.equal(await code(verifyTurnstile(PROD, { token, action: 'login', fetchImpl: ok })), 'challenge_failed');
  assert.equal(await code(verifyTurnstile(PROD, { token: 't', action: 'login', fetchImpl: fakeFetch({}, { ok: false }) })), 'challenge_failed');
  assert.equal(await code(verifyTurnstile(PROD, { token: 't', action: 'login', fetchImpl: async () => { throw new Error('network'); } })), 'challenge_failed');
  assert.equal(await code(verifyTurnstile(PROD, { token: 't', action: 'login', fetchImpl: async () => ({ ok: true, json: async () => { throw new SyntaxError('html'); } }) })), 'challenge_failed');
});

test('misconfigured refuses with 503; explicitly disabled does not call Siteverify', async () => {
  let called = false;
  const f = async () => { called = true; return { ok: true, json: async () => ({ success: true }) }; };
  assert.equal(await code(verifyTurnstile({}, { token: 't', action: 'login', fetchImpl: f })), 'turnstile_unavailable');
  assert.deepEqual(await verifyTurnstile({ TURNSTILE_MODE: 'disabled' }, { token: undefined, action: 'login', fetchImpl: f }), { verified: false, state: 'disabled' });
  assert.equal(called, false);
});

// Real Siteverify calls with Cloudflare's documented test secrets.
const TEST_ENV = (secret) => ({ TURNSTILE_SITE_KEY: TEST_SITEKEY, TURNSTILE_SECRET: secret, TURNSTILE_HOSTNAMES: 'example.com' });
test('live Siteverify with Cloudflare test secrets: pass, fail and token-already-spent', async (t) => {
  try { await fetch('https://challenges.cloudflare.com/', { method: 'HEAD', signal: AbortSignal.timeout(5000) }); }
  catch { t.skip('challenges.cloudflare.com unreachable from this runner (network), not a verification result'); return; }
  assert.deepEqual(await verifyTurnstile(TEST_ENV(PASS_SECRET), { token: DUMMY, action: 'login' }), { verified: true, state: 'enforced' });
  assert.equal(await code(verifyTurnstile(TEST_ENV(FAIL_SECRET), { token: DUMMY, action: 'login' })), 'challenge_failed');
  assert.equal(await code(verifyTurnstile(TEST_ENV(SPENT_SECRET), { token: DUMMY, action: 'login' })), 'challenge_failed');
});
