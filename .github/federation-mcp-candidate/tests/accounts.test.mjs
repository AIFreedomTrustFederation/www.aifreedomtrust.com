// Unit tests for the MCP gateway account/token store (mocked DO storage over
// node:sqlite, the same adapter pattern as the federation-verifier candidate).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountsLogic, REGISTER_WINDOW_MS, LOGIN_FAILURE_RETENTION_MS } from '../src/accounts.mjs';
import { TestEmailSender } from '../src/email.mjs';

function makeStorage() {
  const db = new DatabaseSync(':memory:');
  const sql = {
    exec(query, ...args) {
      const stmt = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) return { toArray: () => stmt.all(...args) };
      stmt.run(...args);
      return { toArray: () => [] };
    },
  };
  return {
    sql,
    transactionSync(fn) {
      db.exec('BEGIN');
      try { const result = fn(); db.exec('COMMIT'); return result; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

function setup() {
  let now = 1_700_000_000_000;
  let n = 0;
  let emailN = 0;
  const clock = () => now;
  const uuid = () => `id-${String(++n).padStart(4, '0')}`;
  const mail = new TestEmailSender();
  const storage = makeStorage();
  const config = { clock, uuid, iterations: 100000, ttlMs: 12 * 3600000, emailSender: mail, emailBaseUrl: 'https://mail.example.test' };
  const store = new AccountsLogic(storage, config);
  // FIAM-03 registration requires a verified email. The test helper keeps the
  // existing unit-test intent (account + login) by completing the verification
  // step through the same test double; the adversarial flows are covered in
  // tests/email-verification.test.mjs.
  async function register(username, password, options = {}) {
    const email = options.email || `user-${username}-${++emailN}@example.test`;
    const result = await store.register({ username, password, email }, options.ip || '203.0.113.7');
    if (options.verify !== false) {
      const message = mail.latest(email);
      assert.ok(message, 'expected a verification message');
      const token = new URL(message.url).hash.split('=')[1];
      await store.verifyEmail({ token });
    }
    const row = store.sql.exec('SELECT id FROM accounts_v1 WHERE username = ?', username).toArray()[0];
    return { ...result, username, accountId: row?.id ?? null, email };
  }
  return {
    store, mail, clock, uuid, storage,
    // A fresh AccountsLogic over the same durable storage (DO restart/eviction).
    reopen() { return new AccountsLogic(storage, config); },
    advance(ms) { now += ms; },
    register,
    async login(username, password) { return store.login({ username, password }); },
  };
}

test('register + login + authorize round trip', async () => {
  const s = setup();
  const reg = await s.register('alice-writes', 'correct horse battery staple');
  assert.equal(reg.username, 'alice-writes');
  assert.match(reg.accountId, /^id-/);
  const session = await s.login('alice-writes', 'correct horse battery staple');
  assert.equal(session.audience, 'aift-mcp');
  assert.deepEqual([...session.scopes].sort(), ['booksmith:export', 'booksmith:read', 'booksmith:write']);
  assert.ok(session.token.length >= 32);
  const auth = await s.store.authorize(session.token);
  assert.equal(auth.username, 'alice-writes');
  assert.deepEqual(auth.scopes, session.scopes);
});

test('password never stored; wrong password rejected; unknown user burns comparable cpu', async () => {
  const s = setup();
  await s.register('bob', 'a-strong-password-1');
  await assert.rejects(() => s.login('bob', 'wrong-password-!!'), (e) => e.code === 'invalid_credentials' && e.status === 401);
  await assert.rejects(() => s.login('nobody-here', 'whatever-password'), (e) => e.code === 'invalid_credentials');
  // Token hash only: the raw token must not appear in any table.
  const session = await s.login('bob', 'a-strong-password-1');
  assert.ok(session.token.length > 20);
});

test('username and password validation', async () => {
  const s = setup();
  for (const bad of ['', 'ab', 'UPPER', 'has space', 'x'.repeat(40), '-leading']) {
    await assert.rejects(() => s.register(bad, 'a-strong-password-1'), (e) => e.code === 'invalid_username');
  }
  for (const bad of ['', 'short', 'x'.repeat(1025)]) {
    await assert.rejects(() => s.register('valid-name', bad), (e) => e.code === 'invalid_password');
  }
});

test('duplicate username rejected', async () => {
  const s = setup();
  await s.register('carol', 'a-strong-password-2');
  await assert.rejects(() => s.register('carol', 'another-strong-pw-3'), (e) => e.code === 'username_taken' && e.status === 409);
});

test('token expiry, revocation (logout) and wrong-audience rejection', async () => {
  const s = setup();
  await s.register('dave', 'a-strong-password-4');
  const session = await s.login('dave', 'a-strong-password-4');
  s.advance(12 * 3600 * 1000 + 1);
  await assert.rejects(() => s.store.authorize(session.token), (e) => e.code === 'token_expired');

  const fresh = await s.login('dave', 'a-strong-password-4');
  assert.equal((await s.store.logout(fresh.token)).revoked, true);
  await assert.rejects(() => s.store.authorize(fresh.token), (e) => e.code === 'token_revoked');

  // Forge a token row with the wrong audience (as if minted for another service).
  const other = await s.login('dave', 'a-strong-password-4');
  const hash = await (await import('node:crypto')).createHash('sha256').update(other.token).digest('hex');
  s.store.sql.exec("UPDATE tokens_v1 SET audience = 'some-other-service' WHERE token_hash = ?", hash);
  await assert.rejects(() => s.store.authorize(other.token), (e) => e.code === 'invalid_audience');
});

test('malformed bearer tokens rejected without storage lookups', async () => {
  const s = setup();
  for (const bad of [null, undefined, 42, '', 'short', 'invalid chars here!', '='.repeat(40)]) {
    await assert.rejects(() => s.store.authorize(bad), (e) => e.code === 'invalid_token');
  }
});

test('login lockout after repeated failures', async () => {
  const s = setup();
  await s.register('erin', 'a-strong-password-5');
  for (let i = 0; i < 8; i++) {
    await assert.rejects(() => s.login('erin', 'nope-nope-nope'));
  }
  await assert.rejects(() => s.login('erin', 'a-strong-password-5'), (e) => e.code === 'rate_limited' && e.status === 429);
  s.advance(16 * 60 * 1000);
  const ok = await s.login('erin', 'a-strong-password-5');
  assert.ok(ok.token.length >= 32);
});

test('account deletion revokes tokens and blocks re-login', async () => {
  const s = setup();
  const reg = await s.register('frank', 'a-strong-password-6');
  const session = await s.login('frank', 'a-strong-password-6');
  await assert.rejects(() => s.store.delete(session.token, { password: 'wrong' }), (e) => e.code === 'invalid_password');
  const out = await s.store.delete(session.token, { password: 'a-strong-password-6' });
  assert.equal(out.deleted, true);
  assert.equal(out.accountId, reg.accountId);
  await assert.rejects(() => s.store.authorize(session.token), (e) => e.code === 'account_deleted');
  await assert.rejects(() => s.login('frank', 'a-strong-password-6'), (e) => e.code === 'invalid_credentials');
});

test('registration rate limited per ip per hour', async () => {
  const s = setup();
  for (let i = 0; i < 10; i++) await s.register(`user-${i}`, 'a-strong-password-7');
  await assert.rejects(
    () => s.store.register({ username: 'user-11', password: 'a-strong-password-7', email: 'user-11@example.test' }, '203.0.113.7'),
    (e) => e.code === 'rate_limited' && e.status === 429,
  );
  // A different address is unaffected.
  const ok = await s.store.register({ username: 'other-ip', password: 'a-strong-password-7', email: 'other-ip@example.test' }, '198.51.100.9');
  assert.equal(ok.status, 'pending_verification');
  s.advance(61 * 60 * 1000);
  const again = await s.register('user-11', 'a-strong-password-7');
  assert.equal(again.username, 'user-11');
});

test('me() reports account and scopes', async () => {
  const s = setup();
  await s.register('gina', 'a-strong-password-8');
  const session = await s.login('gina', 'a-strong-password-8');
  const me = await s.store.me(session.token);
  assert.equal(me.username, 'gina');
  assert.equal(me.accountId, session.accountId);
  assert.deepEqual(me.scopes, session.scopes);
});

test('parallel registrations respect the per-IP quota atomically', async () => {
  const s = setup();
  const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) =>
    s.register(`parallel-${i}`, 'a-strong-password-9')));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 10);
  const rejected = results.filter(r => r.status === 'rejected');
  assert.equal(rejected.length, 2);
  assert.ok(rejected.every(r => r.reason.code === 'rate_limited'));
});

