// FIAM-03 II.7: per-client limits before hashing, bounded KDF work, iteration
// cap, rollback-safe algorithm identifiers. Real SQLite (node:sqlite) storage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  AccountsLogic, LOGIN_PER_CLIENT_PER_WINDOW, RECOVER_PER_CLIENT_PER_HOUR, MAX_CONCURRENT_KDF, MAX_KDF_QUEUE,
  MAX_ITERATIONS, PASSWORD_KDF, TOKEN_HASH_ALG, REGISTER_PER_IP_PER_HOUR, clientKey,
} from '../src/accounts.mjs';
import { TestEmailSender } from '../src/email.mjs';

function makeStorage(db = new DatabaseSync(':memory:')) {
  const sql = {
    exec(query, ...args) {
      const stmt = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) return { toArray: () => stmt.all(...args) };
      stmt.run(...args);
      return { toArray: () => [] };
    },
  };
  return { db, sql, transactionSync(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}
const code = (p) => p.then(() => 'ok', (e) => e.code);
// New accounts are email-gated; the test double exposes the one-time link so
// the algorithm/migration tests can verify the address before logging in.
async function verifyLatest(s, email) {
  const msg = s.emailSender.latest(email);
  if (!msg) throw new Error(`no verification message for ${email}`);
  const token = new URL(msg.url).hash.slice('#verify-email='.length);
  await s.verifyEmail({ token });
}
let now = 1_700_000_000_000;
const mk = (storage = makeStorage(), { emailSender = new TestEmailSender(), emailBaseUrl = 'https://example.test' } = {}) =>
  new AccountsLogic(storage, { clock: () => now, iterations: 100000, emailSender, emailBaseUrl });

test('login: per-client budget is taken before hashing and rotating usernames cannot bypass it', async () => {
  const s = mk();
  const results = [];
  for (let i = 0; i < LOGIN_PER_CLIENT_PER_WINDOW + 2; i++) {
    results.push(await code(s.login({ username: `nobody-${i}`, password: 'x'.repeat(12) }, '198.51.100.9')));
  }
  assert.equal(results.filter((c) => c === 'invalid_credentials').length, LOGIN_PER_CLIENT_PER_WINDOW);
  assert.deepEqual(results.slice(-2), ['rate_limited', 'rate_limited']);
  // another client is unaffected; the window resets
  assert.equal(await code(s.login({ username: 'nobody-x', password: 'x'.repeat(12) }, '198.51.100.10')), 'invalid_credentials');
  now += 15 * 60 * 1000;
  assert.equal(await code(s.login({ username: 'nobody-y', password: 'x'.repeat(12) }, '198.51.100.9')), 'invalid_credentials');
});

test('login: parallel attempts from one client cannot overshoot the budget', async () => {
  const s = mk();
  const r = await Promise.all(Array.from({ length: LOGIN_PER_CLIENT_PER_WINDOW + 10 }, (_, i) =>
    code(s.login({ username: `par-${i}`, password: 'y'.repeat(12) }, '198.51.100.20'))));
  assert.equal(r.filter((c) => c === 'rate_limited').length, 10);
});

test('recovery: per-client budget, enumeration-safe uniform errors', async () => {
  const s = mk();
  const r = [];
  for (let i = 0; i < RECOVER_PER_CLIENT_PER_HOUR + 1; i++) {
    r.push(await code(s.recoverPassword({ recoveryKey: 'A'.repeat(42) + String(i % 10), newPassword: 'new-password-123' }, '198.51.100.30')));
  }
  assert.equal(r.filter((c) => c === 'invalid_recovery_key').length, RECOVER_PER_CLIENT_PER_HOUR);
  assert.equal(r.at(-1), 'rate_limited');
  // malformed keys are rejected before counting or hashing
  assert.equal(await code(s.recoverPassword({ recoveryKey: 'short', newPassword: 'new-password-123' }, '198.51.100.30')), 'invalid_recovery_key');
});

test('KDF work is bounded: a flood beyond running + queued slots is refused quickly', async () => {
  const s = mk();
  const n = MAX_CONCURRENT_KDF + MAX_KDF_QUEUE + 3;
  const r = await Promise.all(Array.from({ length: n }, (_, i) =>
    code(s.login({ username: `flood-${i}`, password: 'z'.repeat(12) }, `192.0.2.${i % 250}`))));
  assert.equal(r.filter((c) => c === 'busy').length, 3);
  assert.equal(r.filter((c) => c === 'invalid_credentials').length, MAX_CONCURRENT_KDF + MAX_KDF_QUEUE);
  assert.equal(s.kdfInFlight, 0);
  assert.equal(s.kdfQueue.length, 0);
});

test('iteration count is capped', () => {
  assert.equal(new AccountsLogic(makeStorage(), { iterations: 50_000_000 }).iterations, MAX_ITERATIONS);
});

test('algorithm identifiers: stored on write, required on read', async () => {
  const st = makeStorage();
  const s = mk(st);
  await s.register({ username: 'alg-check', password: 'correct-horse-1', email: 'alg-check@example.test' }, '203.0.113.1');
  await verifyLatest(s, 'alg-check@example.test');
  const { token } = await s.login({ username: 'alg-check', password: 'correct-horse-1' }, '203.0.113.1');
  assert.equal(st.db.prepare('SELECT kdf FROM accounts_v1').get().kdf, PASSWORD_KDF);
  assert.equal(st.db.prepare('SELECT hash_alg FROM tokens_v1').get().hash_alg, TOKEN_HASH_ALG);
  const { recoveryKey } = await s.enrollRecoveryKey(token, { password: 'correct-horse-1' });
  assert.equal(st.db.prepare('SELECT key_alg FROM recovery_keys_v1').get().key_alg, 'sha256');
  // an unknown algorithm is never treated as the current one
  st.db.exec("UPDATE tokens_v1 SET hash_alg = 'unknown-alg'");
  assert.equal(await code(s.me(token)), 'invalid_token');
  st.db.exec("UPDATE recovery_keys_v1 SET key_alg = 'unknown-alg'");
  assert.equal(await code(s.recoverPassword({ recoveryKey, newPassword: 'another-pass-1' }, '203.0.113.1')), 'invalid_recovery_key');
  st.db.exec("UPDATE accounts_v1 SET kdf = 'unknown-kdf'");
  assert.equal(await code(s.login({ username: 'alg-check', password: 'correct-horse-1' }, '203.0.113.1')), 'invalid_credentials');
});

test('existing tables gain the identifier columns without losing accounts or sessions', async () => {
  const db = new DatabaseSync(':memory:');
  // Pre-#95 schema and data written by the currently deployed code.
  const old = mk(makeStorage(db));
  await old.register({ username: 'legacy-user', password: 'legacy-pass-1', email: 'legacy-user@example.test' }, '203.0.113.2');
  await verifyLatest(old, 'legacy-user@example.test');
  const { token } = await old.login({ username: 'legacy-user', password: 'legacy-pass-1' }, '203.0.113.2');
  const { recoveryKey } = await old.enrollRecoveryKey(token, { password: 'legacy-pass-1' });
  db.exec('ALTER TABLE accounts_v1 DROP COLUMN kdf');
  db.exec('ALTER TABLE tokens_v1 DROP COLUMN hash_alg');
  db.exec('ALTER TABLE recovery_keys_v1 DROP COLUMN key_alg');
  const upgraded = mk(makeStorage(db));
  assert.equal((await upgraded.me(token)).username, 'legacy-user');
  assert.ok((await upgraded.login({ username: 'legacy-user', password: 'legacy-pass-1' }, '203.0.113.2')).token);
  // A recovery key enrolled before the identifier column existed still works.
  const rec = await upgraded.recoverPassword({ recoveryKey, newPassword: 'legacy-pass-2' }, '203.0.113.2');
  assert.equal(rec.changed, true);
  assert.ok((await upgraded.login({ username: 'legacy-user', password: 'legacy-pass-2' }, '203.0.113.2')).token);
  mk(makeStorage(db)); // idempotent on a third start
});

// --- IPv6 /64 rotation (independent review finding, medium) ---------------

test('clientKey: IPv4 stays per-address; IPv4-mapped IPv6 collapses to the IPv4 key', () => {
  assert.equal(clientKey('198.51.100.9'), '198.51.100.9');
  assert.notEqual(clientKey('198.51.100.9'), clientKey('198.51.100.10'));
  for (const f of ['::ffff:198.51.100.9', '::FFFF:198.51.100.9', '0:0:0:0:0:ffff:c633:6409', '[::ffff:c633:6409]', '::ffff:198.51.100.9%eth0']) {
    assert.equal(clientKey(f), '198.51.100.9', f);
  }
});

test('clientKey: every spelling and address inside one /64 maps to one key; other /64s differ', () => {
  const k = clientKey('2001:db8:1:2::1');
  assert.equal(k, 'v6:2001:db8:1:2/64');
  for (const f of [
    '2001:db8:1:2:ffff:ffff:ffff:ffff', '2001:0db8:0001:0002:0000:0000:0000:0001', '2001:DB8:1:2::', '2001:db8:1:2:aaaa:bbbb:cccc:dddd',
    '2001:db8:1:2::1%eth0', '2001:db8:1:2::1%25en0', '[2001:db8:1:2::1]', '  2001:db8:1:2::1  ', '2001:db8:1:2:0:0:1.2.3.4',
  ]) assert.equal(clientKey(f), k, f);
  assert.notEqual(clientKey('2001:db8:1:3::1'), k);
  assert.notEqual(clientKey('2001:db8:2:2::1'), k);
  // compression inside the prefix
  assert.equal(clientKey('2001:db8::5:1'), 'v6:2001:db8:0:0/64');
  assert.equal(clientKey('2001:db8:0:0:9::1'), 'v6:2001:db8:0:0/64');
  assert.equal(clientKey('::1'), 'v6:0:0:0:0/64');
});

test('clientKey: invalid, missing and hostile input share one safe bucket', () => {
  for (const bad of [undefined, null, 42, {}, '', '   ', 'unknown', 'not-an-ip', '1.2.3', '1.2.3.4.5', '256.1.1.1', '01.2.3.4', '1.2.3.4/24',
    '2001:db8::1::2', '2001:db8:1:2:3:4:5:6:7', '2001:db8:1:2:3:4:5', '1:2:3:4:5:6:7:8::', 'g::1', '12345::1', '2001:db8::1%', ':::',
    '2001:db8::1.2.3', '2001:db8::999.1.1.1', 'x'.repeat(500), '2001:db8::' + 'a'.repeat(200)]) {
    assert.equal(clientKey(bad), 'unknown', String(bad).slice(0, 40));
  }
});

test('login: rotating addresses inside one IPv6 /64 cannot mint fresh budgets', async () => {
  const s = mk();
  const results = [];
  for (let i = 0; i < LOGIN_PER_CLIENT_PER_WINDOW + 3; i++) {
    const ip = `2001:db8:abcd:12:${(i + 1).toString(16)}:${((i * 7919) & 0xffff).toString(16)}::${i}`; // new address every request, same /64
    results.push(await code(s.login({ username: `rot-${i}`, password: 'x'.repeat(12) }, ip)));
  }
  assert.equal(results.filter((c) => c === 'invalid_credentials').length, LOGIN_PER_CLIENT_PER_WINDOW);
  assert.deepEqual(results.slice(-3), ['rate_limited', 'rate_limited', 'rate_limited']);
  // another /64 and an unrelated IPv4 are unaffected
  assert.equal(await code(s.login({ username: 'other-net', password: 'x'.repeat(12) }, '2001:db8:abcd:13::1')), 'invalid_credentials');
  assert.equal(await code(s.login({ username: 'v4-net', password: 'x'.repeat(12) }, '198.51.100.77')), 'invalid_credentials');
});

test('login: IPv4-mapped, zone-id and spelling variants share the IPv4 / /64 budget', async () => {
  const s = mk();
  const variants = ['203.0.113.5', '::ffff:203.0.113.5', '::ffff:cb00:7105', '0:0:0:0:0:ffff:cb00:7105%eth0', '[::FFFF:203.0.113.5]'];
  const results = [];
  for (let i = 0; i < LOGIN_PER_CLIENT_PER_WINDOW + 2; i++) {
    results.push(await code(s.login({ username: `map-${i}`, password: 'x'.repeat(12) }, variants[i % variants.length])));
  }
  assert.deepEqual(results.slice(-2), ['rate_limited', 'rate_limited']);
});

test('login: garbage client strings cannot be used to mint fresh budgets', async () => {
  const s = mk();
  const results = [];
  for (let i = 0; i < LOGIN_PER_CLIENT_PER_WINDOW + 2; i++) {
    results.push(await code(s.login({ username: `junk-${i}`, password: 'x'.repeat(12) }, `garbage-${i}`)));
  }
  assert.deepEqual(results.slice(-2), ['rate_limited', 'rate_limited']);
});

test('recovery: rotating addresses inside one IPv6 /64 share one hourly budget', async () => {
  const s = mk();
  const r = [];
  for (let i = 0; i < RECOVER_PER_CLIENT_PER_HOUR + 2; i++) {
    r.push(await code(s.recoverPassword({ recoveryKey: 'A'.repeat(42) + String(i % 10), newPassword: 'new-password-123' }, `2001:db8:77:9:${i + 1}::${i + 100}`)));
  }
  assert.equal(r.filter((c) => c === 'invalid_recovery_key').length, RECOVER_PER_CLIENT_PER_HOUR);
  assert.deepEqual(r.slice(-2), ['rate_limited', 'rate_limited']);
  assert.equal(await code(s.recoverPassword({ recoveryKey: 'B'.repeat(43), newPassword: 'new-password-123' }, '2001:db8:77:a::1')), 'invalid_recovery_key');
});

test('register: the per-address hourly budget also keys on the /64', async () => {
  const s = mk();
  const r = [];
  for (let i = 0; i < REGISTER_PER_IP_PER_HOUR + 2; i++) {
    r.push(await code(s.register({ username: `reg-user-${i}`, password: 'a-long-enough-password', email: `reg-user-${i}@example.test` }, `2001:db8:55:5:${i + 1}::${i}`)));
  }
  assert.equal(r.filter((c) => c === 'ok').length, REGISTER_PER_IP_PER_HOUR);
  assert.ok(r.slice(-2).every((c) => c !== 'ok'));
});
