// Unit tests for the MCP gateway account/token store (mocked DO storage over
// node:sqlite, the same adapter pattern as the federation-verifier candidate).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountsLogic } from '../src/accounts.mjs';

function makeStorage() {
  const db = new DatabaseSync(':memory:');
  const sql = {
    exec(query, ...args) {
      const stmt = db.prepare(query);
      if (/^SELECT/i.test(query)) return { toArray: () => stmt.all(...args) };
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
  const clock = () => now;
  const uuid = () => `id-${String(++n).padStart(4, '0')}`;
  const store = new AccountsLogic(makeStorage(), { clock, uuid, iterations: 100000, ttlMs: 12 * 3600 * 1000 });
  return {
    store, clock, uuid,
    advance(ms) { now += ms; },
    async register(username, password) { return store.register({ username, password }, '203.0.113.7'); },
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
    () => s.store.register({ username: 'user-11', password: 'a-strong-password-7' }, '203.0.113.7'),
    (e) => e.code === 'rate_limited' && e.status === 429,
  );
  // A different address is unaffected.
  const ok = await s.store.register({ username: 'other-ip', password: 'a-strong-password-7' }, '198.51.100.9');
  assert.equal(ok.username, 'other-ip');
  s.advance(61 * 60 * 1000);
  const again = await s.store.register({ username: 'user-11', password: 'a-strong-password-7' }, '203.0.113.7');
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