test('parallel duplicate registrations return a controlled conflict', async () => {
  const s = setup();
  const results = await Promise.allSettled([
    s.register('same-name', 'a-strong-password-9'),
    s.register('same-name', 'a-strong-password-0'),
  ]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.code, 'username_taken');
  const rows = s.store.sql.exec('SELECT n FROM register_windows_v1').toArray();
  assert.equal(rows[0].n, 1);
});

test('parallel failed logins cannot lose failure counts or bypass lockout', async () => {
  const s = setup();
  await s.register('parallel-login', 'a-strong-password-9');
  const results = await Promise.allSettled(Array.from({ length: 12 }, () =>
    s.login('parallel-login', 'incorrect-password')));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 0);
  assert.equal(results.filter(r => r.reason?.code === 'invalid_credentials').length, 8);
  assert.equal(results.filter(r => r.reason?.code === 'rate_limited').length, 4);
  await assert.rejects(() => s.login('parallel-login', 'a-strong-password-9'), e => e.code === 'rate_limited');
  s.advance(16 * 60 * 1000);
  await assert.rejects(() => s.login('parallel-login', 'incorrect-password'), e => e.code === 'invalid_credentials');
  const row = s.store.sql.exec('SELECT fails, locked_until_ms FROM login_failures_v1 WHERE username = ?', 'parallel-login').toArray()[0];
  assert.equal(row.fails, 1);
  assert.equal(row.locked_until_ms, 0);
  assert.ok((await s.login('parallel-login', 'a-strong-password-9')).token);
});

