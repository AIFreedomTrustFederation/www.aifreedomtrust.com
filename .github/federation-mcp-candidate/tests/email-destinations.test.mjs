// Mail v1: Cloudflare Email Routing destination addresses as the delivery gate
// for the existing sign-up / resend / reset / email-change sender path, plus the
// IPv6 /64 client keying ported from 276a9fec. Cloudflare's API is mocked; no
// real address, token or request leaves the process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AccountsLogic, clientKey } from '../src/accounts.mjs';
import { TestEmailSender, FetchEmailSender } from '../src/email.mjs';
import {
  CloudflareDestinations, VerifiedDestinationSender, buildGatedEmailSender,
  DESTINATION_ACCOUNT_LIMIT, DESTINATION_HEADROOM, DESTINATION_MAX_PENDING, DESTINATION_PENDING_TTL_MS,
} from '../src/email-destinations.mjs';

const ACCOUNT = '0123456789abcdef0123456789abcdef';
const TOKEN = 'cf-test-token-not-real-000000000000';
const T0 = 1_700_000_000_000;

// In-memory stand-in for /accounts/{id}/email/routing/addresses (list, create, delete).
function mockCloudflare({ clock = () => T0 } = {}) {
  const rows = [];
  const calls = [];
  let n = 0;
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  async function fetchImpl(url, init = {}) {
    const u = new URL(url);
    calls.push({ method: init.method, path: u.pathname, auth: init.headers?.authorization, body: init.body ?? null });
    const base = `/client/v4/accounts/${ACCOUNT}/email/routing/addresses`;
    if (init.headers?.authorization !== `Bearer ${TOKEN}`) return reply(403, { success: false, errors: [{ code: 10000 }] });
    if (init.method === 'GET' && u.pathname === base) {
      const page = Number(u.searchParams.get('page') || 1);
      const per = Number(u.searchParams.get('per_page') || 20);
      const slice = rows.slice((page - 1) * per, page * per);
      return reply(200, { success: true, result: slice, result_info: { page, per_page: per, count: slice.length, total_count: rows.length, total_pages: Math.max(1, Math.ceil(rows.length / per)) } });
    }
    if (init.method === 'POST' && u.pathname === base) {
      const { email } = JSON.parse(init.body);
      if (rows.some((r) => r.email === email)) return reply(422, { success: false, errors: [{ code: 2032, message: 'exists' }] });
      const id = (++n).toString(16).padStart(32, '0');
      const row = { id, tag: id, email, created: new Date(clock()).toISOString(), modified: new Date(clock()).toISOString(), verified: null };
      rows.push(row);
      return reply(200, { success: true, result: row });
    }
    if (init.method === 'DELETE' && u.pathname.startsWith(`${base}/`)) {
      const id = u.pathname.slice(base.length + 1);
      const i = rows.findIndex((r) => r.id === id);
      if (i < 0) return reply(404, { success: false });
      rows.splice(i, 1);
      return reply(200, { success: true, result: { id } });
    }
    return reply(404, { success: false });
  }
  return {
    rows, calls, fetchImpl,
    verify(email) { const r = rows.find((x) => x.email === email); r.verified = new Date(clock()).toISOString(); },
    seed(count, { verified = true, created = clock() } = {}) {
      for (let i = 0; i < count; i++) {
        const id = (++n).toString(16).padStart(32, '0');
        rows.push({ id, tag: id, email: `seed${n}@example.net`, created: new Date(created).toISOString(), verified: verified ? new Date(created).toISOString() : null });
      }
    },
  };
}

function gate({ clock = () => T0 } = {}) {
  const cf = mockCloudflare({ clock });
  const inner = new TestEmailSender();
  const logs = [];
  const destinations = new CloudflareDestinations({ accountId: ACCOUNT, token: TOKEN, fetchImpl: cf.fetchImpl, clock });
  const sender = new VerifiedDestinationSender({ inner, destinations, clock, log: (event, fields) => logs.push(JSON.stringify({ event, ...fields })) });
  return { cf, inner, logs, sender };
}

