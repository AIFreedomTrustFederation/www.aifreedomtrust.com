// FIAM-03 II.7: per-client limits before hashing, bounded KDF work, iteration
// cap, rollback-safe algorithm identifiers. Real SQLite (node:sqlite) storage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  AccountsLogic, LOGIN_PER_CLIENT_PER_WINDOW, RECOVER_PER_CLIENT_PER_HOUR, MAX_CONCURRENT_KDF, MAX_KDF_QUEUE,
  MAX_ITERATIONS, PASSWORD_KDF, TOKEN_HASH_ALG,
} from '../src/accounts.mjs';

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
let now = 1_700_000_000_000;
const mk = (storage = makeStorage()) => new AccountsLogic(storage, { clock: () => now, iterations: 100000 });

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
  await s.register({ username: 'alg-check', password: 'correct-horse-1' }, '203.0.113.1');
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
  await old.register({ username: 'legacy-user', password: 'legacy-pass-1' }, '203.0.113.2');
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