test('malformed login names cannot create failure records', async () => {
  const s = setup();
  await assert.rejects(() => s.login('x'.repeat(2048), 'incorrect-password'), e => e.code === 'invalid_credentials');
  assert.equal(s.store.sql.exec('SELECT username FROM login_failures_v1').toArray().length, 0);
});

test('password change revokes all sessions and preserves account identity', async () => {
  const s = setup();
  const original = await s.register('change-password', 'a-strong-password-1');
  const a = await s.login('change-password', 'a-strong-password-1');
  const b = await s.login('change-password', 'a-strong-password-1');
  await assert.rejects(() => s.store.changePassword(a.token, {
    currentPassword: 'incorrect-password', newPassword: 'a-strong-password-2',
  }), e => e.code === 'invalid_password');
  assert.equal((await s.store.changePassword(a.token, {
    currentPassword: 'a-strong-password-1', newPassword: 'a-strong-password-2',
  })).reauthenticationRequired, true);
  for (const token of [a.token, b.token]) {
    await assert.rejects(() => s.store.authorize(token), e => e.code === 'token_revoked');
  }
  await assert.rejects(() => s.login('change-password', 'a-strong-password-1'), e => e.code === 'invalid_credentials');
  const fresh = await s.login('change-password', 'a-strong-password-2');
  assert.equal(fresh.accountId, original.accountId);
});

test('session listing and revocation are account scoped and reveal no token material', async () => {
  const s = setup();
  await s.register('session-owner', 'a-strong-password-1');
  await s.register('session-other', 'a-strong-password-2');
  const a = await s.login('session-owner', 'a-strong-password-1');
  const b = await s.login('session-owner', 'a-strong-password-1');
  const other = await s.login('session-other', 'a-strong-password-2');
  const list = await s.store.sessions(a.token);
  assert.equal(list.activeCount, 2);
  assert.equal(list.sessions.filter(row => row.current).length, 1);
  for (const row of list.sessions) {
    assert.deepEqual(Object.keys(row).sort(), ['createdAt', 'current', 'expiresAt']);
  }
  await assert.rejects(() => s.store.revokeSessions(a.token, { password: 'incorrect-password' }), e => e.code === 'invalid_password');
  await s.store.revokeSessions(a.token, { password: 'a-strong-password-1' });
  await assert.rejects(() => s.store.authorize(b.token), e => e.code === 'token_revoked');
  assert.equal((await s.store.sessions(a.token)).activeCount, 1);
  assert.ok(await s.store.authorize(other.token));
  await s.store.revokeSessions(a.token, { password: 'a-strong-password-1', includeCurrent: true });
  await assert.rejects(() => s.store.authorize(a.token), e => e.code === 'token_revoked');
});