const msg = (to) => ({ to, subject: 'Confirm your AI Freedom Trust email', text: 'x https://booksmith.example/login#verify-email=abc', url: 'https://booksmith.example/login#verify-email=abc' });

test('an unknown address becomes a Cloudflare destination and nothing is sent until it is verified', async () => {
  const { cf, inner, sender } = gate();
  await assert.rejects(sender.send(msg('Member@Example.org')), (e) => e.code === 'email_destination_pending');
  assert.equal(cf.rows.length, 1);
  assert.equal(cf.rows[0].email, 'member@example.org');
  assert.equal(inner.size, 0);
  // A second attempt while pending does not create a duplicate or send.
  await assert.rejects(sender.send(msg('member@example.org')), (e) => e.code === 'email_destination_pending');
  assert.equal(cf.calls.filter((c) => c.method === 'POST').length, 1);
  assert.equal(inner.size, 0);
  cf.verify('member@example.org');
  await sender.send(msg('member@example.org'));
  assert.equal(inner.size, 1);
  assert.equal(inner.messages[0].to, 'member@example.org');
});

test('requests carry only the scoped bearer token and hit only the destination-address API', async () => {
  const { cf, sender } = gate();
  await assert.rejects(sender.send(msg('a@example.org')));
  for (const c of cf.calls) {
    assert.equal(c.auth, `Bearer ${TOKEN}`);
    assert.match(c.path, new RegExp(`^/client/v4/accounts/${ACCOUNT}/email/routing/addresses(/[0-9a-f]{32})?$`));
  }
});

test('lookup pages through every destination (Cloudflare caps per_page at 50)', async () => {
  const { cf, inner, sender } = gate();
  cf.seed(120);
  cf.rows.push({ id: 'f'.repeat(32), email: 'late@example.org', created: new Date(T0).toISOString(), verified: new Date(T0).toISOString() });
  await sender.send(msg('late@example.org'));
  assert.equal(inner.size, 1);
  assert.ok(cf.calls.filter((c) => c.method === 'GET').length >= 3);
});

test('no new destinations near the 200-address account limit, or with too many pending', async () => {
  const full = gate();
  full.cf.seed(DESTINATION_ACCOUNT_LIMIT - DESTINATION_HEADROOM);
  await assert.rejects(full.sender.send(msg('new@example.org')), (e) => e.code === 'email_destination_capacity');
  assert.equal(full.cf.calls.filter((c) => c.method === 'POST').length, 0);

  const busy = gate();
  busy.cf.seed(DESTINATION_MAX_PENDING, { verified: false });
  await assert.rejects(busy.sender.send(msg('new@example.org')), (e) => e.code === 'email_destination_busy');
  assert.equal(busy.cf.calls.filter((c) => c.method === 'POST').length, 0);
});

test('stale unconfirmed shared destinations are retained and still count against capacity', async () => {
  let now = T0;
  const g = gate({ clock: () => now });
  g.cf.seed(DESTINATION_MAX_PENDING, { verified: false, created: T0 });
  now = T0 + DESTINATION_PENDING_TTL_MS + 1000;
  await assert.rejects(g.sender.send(msg('fresh@example.org')), (e) => e.code === 'email_destination_busy');
  assert.equal(g.cf.rows.length, DESTINATION_MAX_PENDING);
  assert.equal(g.cf.calls.filter(c => c.method === 'DELETE' || c.method === 'POST').length, 0);
});

test('addresses Cloudflare cannot store (over 90 characters) are refused without an API write', async () => {
  const { cf, sender } = gate();
  const long = `${'a'.repeat(64)}@${'b'.repeat(30)}.org`;
  await assert.rejects(sender.send(msg(long)), (e) => e.code === 'email_destination_unsupported');
  assert.equal(cf.calls.length, 0);
});

