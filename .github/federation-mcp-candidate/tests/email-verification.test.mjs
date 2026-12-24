// FIAM-03: email verification, expiring single-use links, resend abuse
// limits, enumeration resistance, verified-email recovery, email changes and
// legacy username-account migration. All tests use the in-memory TestEmailSender
// and a fake clock; no real email is sent and no real token is written to logs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { AccountsLogic } from '../src/accounts.mjs';
import { TestEmailSender, FetchEmailSender, buildEmailSender, signWebhook, EMAIL_VERIFICATION_TTL_MS, EMAIL_RESET_TTL_MS, normalizeEmail } from '../src/email.mjs';
import { passwordHash, nowIso } from '../src/policy.mjs';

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

function setup(overrides = {}) {
  let now = 1_700_000_000_000; // fixed, mid-hour so minute/hour windows are predictable
  let n = 0;
  const mail = new TestEmailSender();
  const store = new AccountsLogic(makeStorage(), {
    clock: () => now,
    uuid: () => `id-${String(++n).padStart(4, '0')}`,
    iterations: 100000,
    ttlMs: 12 * 3600000,
    emailSender: mail,
    emailBaseUrl: overrides.emailBaseUrl ?? 'https://mail.example.test',
  });
  const account = (username) => {
    const row = store.sql.exec('SELECT id, username, email, email_verified_at, deleted_at FROM accounts_v1 WHERE username = ?', username).toArray()[0];
    return row ? { ...row } : null;
  };
  const tokenRows = () => store.sql.exec('SELECT * FROM email_tokens_v1').toArray().map((r) => ({ ...r }));
  const link = (message, prefix) => {
    const m = new URL(message.url).hash.match(new RegExp(`^#${prefix}=(.+)$`));
    assert.ok(m, `expected a #${prefix} link in the test message`);
    return decodeURIComponent(m[1]);
  };
  return {
    store, mail, account, tokenRows,
    advance(ms) { now += ms; },
    register(username, password, email, ip = '203.0.113.7') {
      return store.register({ username, password, email }, ip);
    },
    login(username, password) { return store.login({ username, password }); },
    resend(emailArg, ip = '203.0.113.7') { return store.resendVerification({ email: typeof emailArg === 'string' ? emailArg : emailArg.email }, ip); },
    resendVerification(emailArg, ip = '203.0.113.7') { return store.resendVerification({ email: typeof emailArg === 'string' ? emailArg : emailArg.email }, ip); },
    forgotPassword(emailArg, ip = '203.0.113.7') { return store.forgotPassword({ email: typeof emailArg === 'string' ? emailArg : emailArg.email }, ip); },
    verifyLatest(email) {
      const message = mail.latest(email);
      assert.ok(message, 'expected a verification message');
      return store.verifyEmail({ token: link(message, 'verify-email') });
    },
    resetLatest(email, password = 'brand-new-password-9') {
      const message = mail.latest(email);
      assert.ok(message, 'expected a reset message');
      return store.resetPassword({ token: link(message, 'reset-password'), newPassword: password });
    },
    changeLatest(email) {
      const message = mail.latest(email);
      assert.ok(message, 'expected an email-change message');
      return store.confirmEmailChange({ token: link(message, 'confirm-email') });
    },
    tokenFor(prefix, email) {
      const message = mail.latest(email);
      assert.ok(message, 'expected a message');
      return link(message, prefix);
    },
  };
}

const OLD = 'old-password-1';
const NEW = 'new-password-2';

test('registration requires a usable email; unverified accounts cannot sign in', async () => {
  const s = setup();
  await assert.rejects(() => s.register('no-email-user', 'a-strong-password-1', ''), (e) => e.code === 'invalid_email');
  await assert.rejects(() => s.register('bad-email-user', 'a-strong-password-1', 'not an email'), (e) => e.code === 'invalid_email');
  await assert.rejects(() => s.register('bad-email-user', 'a-strong-password-1', 'a@b'), (e) => e.code === 'invalid_email');

  const result = await s.register('new-user', 'a-strong-password-1', 'New.User@Example.Test');
  assert.equal(result.status, 'pending_verification');
  assert.equal(s.mail.size, 1);
  const row = s.account('new-user');
  assert.equal(row.email, 'new.user@example.test');
  assert.equal(row.email_verified_at, null);
  await assert.rejects(() => s.login('new-user', 'a-strong-password-1'), (e) => e.code === 'email_not_verified' && e.status === 403);
  // A wrong password must not be reported as "unverified".
  await assert.rejects(() => s.login('new-user', 'wrong-password'), (e) => e.code === 'invalid_credentials');
  assert.equal(s.account('new-user').id, row.id);
});