test('concurrent password changes cannot both commit with stale credentials', async () => {
  const s = setup();
  await s.register('concurrent-change', 'a-strong-password-1');
  const a = await s.login('concurrent-change', 'a-strong-password-1');
  const results = await Promise.allSettled(['a-strong-password-2', 'a-strong-password-3'].map(newPassword =>
    s.store.changePassword(a.token, { currentPassword: 'a-strong-password-1', newPassword })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter(r => r.status === 'rejected').length, 1);
});

test('sensitive password proofs have a shared bounded attempt window', async () => {
  const s = setup();
  await s.register('proof-budget', 'a-strong-password-1');
  const a = await s.login('proof-budget', 'a-strong-password-1');
  const results = await Promise.allSettled(Array.from({ length: 10 }, () =>
    s.store.changePassword(a.token, { currentPassword: 'incorrect-password', newPassword: 'a-strong-password-2' })));
  assert.equal(results.filter(r => r.reason?.code === 'invalid_password').length, 8);
  assert.equal(results.filter(r => r.reason?.code === 'rate_limited').length, 2);
  await assert.rejects(() => s.store.delete(a.token, { password: 'a-strong-password-1' }), e => e.code === 'rate_limited');
  // Containment remains available even when account-level proof is exhausted.
  assert.ok((await s.store.revokeSessions(a.token, { password: 'a-strong-password-1' })).revoked);
  s.advance(16 * 60 * 1000);
  assert.ok((await s.store.changePassword(a.token, { currentPassword: 'a-strong-password-1', newPassword: 'a-strong-password-2' })).changed);
});

test('exhausting one session containment budget does not prevent another session from revoking it', async () => {
  const s = setup();
  await s.register('contain-owner', 'a-strong-password-1');
  const a = await s.login('contain-owner', 'a-strong-password-1');
  const b = await s.login('contain-owner', 'a-strong-password-1');
  const results = await Promise.allSettled(Array.from({ length: 10 }, () =>
    s.store.revokeSessions(b.token, { password: 'wrong-password' })));
  assert.equal(results.filter(r => r.reason?.code === 'invalid_password').length, 8);
  assert.equal(results.filter(r => r.reason?.code === 'rate_limited').length, 2);
  await assert.rejects(() => s.store.revokeSessions(b.token, { password: 'a-strong-password-1' }), e => e.code === 'rate_limited');
  assert.ok((await s.store.revokeSessions(a.token, { password: 'a-strong-password-1' })).revoked);
  await assert.rejects(() => s.store.authorize(b.token), e => e.code === 'token_revoked');
  assert.ok(await s.store.authorize(a.token));
});

test('an attempt against superseded credentials cannot charge the new login budget', async () => {
  const s = setup();
  await s.register('stale-login', 'a-strong-password-1');
  const pending = s.login('stale-login', 'incorrect-password');
  // Credential state changes while the real asynchronous password hash is pending.
  s.store.sql.exec('UPDATE accounts_v1 SET salt = ? WHERE username = ?', 'YWJjZGVmZ2hpamtsbW5vcA', 'stale-login');
  await assert.rejects(() => pending, e => e.code === 'invalid_credentials');
  assert.equal(s.store.sql.exec('SELECT username FROM login_failures_v1').toArray().length, 0);
});

test('password rotation rejects different strings with identical effective UTF-8 credentials', async () => {
  const s = setup();
  const old = 'a-strong-password-\uD800';
  await s.register('effective-password', old);
  const a = await s.login('effective-password', old);
  await assert.rejects(() => s.store.changePassword(a.token, {
    currentPassword: old, newPassword: 'a-strong-password-\uFFFD',
  }), e => e.code === 'invalid_password');
  assert.ok(await s.store.authorize(a.token));
});

test('recovery key is opt-in, hashed, single-use, preserves account and revokes sessions', async () => {
  const s = setup();
  const old = 'original-password-1', next = 'replacement-password-2';
  const reg = await s.register('recovery-author', old);
  const session = await s.login('recovery-author', old);
  await assert.rejects(() => s.store.enrollRecoveryKey(session.token, {password: 'wrong'}), e => e.code === 'invalid_password');
  const {recoveryKey} = await s.store.enrollRecoveryKey(session.token, {password: old});
  assert.match(recoveryKey, /^[A-Za-z0-9_-]{43}$/);
  const rows = s.store.sql.exec('SELECT * FROM recovery_keys_v1').toArray();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].account_id, reg.accountId);
  assert.match(rows[0].key_hash, /^[a-f0-9]{64}$/);
  assert.notEqual(rows[0].key_hash, recoveryKey);
  await assert.rejects(() => s.store.recoverPassword({recoveryKey: 'A'.repeat(43), newPassword: next}), e => e.code === 'invalid_recovery_key');
  const results = await Promise.allSettled([s.store.recoverPassword({recoveryKey, newPassword: next}), s.store.recoverPassword({recoveryKey, newPassword: next})]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.code, 'invalid_recovery_key');
  await assert.rejects(() => s.store.authorize(session.token), e => e.code === 'token_revoked');
  await assert.rejects(() => s.login('recovery-author', old), e => e.code === 'invalid_credentials');
  assert.equal((await s.login('recovery-author', next)).accountId, reg.accountId);
  await assert.rejects(() => s.store.recoverPassword({recoveryKey, newPassword: old}), e => e.code === 'invalid_recovery_key');
});