test('forget never deletes a pre-existing provider destination', async () => {
  const { cf, sender } = gate();
  cf.seed(1); const email = cf.rows[0].email;
  assert.equal(await sender.forget(email), false);
  assert.equal(cf.rows.length, 1);
  assert.equal(cf.calls.filter(c => c.method === 'DELETE').length, 0);
  assert.equal(await sender.forget('nobody@example.org'), false);
  const broken = new VerifiedDestinationSender({ inner: new TestEmailSender(), destinations: new CloudflareDestinations({ accountId: ACCOUNT, token: TOKEN, fetchImpl: async () => { throw new Error('network'); } }), log: () => {} });
  assert.equal(await broken.forget(email), false);
});

test('logs never contain an address, the API token or a link', async () => {
  const { cf, logs, sender } = gate();
  await assert.rejects(sender.send(msg('secret.person@example.org')));
  cf.verify('secret.person@example.org');
  await sender.send(msg('secret.person@example.org'));
  await sender.forget('secret.person@example.org');
  assert.ok(logs.length >= 2);
  for (const line of logs) {
    assert.doesNotMatch(line, /secret\.person|example\.org|@/);
    assert.ok(!line.includes(TOKEN));
    assert.doesNotMatch(line, /https?:/);
  }
});

test('the gate is opt-in and fails closed when requested but not configured', () => {
  const webhook = { EMAIL_WEBHOOK_URL: 'https://aift-mail.example.workers.dev/v1/send', EMAIL_WEBHOOK_SECRET: 's'.repeat(64) };
  assert.ok(buildGatedEmailSender(webhook) instanceof FetchEmailSender);
  const gated = buildGatedEmailSender({ ...webhook, EMAIL_DESTINATION_GATE: 'cloudflare', CF_EMAIL_ACCOUNT_ID: ACCOUNT, CF_EMAIL_DESTINATIONS_TOKEN: TOKEN });
  assert.ok(gated instanceof VerifiedDestinationSender);
  assert.equal(gated.configured, true);
  for (const missing of [{ CF_EMAIL_ACCOUNT_ID: '' }, { CF_EMAIL_DESTINATIONS_TOKEN: '' }, { CF_EMAIL_ACCOUNT_ID: 'not-an-id' }]) {
    const s = buildGatedEmailSender({ ...webhook, EMAIL_DESTINATION_GATE: 'cloudflare', CF_EMAIL_ACCOUNT_ID: ACCOUNT, CF_EMAIL_DESTINATIONS_TOKEN: TOKEN, ...missing });
    assert.equal(s.configured, false);
  }
  // No webhook: the gate cannot make delivery appear configured.
  assert.equal(buildGatedEmailSender({ EMAIL_DESTINATION_GATE: 'cloudflare', CF_EMAIL_ACCOUNT_ID: ACCOUNT, CF_EMAIL_DESTINATIONS_TOKEN: TOKEN }).configured, false);
});

// ---- Integration with the existing AccountsLogic sign-up path ----