test('verification link confirms once, preserves the account and allows sign-in', async () => {
  const s = setup();
  const email = 'preserve@example.test';
  await s.register('preserve-user', OLD, email);
  const before = s.account('preserve-user');
  const verified = await s.verifyLatest(email);
  assert.equal(verified.verified, true);
  const after = s.account('preserve-user');
  assert.equal(after.id, before.id);
  assert.ok(after.email_verified_at);
  assert.equal(after.email, email);
  const session = await s.login('preserve-user', OLD);
  assert.ok(session.token);
  const me = await s.store.me(session.token);
  assert.equal(me.email.status, 'verified');
  assert.equal(me.email.masked, 'p***@example.test');
  assert.ok(!JSON.stringify(me).includes(email));
  // Replaying the same link fails.
  await assert.rejects(() => s.store.verifyEmail({ token: s.tokenFor('verify-email', email) }), (e) => e.code === 'token_invalid');
});

test('verification links expire and are single-use', async () => {
  const s = setup();
  const email = 'expiry@example.test';
  await s.register('expiry-user', OLD, email);
  s.advance(EMAIL_VERIFICATION_TTL_MS + 1);
  await assert.rejects(() => s.verifyLatest(email), (e) => e.code === 'token_invalid');
  assert.equal(s.account('expiry-user').email_verified_at, null);
  // A fresh link after expiry still works.
  s.advance(61 * 1000);
  await s.resend(email, '203.0.113.7');
  await s.verifyLatest(email);
  assert.ok(s.account('expiry-user').email_verified_at);
});

test('verification and reset links are purpose-bound', async () => {
  const s = setup();
  await s.register('purpose-user', OLD, 'purpose@example.test');
  const verifyToken = s.tokenFor('verify-email', 'purpose@example.test');
  // A verification link cannot reset the password, and the account stays unverified.
  await assert.rejects(() => s.store.resetPassword({ token: verifyToken, newPassword: NEW }), (e) => e.code === 'token_invalid');
  assert.equal(s.account('purpose-user').email_verified_at, null);
  await s.verifyLatest('purpose@example.test');
  s.advance(61 * 1000);
  await s.forgotPassword({ email: 'purpose@example.test' }, '203.0.113.7');
  const resetToken = s.tokenFor('reset-password', 'purpose@example.test');
  // A reset link cannot verify the email.
  await assert.rejects(() => s.store.verifyEmail({ token: resetToken }), (e) => e.code === 'token_invalid');
  assert.ok(s.account('purpose-user').email_verified_at);
});

test('password recovery resets the password, revokes sessions and recovery keys', async () => {
  const s = setup();
  const email = 'recover@example.test';
  await s.register('recover-user', OLD, email);
  await s.verifyLatest(email);
  const a = await s.login('recover-user', OLD);
  const b = await s.login('recover-user', OLD);
  const accountId = s.account('recover-user').id;
  const { recoveryKey } = await s.store.enrollRecoveryKey(a.token, { password: OLD });
  s.advance(61 * 1000);
  const result = await s.forgotPassword({ email }, '203.0.113.7');
  assert.equal(result.status, 'pending_reset');
  const reset = await s.resetLatest(email, NEW);
  assert.equal(reset.reset, true);
  assert.equal(reset.reauthenticationRequired, true);
  assert.ok(!('token' in reset));
  // No session was minted by the reset.
  await assert.rejects(() => s.store.authorize(a.token), (e) => e.code === 'token_revoked');
  await assert.rejects(() => s.store.authorize(b.token), (e) => e.code === 'token_revoked');
  await assert.rejects(() => s.login('recover-user', OLD), (e) => e.code === 'invalid_credentials');
  const fresh = await s.login('recover-user', NEW);
  assert.ok(fresh.token);
  assert.equal(s.account('recover-user').id, accountId);
  // The recovery key was consumed/invalidated by the credential reset.
  await assert.rejects(() => s.store.recoverPassword({ recoveryKey, newPassword: 'another-password-3' }), (e) => e.code === 'invalid_recovery_key');
});

test('reset links expire and do not change the password', async () => {
  const s = setup();
  const email = 'expired-reset@example.test';
  await s.register('expired-reset', OLD, email);
  await s.verifyLatest(email);
  s.advance(61 * 1000);
  await s.forgotPassword({ email }, '203.0.113.7');
  const token = s.tokenFor('reset-password', email);
  s.advance(EMAIL_RESET_TTL_MS + 1);
  await assert.rejects(() => s.store.resetPassword({ token, newPassword: NEW }), (e) => e.code === 'token_invalid');
  assert.ok((await s.login('expired-reset', OLD)).token);
  await assert.rejects(() => s.login('expired-reset', NEW), (e) => e.code === 'invalid_credentials');
});