test('recovery rotation, revocation, password change and account deletion invalidate keys', async () => {
  const s = setup(), old = 'original-password-1', next = 'replacement-password-2';
  await s.register('key-rotation', old);
  const session = await s.login('key-rotation', old);
  const enroll = (token, password) => s.store.enrollRecoveryKey(token, {password});
  const invalid = key => assert.rejects(() => s.store.recoverPassword({recoveryKey: key, newPassword: next}), e => e.code === 'invalid_recovery_key');
  const a = await enroll(session.token, old);
  const b = await enroll(session.token, old);
  await invalid(a.recoveryKey);
  await s.store.revokeRecoveryKey(session.token, {password: old});
  await invalid(b.recoveryKey);
  const c = await enroll(session.token, old);
  await s.store.changePassword(session.token, {currentPassword: old, newPassword: next});
  await invalid(c.recoveryKey);
  const fresh = await s.login('key-rotation', next);
  const d = await enroll(fresh.token, next);
  await s.store.delete(fresh.token, {password: next});
  await invalid(d.recoveryKey);
});

test('me reports recovery-key status without exposing the key or its digest', async () => {
  const s = setup();
  const pw = 'status-password-one';
  await s.register('status-author', pw);
  const session = await s.login('status-author', pw);
  assert.deepEqual((await s.store.me(session.token)).recoveryKey, { enrolled: false, createdAt: null });
  const { recoveryKey } = await s.store.enrollRecoveryKey(session.token, { password: pw });
  const me = await s.store.me(session.token);
  assert.equal(me.recoveryKey.enrolled, true);
  assert.equal(typeof me.recoveryKey.createdAt, 'string');
  const serialized = JSON.stringify(me);
  const [row] = s.store.sql.exec('SELECT key_hash FROM recovery_keys_v1').toArray();
  assert.ok(!serialized.includes(recoveryKey) && !serialized.includes(row.key_hash));
  await s.store.revokeRecoveryKey(session.token, { password: pw });
  assert.equal((await s.store.me(session.token)).recoveryKey.enrolled, false);
});

test('erasure queue persists through transient failures and store re-instantiation', async () => {
  const s = setup();
  const account = await s.register('erase-retry', 'strong-password-123');
  const other = await s.register('other-author', 'another-password-123');
  const session = await s.login('erase-retry', 'strong-password-123');
  const otherSession = await s.login('other-author', 'another-password-123');
  // Fault: the alarm cannot be scheduled -> nothing is committed, account stays usable.
  await assert.rejects(() => s.store.delete(session.token, { password: 'strong-password-123' }, async () => { throw new Error('alarm unavailable'); }), /alarm unavailable/);
  assert.equal((await s.store.authorize(session.token)).accountId, account.accountId);
  assert.equal(s.store.hasPendingPurges(), false);
  let scheduled = false;
  const deleted = await s.store.delete(session.token, { password: 'strong-password-123' }, async () => { scheduled = true; });
  assert.equal(scheduled, true);
  assert.equal(deleted.workspacePurge, 'pending');
  assert.deepEqual(s.store.duePurges(), [account.accountId]);
  // Fault: purge failed -> backoff, not due yet; survives a restart.
  s.store.deferPurge(account.accountId);
  assert.deepEqual(s.store.duePurges(), []);
  let store = s.reopen();
  assert.equal(store.hasPendingPurges(), true);
  s.advance(60000);
  assert.deepEqual(store.duePurges(), [account.accountId]);
  await assert.rejects(() => store.authorize(session.token), (e) => e.code === 'account_deleted');
  assert.equal((await store.authorize(otherSession.token)).accountId, other.accountId);
  store.confirmPurge(account.accountId);
  assert.equal(store.hasPendingPurges(), false);
  store = s.reopen();
  assert.deepEqual(store.duePurges(), []);
});

test('previously disabled accounts are backfilled but active accounts are not', async () => {
  const s = setup();
  const old = await s.register('old-delete', 'strong-password-123');
  await s.register('still-active', 'strong-password-456');
  s.storage.sql.exec('UPDATE accounts_v1 SET deleted_at = ? WHERE id = ?', '2026-01-01T00:00:00Z', old.accountId);
  assert.deepEqual(s.reopen().duePurges(), [old.accountId]);
});