function makeStorage() {
  const db = new DatabaseSync(':memory:');
  return {
    sql: { exec(query, ...args) { const s = db.prepare(query); if (/^\s*(SELECT|PRAGMA)/i.test(query)) return { toArray: () => s.all(...args) }; s.run(...args); return { toArray: () => [] }; } },
    transactionSync(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
}

function accounts() {
  let now = T0;
  const clock = () => now;
  const g = gate({ clock });
  let n = 0;
  const store = new AccountsLogic(makeStorage(), { clock, uuid: () => `id-${++n}`, iterations: 100000, emailSender: g.sender, emailBaseUrl: 'https://booksmith.example' });
  return { ...g, store, advance(ms) { now += ms; } };
}
const tokenFrom = (m, prefix) => decodeURIComponent(new URL(m.url).hash.match(new RegExp(`^#${prefix}=(.+)$`))[1]);

test('sign-up -> Cloudflare confirmation -> resend -> our link -> verified -> account deletion retains shared destination', async () => {
  const a = accounts();
  const errors = [];
  const origError = console.error; console.error = (...x) => errors.push(JSON.stringify(x));
  try {
    const r = await a.store.register({ username: 'founder', password: 'correct horse battery staple', email: 'Founder@Example.org' }, '2001:db8:1:2::10');
    assert.equal(r.status, 'pending_verification');
    assert.equal(a.cf.rows.length, 1);            // Cloudflare sends its own confirmation
    assert.equal(a.inner.size, 0);                // nothing of ours yet
    await assert.rejects(a.store.login({ username: 'founder', password: 'correct horse battery staple' }));
    // Resend before confirming with Cloudflare: still nothing sent, same generic answer.
    a.advance(61_000);
    const again = await a.store.resendVerification({ email: 'founder@example.org' }, '2001:db8:1:2::10');
    assert.equal(again.status, 'pending_verification');
    assert.equal(a.inner.size, 0);
    // Member confirms the Cloudflare message, then resends.
    a.cf.verify('founder@example.org');
    a.advance(61_000);
    await a.store.resendVerification({ email: 'founder@example.org' }, '2001:db8:1:2::10');
    assert.equal(a.inner.size, 1);
    const sent = a.inner.messages[0];
    assert.equal(sent.to, 'founder@example.org');
    assert.match(sent.text, /^https:\/\/booksmith\.example\/login#verify-email=/m);
    await a.store.verifyEmail({ token: tokenFrom(sent, 'verify-email') });
    const s = await a.store.login({ username: 'founder', password: 'correct horse battery staple' });
    assert.ok(s.token);
    await a.store.delete(s.token, { password: 'correct horse battery staple' });
    assert.equal(a.cf.rows.length, 1);
    assert.equal(a.cf.calls.filter(c => c.method === 'DELETE').length, 0);
  } finally { console.error = origError; }
  for (const line of errors) assert.doesNotMatch(line, /founder@|example\.org/i);
});

test('confirming an email change retains provider destinations without exclusive ownership', async () => {
  const a = accounts();
  await a.store.register({ username: 'mem1', password: 'correct horse battery staple', email: 'old@example.org' }, '198.51.100.4');
  a.cf.verify('old@example.org');
  a.advance(61_000);
  await a.store.resendVerification({ email: 'old@example.org' }, '198.51.100.4');
  await a.store.verifyEmail({ token: tokenFrom(a.inner.latest('old@example.org'), 'verify-email') });
  const s = await a.store.login({ username: 'mem1', password: 'correct horse battery staple' });
  await a.store.requestEmailChange(s.token, { email: 'new@example.org', password: 'correct horse battery staple' }, '198.51.100.4');
  assert.ok(a.cf.rows.some((r) => r.email === 'new@example.org'));
  a.cf.verify('new@example.org');
  a.advance(61_000);
  await a.store.requestEmailChange(s.token, { email: 'new@example.org', password: 'correct horse battery staple' }, '198.51.100.4');
  await a.store.confirmEmailChange({ token: tokenFrom(a.inner.latest('new@example.org'), 'confirm-email') });
  assert.deepEqual(a.cf.rows.map((r) => r.email), ['old@example.org', 'new@example.org']);
  assert.equal(a.cf.calls.filter(c => c.method === 'DELETE').length, 0);
});

test('per-client limits key IPv6 on the /64 (ported from 276a9fec): rotating inside one /64 shares one budget', async () => {
  assert.equal(clientKey('2001:db8:1:2::1'), clientKey('2001:0DB8:0001:0002:ffff:ffff:ffff:ffff'));
  assert.notEqual(clientKey('2001:db8:1:2::1'), clientKey('2001:db8:1:3::1'));
  assert.equal(clientKey('::ffff:198.51.100.7'), '198.51.100.7');
  assert.equal(clientKey('garbage'), 'unknown');
  const a = accounts();
  let refused = 0;
  for (let i = 1; i <= 12; i++) {
    try {
      await a.store.register({ username: `user${i}`, password: 'correct horse battery staple', email: `u${i}@example.org` }, `2001:db8:aa:bb::${i.toString(16)}`);
    } catch (e) { if (e.code === 'rate_limited') refused++; else throw e; }
  }
  assert.ok(refused >= 2, `expected the /64 registration cap to refuse rotations, refused=${refused}`);
  // Cloudflare destinations were only created for registrations that passed the caps.
  assert.ok(a.cf.rows.length <= 10);
});