test('concurrent resets cannot both succeed', async () => {
  const s = setup();
  const email = 'concurrent-reset@example.test';
  await s.register('concurrent-reset', OLD, email);
  await s.verifyLatest(email);
  s.advance(61 * 1000);
  await s.forgotPassword({ email }, '203.0.113.7');
  const token = s.tokenFor('reset-password', email);
  const results = await Promise.allSettled([
    s.store.resetPassword({ token, newPassword: 'first-reset-password-1' }),
    s.store.resetPassword({ token, newPassword: 'second-reset-password-2' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter((r) => r.status === 'rejected').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'token_invalid');
  await assert.rejects(() => s.store.resetPassword({ token, newPassword: 'third-reset-password-3' }), (e) => e.code === 'token_invalid');
  // Exactly one password won; the other token use did not half-apply.
  const ok = await s.login('concurrent-reset', 'first-reset-password-1').catch(() => null);
  const ok2 = await s.login('concurrent-reset', 'second-reset-password-2').catch(() => null);
  assert.ok(ok || ok2);
  assert.ok(!ok || !ok2);
});

test('unknown and unverified emails get no reset link; responses are identical', async () => {
  const s = setup();
  await s.register('known-recovery', OLD, 'known-recovery@example.test');
  await s.verifyLatest('known-recovery@example.test');
  const before = s.mail.size;
  const unknown = await s.forgotPassword({ email: 'nobody-here@example.test' }, '198.51.100.1');
  s.advance(61 * 1000);
  const known = await s.forgotPassword({ email: 'known-recovery@example.test' }, '198.51.100.2');
  assert.deepEqual(unknown, known);
  assert.equal(s.mail.size, before + 1);
  // Unverified accounts cannot start a password reset.
  await s.register('unverified-recovery', OLD, 'unverified-recovery@example.test');
  const beforeUnverified = s.mail.size;
  const unverified = await s.forgotPassword({ email: 'unverified-recovery@example.test' }, '198.51.100.3');
  assert.deepEqual(unverified, known);
  assert.equal(s.mail.size, beforeUnverified);
});

test('duplicate email is prevented and registration responses are indistinguishable', async () => {
  const s = setup();
  const first = await s.register('first-user', 'first-password-1', 'duplicate@example.test');
  const second = await s.register('second-user', 'second-password-2', 'duplicate@example.test');
  assert.deepEqual(second, first);
  const rows = s.store.sql.exec("SELECT id, username FROM accounts_v1 WHERE email = ?", 'duplicate@example.test').toArray();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].username, 'first-user');
  // The second person's credentials do not create or unlock an account.
  await assert.rejects(() => s.login('second-user', 'second-password-2'), (e) => e.code === 'invalid_credentials');
  // The first account is unaffected and still recoverable through its own link.
  await s.verifyLatest('duplicate@example.test');
  const session = await s.login('first-user', 'first-password-1');
  assert.ok(session.token);
  // A genuinely new address returns the same public response shape.
  const fresh = await s.register('third-user', 'third-password-3', 'fresh-address@example.test', '198.51.100.9');
  assert.deepEqual(fresh, first);
});

test('enumeration responses are indistinguishable for resend and forgot', async () => {
  const s = setup();
  await s.register('enum-unverified', OLD, 'enum-unverified@example.test');
  const before = s.mail.size;
  const unknownResend = await s.resendVerification({ email: 'nobody-resend@example.test' }, '203.0.113.20');
  s.advance(61 * 1000);
  const knownResend = await s.resendVerification({ email: 'enum-unverified@example.test' }, '203.0.113.21');
  assert.deepEqual(unknownResend, knownResend);
  assert.equal(s.mail.size, before + 1);
  s.advance(61 * 1000);
  await s.register('enum-known', OLD, 'enum-known@example.test');
  await s.verifyLatest('enum-known@example.test');
  s.advance(61 * 1000);
  const unknownForgot = await s.forgotPassword({ email: 'nobody-forgot@example.test' }, '203.0.113.22');
  s.advance(61 * 1000);
  const knownForgot = await s.forgotPassword({ email: 'enum-known@example.test' }, '203.0.113.23');
  assert.deepEqual(unknownForgot, knownForgot);
});

test('email change requires a session and current password, confirms the new address, and revokes sessions', async () => {
  const s = setup();
  const email = 'change-me@example.test';
  await s.register('change-user', OLD, email);
  await s.verifyLatest(email);
  const a = await s.login('change-user', OLD);
  const b = await s.login('change-user', OLD);
  const { recoveryKey } = await s.store.enrollRecoveryKey(a.token, { password: OLD });

  await assert.rejects(
    () => s.store.requestEmailChange(a.token, { email: 'new-address@example.test', password: 'wrong' }, '203.0.113.7'),
    (e) => e.code === 'invalid_password',
  );
  await assert.rejects(
    () => s.store.requestEmailChange('not-a-valid-token-0123456789012345678901234567890', { email: 'new-address@example.test', password: OLD }, '203.0.113.7'),
    (e) => e.code === 'invalid_token',
  );
  const before = s.mail.size;
  const pending = await s.store.requestEmailChange(a.token, { email: 'new-address@example.test', password: OLD }, '203.0.113.7');
  assert.equal(pending.status, 'pending_verification');
  assert.equal(s.mail.size, before + 1);
  // The old address is still the account email until confirmation.
  const row = s.account('change-user');
  assert.equal(row.email, email);
  assert.ok(row.email_verified_at);
  const changed = await s.changeLatest('new-address@example.test');
  assert.equal(changed.emailChanged, true);
  // Every session is revoked and the recovery key is gone.
  await assert.rejects(() => s.store.authorize(a.token), (e) => e.code === 'token_revoked');
  await assert.rejects(() => s.store.authorize(b.token), (e) => e.code === 'token_revoked');
  await assert.rejects(() => s.store.recoverPassword({ recoveryKey, newPassword: 'after-change-1' }), (e) => e.code === 'invalid_recovery_key');
  const after = s.account('change-user');
  assert.equal(after.email, 'new-address@example.test');
  assert.ok(after.email_verified_at);
  const session = await s.login('change-user', OLD);
  assert.equal(session.accountId, after.id);
  // The change link is single-use.
  await assert.rejects(() => s.store.confirmEmailChange({ token: s.tokenFor('confirm-email', 'new-address@example.test') }), (e) => e.code === 'token_invalid');
});

test('email change to an address owned by another account sends nothing and leaves that account alone', async () => {
  const s = setup();
  await s.register('owner-user', OLD, 'owned@example.test');
  await s.verifyLatest('owned@example.test');
  await s.register('target-user', OLD, 'taken@example.test');
  await s.verifyLatest('taken@example.test');
  const session = await s.login('owner-user', OLD);
  const before = s.mail.size;
  const result = await s.store.requestEmailChange(session.token, { email: 'taken@example.test', password: OLD }, '203.0.113.7');
  assert.equal(result.status, 'pending_verification');
  assert.equal(s.mail.size, before);
  const target = s.account('target-user');
  assert.equal(target.email, 'taken@example.test');
  await assert.doesNotReject(() => s.login('target-user', OLD));
});

test('legacy username accounts keep their IDs and passwords and can add an email', async () => {
  const s = setup();
  const salt = 'legacy-salt-value-0000000000';
  const hash = await passwordHash(OLD, salt, 100000);
  s.store.sql.exec(`INSERT INTO accounts_v1(id, username, password_hash, salt, iterations, created_at, email, email_verified_at)
    VALUES(?,?,?,?,?,?,NULL,NULL)`, 'legacy-id-1', 'legacy-user', hash, salt, 100000, nowIso(1_700_000_000_000));
  const session = await s.login('legacy-user', OLD);
  assert.equal(session.accountId, 'legacy-id-1');
  const me = await s.store.me(session.token);
  assert.equal(me.email.status, 'not_set');
  assert.equal(me.email.masked, null);
  // Add and verify an email without changing the password or account ID.
  const pending = await s.store.requestEmailChange(session.token, { email: 'legacy-new@example.test', password: OLD }, '203.0.113.7');
  assert.equal(pending.status, 'pending_verification');
  await s.changeLatest('legacy-new@example.test');
  const after = s.account('legacy-user');
  assert.equal(after.id, 'legacy-id-1');
  assert.equal(after.email, 'legacy-new@example.test');
  assert.ok(after.email_verified_at);
  const fresh = await s.login('legacy-user', OLD);
  assert.ok(fresh.token);
  assert.equal(s.account('legacy-user').id, 'legacy-id-1');
  // Recovery works after the email is verified.
  s.advance(61 * 1000);
  await s.forgotPassword({ email: 'legacy-new@example.test' }, '203.0.113.7');
  await s.resetLatest('legacy-new@example.test', NEW);
  assert.ok((await s.login('legacy-user', NEW)).token);
});

test('no raw email or token leaks in responses, me, or the token table', async () => {
  const s = setup();
  const email = 'leak-check@example.test';
  await s.register('leak-user', OLD, email);
  const token = s.tokenFor('verify-email', email);
  const verify = JSON.stringify(await s.store.verifyEmail({ token }));
  assert.ok(!verify.includes(token) && !verify.includes(email));
  const session = await s.login('leak-user', OLD);
  const me = JSON.stringify(await s.store.me(session.token));
  assert.ok(!me.includes(email) && !me.includes(token));
  s.advance(61 * 1000);
  const reset = await s.store.forgotPassword({ email }, '203.0.113.7');
  const resetJson = JSON.stringify(reset);
  assert.ok(!resetJson.includes(token) && !resetJson.includes(email));
  const rows = s.tokenRows();
  // Retention removes the consumed verification link; the pending reset
  // remains hashed and usable. Verify the raw value of each issued link.
  assert.equal(rows.length, 1);
  assert.equal(rows[0].purpose, 'reset_password');
  const resetToken = s.tokenFor('reset-password', email);
  for (const row of rows) {
    assert.match(row.token_hash, /^[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify(row).includes(token));
    assert.ok(!JSON.stringify(row).includes(resetToken));
    assert.equal(row.target_email, email);
  }
  await assert.rejects(() => s.store.verifyEmail({ token }), (e) => e.code === 'token_invalid');
  // The account row holds the normalized address (required to send mail), but
  // never a token; the token table never holds a raw token.
  const accountJson = JSON.stringify(s.account('leak-user'));
  assert.ok(!accountJson.includes(token));
  await assert.rejects(() => s.store.verifyEmail({ token: 'X'.repeat(43) }), (e) => e.code === 'token_invalid');
});

test('resend invalidates the previous link and is rate limited per address', async () => {
  const s = setup();
  const email = 'resend-limit@example.test';
  await s.register('resend-user', OLD, email);
  const first = s.tokenFor('verify-email', email);
  s.advance(61 * 1000);
  const before = s.mail.size;
  const result = await s.resendVerification({ email }, '203.0.113.7');
  assert.deepEqual(result, { status: 'pending_verification', message: 'If that address can receive a verification email, a new link has been sent. If you have not yet confirmed the one-time message from our mail provider, Cloudflare, confirm it first and then resend.' });
  assert.equal(s.mail.size, before + 1);
  // The old link was replaced by the resend.
  await assert.rejects(() => s.store.verifyEmail({ token: first }), (e) => e.code === 'token_invalid');
  await s.verifyLatest(email);
  assert.ok(s.account('resend-user').email_verified_at);

  // Six sends in one hour for a fresh address: the fifth resend is the cap.
  const s2 = setup();
  const email2 = 'resend-cap@example.test';
  await s2.register('cap-user', OLD, email2, '198.51.100.50');
  let sent = s2.mail.size;
  for (let i = 0; i < 4; i++) {
    s2.advance(61 * 1000);
    await s2.resendVerification({ email: email2 }, '198.51.100.50');
    sent = s2.mail.size;
  }
  const countAfterFour = sent;
  s2.advance(61 * 1000);
  const blocked = await s2.resendVerification({ email: email2 }, '198.51.100.50');
  assert.equal(blocked.status, 'pending_verification');
  assert.equal(s2.mail.size, countAfterFour);
});

test('the per-source-IP email cap holds across distinct addresses', async () => {
  const s = setup();
  const ip = '203.0.113.99';
  for (let i = 0; i < 20; i++) {
    await s.register(`ip-user-${String(i).padStart(2, '0')}`, 'a-strong-password-1', `ip-user-${i}@example.test`, `198.51.100.${i + 1}`);
  }
  const before = s.mail.size;
  s.advance(61 * 1000);
  // The accounts are unverified; each resend uses the shared source IP.
  for (let i = 0; i < 20; i++) {
    await s.resendVerification({ email: `ip-user-${i}@example.test` }, ip);
  }
  const afterCap = s.mail.size;
  assert.equal(afterCap, before + 20);
  const blocked = await s.resendVerification({ email: 'ip-user-0@example.test' }, ip);
  assert.equal(blocked.status, 'pending_verification');
  assert.equal(s.mail.size, afterCap);
});

test('email change invalidates pending reset links and the old address stops recovering', async () => {
  const s = setup();
  const oldEmail = 'pending-reset@example.test';
  const newEmail = 'after-change@example.test';
  await s.register('pending-reset-user', OLD, oldEmail);
  await s.verifyLatest(oldEmail);
  const session = await s.login('pending-reset-user', OLD);
  s.advance(61 * 1000);
  await s.forgotPassword({ email: oldEmail }, '203.0.113.7');
  const resetToken = s.tokenFor('reset-password', oldEmail);
  const changed = await s.store.requestEmailChange(session.token, { email: newEmail, password: OLD }, '203.0.113.7');
  assert.equal(changed.status, 'pending_verification');
  await s.changeLatest(newEmail);
  // The reset link was bound to the old address and is now dead.
  await assert.rejects(() => s.store.resetPassword({ token: resetToken, newPassword: 'stale-reset-1' }), (e) => e.code === 'token_invalid');
  // The email change does not reset the password; the old password still works.
  assert.ok((await s.login('pending-reset-user', OLD)).token);
  // The old address is no longer verified and cannot start a reset.
  s.advance(61 * 1000);
  const beforeOld = s.mail.size;
  const oldForgot = await s.forgotPassword({ email: oldEmail }, '203.0.113.7');
  assert.equal(s.mail.size, beforeOld);
  assert.deepEqual(oldForgot, await s.forgotPassword({ email: 'nobody-old@example.test' }, '198.51.100.4'));
  // The new address still recovers.
  s.advance(61 * 1000);
  await s.forgotPassword({ email: newEmail }, '203.0.113.7');
  await s.resetLatest(newEmail, NEW);
  assert.ok((await s.login('pending-reset-user', NEW)).token);
});

test('malformed and unknown tokens fail without account side effects', async () => {
  const s = setup();
  await s.register('malformed-user', OLD, 'malformed@example.test');
  await s.verifyLatest('malformed@example.test');
  const before = s.account('malformed-user');
  await assert.rejects(() => s.store.verifyEmail({ token: 'short' }), (e) => e.code === 'invalid_token');
  await assert.rejects(() => s.store.resetPassword({ token: 'short', newPassword: NEW }), (e) => e.code === 'invalid_token');
  await assert.rejects(() => s.store.confirmEmailChange({ token: 'short' }), (e) => e.code === 'invalid_token');
  await assert.rejects(() => s.store.verifyEmail({ token: 'A'.repeat(43) }), (e) => e.code === 'token_invalid');
  const after = s.account('malformed-user');
  assert.equal(after.id, before.id);
  assert.equal(after.email_verified_at, before.email_verified_at);
  assert.ok((await s.login('malformed-user', OLD)).token);
});

test('email normalization is case-insensitive and rejects unusable addresses', async () => {
  const s = setup();
  await s.register('case-user', OLD, 'MiXeD@Example.Test');
  await s.verifyLatest('mixed@example.test');
  assert.equal(s.account('case-user').email, 'mixed@example.test');
  // A different casing of the same address is a duplicate, not a new account.
  const dup = await s.register('case-user-2', OLD, 'mixed@EXAMPLE.test');
  assert.equal(dup.status, 'pending_verification');
  assert.equal(s.store.sql.exec('SELECT COUNT(*) AS n FROM accounts_v1 WHERE email = ?', 'mixed@example.test').toArray()[0].n, 1);
  for (const bad of ['a b@example.test', '@example.test', 'a@', 'a@@example.test', '.a@example.test', 'a.@example.test', 'a@example', 'a@-example.test', 'a@example..test']) {
    await assert.rejects(() => s.register('valid-user-' + bad.replace(/[^a-z]/g, ''), OLD, bad), (e) => e.code === 'invalid_email');
  }
});

test('the production webhook seam is HTTPS-only, signs the exact body and fails closed without a credential', async () => {
  assert.throws(() => new FetchEmailSender({ url: 'http://example.test/email', secret: 's' }), (e) => e.code === 'email_sender_misconfigured');
  assert.throws(() => new FetchEmailSender({ url: 'https://example.test/email' }), (e) => e.code === 'email_sender_misconfigured');
  const seen = [];
  const sender = new FetchEmailSender({
    url: 'https://example.test/email',
    secret: 's3cret',
    fetchImpl: async (url, init) => { seen.push({ url, init }); return new Response('{}', { status: 202 }); },
  });
  await sender.send({ to: 'a@example.test', subject: 's', text: 't', url: 'https://mail.example.test/login#verify-email=t' });
  const body = JSON.parse(seen[0].init.body);
  assert.equal(body.to, 'a@example.test');
  assert.equal(body.text, 't');
  const timestamp = Number(seen[0].init.headers['x-aift-signature'].split('t=')[1].split(',')[0]);
  const expected = createHmac('sha256', 's3cret').update(`${timestamp}.${seen[0].init.body}`).digest('hex');
  assert.equal(seen[0].init.headers['x-aift-signature'], `t=${timestamp},v1=${expected}`);
  assert.equal(signWebhook('s', 123, 'b'), `t=123,v1=${createHmac('sha256', 's').update('123.b').digest('hex')}`);
  const misconfigured = buildEmailSender({ EMAIL_WEBHOOK_URL: 'https://example.test/email' });
  assert.equal(misconfigured.configured, false);
  await assert.rejects(() => misconfigured.send({}), (e) => e.code === 'email_sender_misconfigured');
  assert.equal(normalizeEmail('  MiXeD@Example.Test '), 'mixed@example.test');
});

test('the UXI exposes the email verification, recovery and change controls', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const html = readFileSync(join(root, 'ui/index.html'), 'utf8');
  const js = readFileSync(join(root, 'ui/app.js'), 'utf8');
  const built = readFileSync(join(root, 'src/ui-assets.mjs'), 'utf8');
  for (const id of ['email', 'verify-pending', 'verify-resend', 'recover-email-tab', 'recover-email-send', 'reset-token', 'email-change-form', 'email-state', 'email-resend']) {
    assert.ok(html.includes(`id="${id}"`), `missing #${id} in ui/index.html`);
    assert.ok(built.includes(id), `missing #${id} in the built ui-assets`);
  }
  assert.ok(js.includes("/accounts/v1/reset-password"));
  assert.ok(js.includes("/accounts/v1/confirm-email-change"));
  assert.ok(js.includes("/accounts/v1/email-change"));
  assert.ok(js.includes('verify-email='));
  assert.ok(js.includes('confirm-email='));
  // The fine print must not claim the new controls are unavailable.
  assert.ok(!html.includes('verified email and email recovery are not yet available'));
  assert.ok(!html.includes('<b>Verified email and email recovery</b><span class="state">Not yet available</span>'));
});

test('the resend verification controls are wired to the resend API', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const html = readFileSync(join(root, 'ui/index.html'), 'utf8');
  const js = readFileSync(join(root, 'ui/app.js'), 'utf8');
  // Sign-up panel: #verify-resend has a click handler that posts the pending address.
  assert.match(js, /\$\('verify-resend'\)\.addEventListener\('click', onVerifyResend\)/);
  const handler = js.slice(js.indexOf('async function onVerifyResend'), js.indexOf('let signingOut'));
  assert.ok(handler.length > 0, 'onVerifyResend is defined');
  assert.match(handler, /const email = state\.pendingEmail;/);
  assert.match(handler, /api\('\/accounts\/v1\/resend-verification', \{ method: 'POST', body: \{ email \} \}\)/);
  assert.match(handler, /btn\.disabled = true/);
  assert.match(handler, /finally \{ btn\.disabled = false; \}/);
  // Account security: the resend submit button is identified by the event submitter
  // (FormData(form) never contains the button), and it skips the password requirement.
  const change = js.slice(js.indexOf('async function onEmailChange'), js.indexOf('async function onDeleteAccount'));
  assert.match(change, /const resend = e\.submitter\?\.value === 'resend';/);
  assert.match(change, /if \(resend\) \{\s*await api\('\/accounts\/v1\/resend-verification'/);
  assert.doesNotMatch(change, /data\.get\('action'\)/);
  assert.match(html, /<button type="submit" id="email-resend" name="action" value="resend" formnovalidate /);
});

test('FormData never carries the submit button, so the submitter decides the resend path', () => {
  // Node's FormData mirrors the browser: a form's FormData has no submitter entry
  // unless one is passed explicitly, which ui/app.js does not do.
  const fd = new FormData();
  fd.append('email', 'someone@example.test');
  fd.append('password', '');
  assert.equal(fd.get('action'), null);
});

test('registration and sends fail closed when public links are not configured', async () => {
  const s = setup({ emailBaseUrl: '' });
  await assert.rejects(() => s.register('no-link-user', OLD, 'nolink@example.test'), (e) => e.code === 'email_base_url_missing' && e.status === 503);
  assert.equal(s.account('no-link-user'), null);
  assert.equal(s.mail.size, 0);
});

test('Federation sender is the default and an explicit sender remains supported', () => {
  const options = { url: 'https://example.test/email', secret: 'test-secret' };
  const expected = 'AI Freedom Trust Federation <no-reply@mail.aifreedomtrust.com>';
  assert.equal(new FetchEmailSender(options).from, expected);
  assert.equal(buildEmailSender({ EMAIL_WEBHOOK_URL: options.url, EMAIL_WEBHOOK_SECRET: options.secret }).from, expected);
  assert.equal(buildEmailSender({ EMAIL_WEBHOOK_URL: options.url, EMAIL_WEBHOOK_SECRET: options.secret, EMAIL_FROM: 'Booksmith AI <no-reply@mail.aifreedomtrust.com>' }).from, 'Booksmith AI <no-reply@mail.aifreedomtrust.com>');
});

// V62 review 6291237160: send-window rows carry a deterministic email digest
// or source network key. Rows from ended windows must not accumulate, and
// pruning must never reset a limit that is still in force.
test('ended email send windows are pruned; current windows and live limits are kept', async () => {
  const s = setup();
  const rows = () => s.store.sql.exec('SELECT key, count FROM email_send_windows_v1 ORDER BY key').toArray().map((r) => ({ ...r }));
  const kinds = () => rows().map((r) => r.key.replace(/:[0-9a-f]{64}:/, ':<email>:').replace(/:\d+$/, '')).sort();
  const email = 'prune-cap@example.test';
  const ip = '198.51.100.77';
  await s.register('prune-user', OLD, email, ip); // send 1 of 5 this hour
  for (let i = 0; i < 4; i++) {
    s.advance(61 * 1000);
    await s.resendVerification({ email }, ip);
  }
  const capped = s.mail.size;
  // Another address prunes before its own send decision; the live hourly cap
  // for the first address must survive that prune.
  s.advance(61 * 1000);
  await s.resendVerification({ email: 'other-prune@example.test' }, '192.0.2.10');
  await s.resendVerification({ email }, ip);
  assert.equal(s.mail.size, capped, 'the hourly per-address cap still holds after a prune');
  assert.ok(rows().some((r) => r.key.includes(':h:') && r.count === 5), 'current hour row kept');

  // Next hour (same UTC day at this fixed clock): every hour row of the ended
  // hour is gone; the day rows remain with their counts.
  s.advance(3600000);
  await s.resendVerification({ email: 'trigger-a@example.test' }, '192.0.2.11');
  const hourIdx = Math.floor((1_700_000_000_000 + 5 * 61000 + 3600000) / 3600000);
  assert.ok(rows().filter((r) => r.key.includes(':h:')).every((r) => r.key.endsWith(`:h:${hourIdx}`)), 'only current-hour rows remain');
  const day = rows().find((r) => r.key.includes(':d:') && r.count === 5);
  assert.ok(day, 'the first address keeps its day count across the hour boundary');

  // Next UTC day: the previous day rows are pruned as well.
  s.advance(3600000);
  await s.resendVerification({ email: 'trigger-b@example.test' }, '192.0.2.12');
  const dayIdx = Math.floor((1_700_000_000_000 + 5 * 61000 + 2 * 3600000) / 86400000);
  assert.ok(rows().filter((r) => r.key.includes(':d:')).every((r) => r.key.endsWith(`:d:${dayIdx}`)), 'only current-day rows remain');
  assert.deepEqual(kinds(), ['email:<email>:d', 'email:<email>:h', 'ip:192.0.2.12:h']);
  // And the first address can send again in the new windows.
  const before = s.mail.size;
  await s.resendVerification({ email }, ip);
  assert.equal(s.mail.size, before + 1);
});

test('reopening the store prunes ended send windows even without new sends', () => {
  const db = new DatabaseSync(':memory:');
  const storage = {
    sql: {
      exec(query, ...args) {
        const stmt = db.prepare(query);
        if (/^\s*(SELECT|PRAGMA)/i.test(query)) return { toArray: () => stmt.all(...args) };
        stmt.run(...args);
        return { toArray: () => [] };
      },
    },
    transactionSync(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
  const t0 = 1_700_000_000_000;
  const hour = Math.floor(t0 / 3600000) * 3600000;
  const day = Math.floor(t0 / 86400000) * 86400000;
  new AccountsLogic(storage, { clock: () => t0, iterations: 100000 });
  const ins = db.prepare('INSERT INTO email_send_windows_v1(key, window_start_ms, count, last_sent_ms) VALUES(?,?,?,?)');
  ins.run('email:old:h:1', hour - 3600000, 3, 0);   // ended hour
  ins.run('ip:old:h:1', hour - 7200000, 9, 0);      // ended hour
  ins.run('email:old:d:1', day - 86400000, 4, 0);   // ended day
  ins.run('email:live:h:2', hour, 5, t0);           // current hour
  ins.run('email:live:d:2', day, 7, t0);            // current day
  new AccountsLogic(storage, { clock: () => t0, iterations: 100000 });
  const left = db.prepare('SELECT key, count FROM email_send_windows_v1 ORDER BY key').all().map((r) => `${r.key}=${r.count}`);
  assert.deepEqual(left, ['email:live:d:2=7', 'email:live:h:2=5']);
});