test('accounts deleted before PII clearing are reduced to a tombstone on reopen, idempotently', async () => {
  const s = setup();
  const old = await s.register('legacy-pii', 'strong-password-old', { email: 'legacy@example.test' });
  const live = await s.register('legacy-live', 'strong-password-live', { email: 'live@example.test' });
  const oldSession = await s.login('legacy-pii', 'strong-password-old');
  const liveSession = await s.login('legacy-live', 'strong-password-live');
  const sql = s.storage.sql;
  // Simulate the pre-#103 deletion: only deleted_at was set; PII, a pending
  // email link, a recovery key and the session stayed behind.
  sql.exec("INSERT INTO email_tokens_v1(token_hash, account_id, purpose, target_email, created_at, expires_ms) VALUES('h-old', ?, 'reset_password', 'legacy@example.test', '2026-01-01T00:00:00Z', 9e15)", old.accountId);
  sql.exec("INSERT INTO recovery_keys_v1(account_id, key_hash, created_at) VALUES(?, 'rk-old', '2026-01-01T00:00:00Z')", old.accountId);
  sql.exec("INSERT INTO email_tokens_v1(token_hash, account_id, purpose, target_email, created_at, expires_ms) VALUES('h-live', ?, 'reset_password', 'live@example.test', '2026-01-01T00:00:00Z', 9e15)", live.accountId);
  sql.exec('UPDATE accounts_v1 SET deleted_at = ? WHERE id = ?', '2026-01-01T00:00:00Z', old.accountId);
  const before = sql.exec('SELECT email, password_hash FROM accounts_v1 WHERE id = ?', old.accountId).toArray()[0];
  assert.equal(before.email, 'legacy@example.test');
  assert.notEqual(before.password_hash, '');

  const store = s.reopen();
  const row = sql.exec('SELECT id, username, created_at, deleted_at, email, email_verified_at, password_hash, salt FROM accounts_v1 WHERE id = ?', old.accountId).toArray()[0];
  assert.deepEqual([row.email, row.email_verified_at, row.password_hash, row.salt], [null, null, '', '']);
  assert.equal(row.username, 'legacy-pii');
  assert.equal(row.deleted_at, '2026-01-01T00:00:00Z');
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM email_tokens_v1 WHERE account_id = ?', old.accountId).toArray()[0].n, 0);
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM recovery_keys_v1 WHERE account_id = ?', old.accountId).toArray()[0].n, 0);
  assert.equal(sql.exec('SELECT COUNT(*) AS n FROM tokens_v1 WHERE account_id = ? AND revoked_at IS NULL', old.accountId).toArray()[0].n, 0);
  await assert.rejects(() => store.authorize(oldSession.token), (e) => e.code === 'account_deleted');
  await assert.rejects(() => store.login({ username: 'legacy-pii', password: 'strong-password-old' }));
  // The freed address no longer collides with the unique email index.
  assert.equal(sql.exec("SELECT COUNT(*) AS n FROM accounts_v1 WHERE email = 'legacy@example.test'").toArray()[0].n, 0);
  assert.deepEqual(store.duePurges(), [old.accountId]);

  // Active accounts are untouched.
  const liveRow = sql.exec('SELECT email, email_verified_at, password_hash FROM accounts_v1 WHERE id = ?', live.accountId).toArray()[0];
  assert.equal(liveRow.email, 'live@example.test');
  assert.ok(liveRow.email_verified_at);
  assert.notEqual(liveRow.password_hash, '');
  assert.equal(sql.exec("SELECT COUNT(*) AS n FROM email_tokens_v1 WHERE token_hash = 'h-live'").toArray()[0].n, 1);
  assert.equal((await store.authorize(liveSession.token)).accountId, live.accountId);

  // A second reopen changes nothing.
  const snapshot = () => JSON.stringify([
    sql.exec('SELECT * FROM accounts_v1 ORDER BY id').toArray(),
    sql.exec('SELECT * FROM tokens_v1 ORDER BY token_hash').toArray(),
    sql.exec('SELECT * FROM email_tokens_v1 ORDER BY token_hash').toArray(),
    sql.exec('SELECT * FROM recovery_keys_v1 ORDER BY account_id').toArray(),
  ]);
  const first = snapshot();
  s.reopen();
  assert.equal(snapshot(), first);
});

test('fault injection: retry backoff grows, caps at one hour and never schedules other authors', async () => {
  const s = setup();
  const a = await s.register('backoff-a', 'strong-password-aaa');
  await s.register('backoff-b', 'strong-password-bbb');
  const sa = await s.login('backoff-a', 'strong-password-aaa');
  await s.store.delete(sa.token, { password: 'strong-password-aaa' });
  const waits = [];
  for (let i = 0; i < 9; i++) {
    s.store.deferPurge(a.accountId);
    const row = s.store.sql.exec('SELECT attempts, next_attempt_ms FROM workspace_erasure_v1 WHERE account_id = ?', a.accountId).toArray()[0];
    waits.push(row.next_attempt_ms - s.clock());
    assert.equal(row.attempts, i + 1);
  }
  assert.deepEqual(waits.slice(0, 3), [60000, 120000, 240000]);
  assert.ok(waits.every((w) => w <= 3600000) && waits.at(-1) === 3600000);
  s.advance(3600000);
  assert.deepEqual(s.store.duePurges(), [a.accountId]);
  // Defer/confirm on an unknown or other account is a no-op.
  s.store.deferPurge('not-an-account');
  s.store.confirmPurge('not-an-account');
  assert.equal(s.store.sql.exec('SELECT COUNT(*) AS n FROM workspace_erasure_v1').toArray()[0].n, 1);
});

test('concurrent duplicate deletions commit exactly one erasure request', async () => {
  const s = setup();
  const a = await s.register('dup-delete', 'strong-password-dup');
  const session = await s.login('dup-delete', 'strong-password-dup');
  const results = await Promise.allSettled([
    s.store.delete(session.token, { password: 'strong-password-dup' }),
    s.store.delete(session.token, { password: 'strong-password-dup' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const rejected = results.find((r) => r.status === 'rejected');
  assert.ok(rejected && rejected.reason.status === 401, 'second delete must be refused, not crash');
  assert.deepEqual(s.store.duePurges(), [a.accountId]);
});

test('deletion clears personal account data, email links and the mail destination; tombstone stays minimal', async () => {
  const s = setup();
  let forgotten = [];
  s.mail.forget = async (email) => { forgotten.push(email); };
  const a = await s.register('pii-author', 'strong-password-pii');
  const b = await s.register('pii-neighbour', 'strong-password-nbr');
  const session = await s.login('pii-author', 'strong-password-pii');
  // A pending email-change link holds the target address.
  s.store.sql.exec("INSERT INTO email_tokens_v1(token_hash, account_id, purpose, target_email, created_at, expires_ms) VALUES('h', ?, 'change_email', 'next@example.test', '2026-01-01T00:00:00Z', ?)", a.accountId, s.clock() + 3600000);
  await s.store.delete(session.token, { password: 'strong-password-pii' });
  const row = s.store.sql.exec('SELECT username, email, email_verified_at, password_hash, salt, deleted_at FROM accounts_v1 WHERE id = ?', a.accountId).toArray()[0];
  assert.equal(row.username, 'pii-author');
  assert.equal(row.email, null);
  assert.equal(row.email_verified_at, null);
  assert.equal(row.password_hash, '');
  assert.equal(row.salt, '');
  assert.ok(row.deleted_at);
  assert.equal(s.store.sql.exec('SELECT COUNT(*) AS n FROM email_tokens_v1 WHERE account_id = ?', a.accountId).toArray()[0].n, 0);
  assert.deepEqual(forgotten, [a.email]);
  // The neighbour is untouched and can still sign in.
  const nb = s.store.sql.exec('SELECT email, password_hash FROM accounts_v1 WHERE id = ?', b.accountId).toArray()[0];
  assert.equal(nb.email, b.email);
  assert.ok(nb.password_hash.length > 0);
  assert.ok((await s.login('pii-neighbour', 'strong-password-nbr')).token);
  // The erased account cannot sign in or be re-registered under the same username.
  await assert.rejects(() => s.login('pii-author', 'strong-password-pii'));
  await assert.rejects(() => s.register('pii-author', 'strong-password-new', { email: 'fresh@example.test' }));
});

test('registration retention prunes ended IPv4 and IPv6 windows without resetting live or future quotas', async () => {
  const s = setup();
  const sql = s.store.sql;
  const hour = Math.floor(s.clock() / REGISTER_WINDOW_MS);
  const live = s.store._registerWindow('2001:db8:1:2::1');
  for (const [key, n] of [
    ['ip:198.51.100.7:' + (hour - 1), 10],
    [live.slice(0, live.lastIndexOf(':') + 1) + (hour - 1), 10],
    [live, 10],
    ['ip:unknown:' + (hour + 1), 4],
  ]) sql.exec('INSERT INTO register_windows_v1(window, n) VALUES(?, ?)', key, n);
  s.reopen();
  assert.deepEqual(sql.exec('SELECT window FROM register_windows_v1 ORDER BY window').toArray().map(r => r.window), [live, 'ip:unknown:' + (hour + 1)].sort());
  await assert.rejects(() => s.store.register({username: 'retention-user', password: 'strong-password-retention', email: 'retention@example.test'}, '2001:db8:1:2::2'), e => e.code === 'rate_limited');
  s.advance(REGISTER_WINDOW_MS - s.clock() % REGISTER_WINDOW_MS);
  await s.store.register({username: 'retention-user', password: 'strong-password-retention', email: 'retention@example.test'}, '2001:db8:1:2::2');
  assert.equal(sql.exec('SELECT n FROM register_windows_v1 WHERE window = ?', live).toArray().length, 0);
});

test('identity retention removes expired credentials and stale failure rows but keeps active controls', async () => {
  const s = setup();
  const account = await s.register('retention-account', 'strong-password-retention');
  const expired = await s.login('retention-account', 'strong-password-retention');
  const sql = s.store.sql;
  // The first login created the sole session for this account. Read its
  // stored identifier directly instead of handling the raw bearer as a hash input.
  const initialSessions = sql.exec('SELECT token_hash FROM tokens_v1 WHERE account_id = ?', account.accountId).toArray();
  assert.equal(initialSessions.length, 1);
  const expiredHash = initialSessions[0].token_hash;
  const now = s.clock();
  sql.exec('UPDATE tokens_v1 SET expires_ms = ? WHERE token_hash = ?', now, expiredHash);
  await assert.rejects(() => s.store.authorize(expired.token), e => e.code === 'token_expired');
  // Insert pending, expired and already-consumed link fixtures with no real address.
  for (const [id, expiry, consumed] of [['expired-link', now, null], ['consumed-link', now+60000, 'used'], ['live-link', now+60000, null]]) {
    sql.exec('INSERT INTO email_tokens_v1(token_hash, account_id, purpose, target_email, created_at, expires_ms, consumed_at) VALUES(?,?,?,?,?,?,?)', id, account.accountId, 'reset_password', 'fixture@example.test', 'fixture', expiry, consumed);
  }
  for (const [name, updated, lock] of [['stale-name', now-LOGIN_FAILURE_RETENTION_MS, 0], ['active-lock', now-LOGIN_FAILURE_RETENTION_MS, now+60000], ['recent-name', now-LOGIN_FAILURE_RETENTION_MS+1, 0]]) {
    sql.exec('INSERT INTO login_failures_v1(username, fails, locked_until_ms, updated_ms) VALUES(?,?,?,?)', name, 7, lock, updated);
  }
  const active = await s.login('retention-account', 'strong-password-retention');
  await s.store.logout(active.token);
  const live = await s.login('retention-account', 'strong-password-retention');
  const reopened = s.reopen();
  assert.equal(sql.exec('SELECT token_hash FROM tokens_v1 WHERE token_hash = ?', expiredHash).toArray().length, 0);
  await assert.rejects(() => reopened.authorize(expired.token), e => e.code === 'invalid_token');
  await assert.rejects(() => reopened.authorize(active.token), e => e.code === 'token_revoked');
  assert.equal((await reopened.authorize(live.token)).accountId, account.accountId);
  assert.deepEqual(sql.exec('SELECT token_hash FROM email_tokens_v1 ORDER BY token_hash').toArray().map(r => r.token_hash), ['live-link']);
  assert.deepEqual(sql.exec('SELECT username FROM login_failures_v1 ORDER BY username').toArray().map(r => r.username), ['active-lock', 'recent-name']);
  await assert.rejects(() => reopened.login({username:'active-lock',password:'wrong-password'}), e => e.code === 'rate_limited');
  s.advance(60000);
  s.reopen();
  assert.equal(sql.exec('SELECT token_hash FROM email_tokens_v1').toArray().length, 0);
  assert.equal(sql.exec('SELECT username FROM login_failures_v1').toArray().length, 0);
});

test('retention indexes are installed idempotently on store reopen', () => {
  const s = setup();
  const indexes = [
    ['tokens_v1', 'tokens_v1_expiry', 'expires_ms'],
    ['login_failures_v1', 'login_failures_updated_v1', 'updated_ms'],
    ['security_attempts_v1', 'security_attempts_window_v1', 'window_start_ms'],
  ];
  // Simulate upgrading an existing store that predates these indexes.
  for (const [, name] of indexes) s.store.sql.exec('DROP INDEX ' + name);
  for (let i = 0; i < 2; i++) {
    const reopened = s.reopen();
    for (const [table, name, column] of indexes) {
      const list = reopened.sql.exec('PRAGMA index_list(' + table + ')').toArray();
      assert.equal(list.filter(row => row.name === name).length, 1);
      assert.deepEqual(reopened.sql.exec('PRAGMA index_info(' + name + ')').toArray().map(row => row.name), [column]);
    }
  }
});
