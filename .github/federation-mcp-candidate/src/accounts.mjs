// Account and token store for the Federation MCP gateway (aift-mcp/0.1).
// Pure logic over a SQLite-backed storage ({ sql: { exec(...).toArray() },
// transactionSync(fn) } — the Durable Object in index.js supplies exactly this
// interface; unit tests supply the same shape over node:sqlite).
//
// Rules:
// * One store object per deployment (idFromName('accounts:v1')).
// * Passwords never stored: PBKDF2-HMAC-SHA256(hash, salt) with >= 100k iters.
// * Bearer tokens are 256-bit random values; only their SHA-256 hash is
//   stored, with audience, scopes, expiry and revocation timestamps.
// * Audience is validated on every authorize() — a token minted for another
//   service/audience never works here.
// * Failed logins lock the account name for a bounded window.
// * Registration is rate-limited per source IP per hour.
import {
  PolicyError, errBody, sha256Hex, passwordHash, randomToken, constantTimeEqual,
  validateUsername, validatePassword, nowIso, AUDIENCE, DEFAULT_SCOPES, TOKEN_TTL_MS,
  DEFAULT_ITERATIONS, MIN_ITERATIONS, isHex64,
} from './policy.mjs';

export const MAX_LOGIN_FAILURES = 8;
export const LOCKOUT_MS = 15 * 60 * 1000;
export const REGISTER_PER_IP_PER_HOUR = 10;

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS accounts_v1 (
    id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
    salt TEXT NOT NULL, iterations INTEGER NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS tokens_v1 (
    token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, audience TEXT NOT NULL,
    scopes TEXT NOT NULL, created_at TEXT NOT NULL, expires_ms INTEGER NOT NULL,
    revoked_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS tokens_v1_account ON tokens_v1(account_id)`,
  `CREATE TABLE IF NOT EXISTS login_failures_v1 (
    username TEXT PRIMARY KEY, fails INTEGER NOT NULL, locked_until_ms INTEGER NOT NULL DEFAULT 0,
    updated_ms INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS register_windows_v1 (
    window TEXT PRIMARY KEY, n INTEGER NOT NULL)`,
];

export class AccountsLogic {
  constructor(storage, { clock = Date.now, uuid = () => crypto.randomUUID(), iterations = DEFAULT_ITERATIONS, ttlMs = TOKEN_TTL_MS } = {}) {
    this.storage = storage;
    this.sql = storage.sql;
    this.clock = clock;
    this.uuid = uuid;
    this.iterations = Math.max(MIN_ITERATIONS, Number(iterations) | 0);
    this.ttlMs = Number(ttlMs) || TOKEN_TTL_MS;
    for (const stmt of SCHEMA_STATEMENTS) this.sql.exec(stmt);
  }

  _account(username) {
    return this.sql.exec('SELECT id, username, password_hash, salt, iterations, created_at, deleted_at FROM accounts_v1 WHERE username = ?', username).toArray()[0] ?? null;
  }

  _registerWindow(ip) {
    const hour = Math.floor(this.clock() / 3600000);
    return `ip:${String(ip).slice(0, 64)}:${hour}`;
  }

  _checkRegistrationRate(ip) {
    const w = this._registerWindow(ip);
    const row = this.sql.exec('SELECT n FROM register_windows_v1 WHERE window = ?', w).toArray()[0];
    return !row || row.n < REGISTER_PER_IP_PER_HOUR;
  }

  _bumpRegistrationRate(ip) {
    const w = this._registerWindow(ip);
    this.sql.exec('INSERT INTO register_windows_v1(window, n) VALUES(?, 1) ON CONFLICT(window) DO UPDATE SET n = n + 1', w);
  }

  async register({ username, password }, ip = 'unknown') {
    validateUsername(username);
    validatePassword(password);
    if (!this._checkRegistrationRate(ip)) {
      throw new PolicyError(429, 'rate_limited', 'too many accounts created from this address; try again later');
    }
    if (this._account(username)) {
      throw new PolicyError(409, 'username_taken', 'that username is already registered');
    }
    const id = this.uuid();
    const salt = randomToken(16);
    const hash = await passwordHash(password, salt, this.iterations);
    const created = nowIso(this.clock());
    this._bumpRegistrationRate(ip);
    this.sql.exec('INSERT INTO accounts_v1(id, username, password_hash, salt, iterations, created_at) VALUES(?,?,?,?,?,?)',
      id, username, hash, salt, this.iterations, created);
    return { accountId: id, username, createdAt: created };
  }

  async login({ username, password }) {
    if (typeof username !== 'string' || typeof password !== 'string') {
      throw new PolicyError(400, 'invalid_credentials', 'username and password are required');
    }
    const now = this.clock();
    const lock = this.sql.exec('SELECT fails, locked_until_ms FROM login_failures_v1 WHERE username = ?', username).toArray()[0];
    if (lock && lock.locked_until_ms > now) {
      throw new PolicyError(429, 'rate_limited', 'too many failed attempts; this account name is locked for a few minutes');
    }
    const account = this._account(username);
    if (account?.deleted_at) {
      this.sql.exec('INSERT INTO login_failures_v1(username, fails, locked_until_ms, updated_ms) VALUES(?,1,0,?) ON CONFLICT(username) DO UPDATE SET fails = fails + 1, updated_ms = excluded.updated_ms', username, now);
      throw new PolicyError(401, 'invalid_credentials', 'username or password is incorrect');
    }
    let ok = false;
    if (account) {
      const candidate = await passwordHash(password, account.salt, account.iterations);
      ok = constantTimeEqual(candidate, account.password_hash);
    } else {
      // Burn comparable CPU so login timing does not reveal account existence.
      await passwordHash(password, randomToken(16), this.iterations);
    }
    if (!ok) {
      const fails = (lock?.fails ?? 0) + 1;
      const locked = fails >= MAX_LOGIN_FAILURES ? now + LOCKOUT_MS : 0;
      this.sql.exec('INSERT INTO login_failures_v1(username, fails, locked_until_ms, updated_ms) VALUES(?,?,?,?) ON CONFLICT(username) DO UPDATE SET fails = excluded.fails, locked_until_ms = excluded.locked_until_ms, updated_ms = excluded.updated_ms',
        username, fails, locked, now);
      throw new PolicyError(401, 'invalid_credentials', 'username or password is incorrect');
    }
    this.sql.exec('DELETE FROM login_failures_v1 WHERE username = ?', username);
    const token = randomToken(32);
    const tokenHash = await sha256Hex(token);
    const expiresMs = now + this.ttlMs;
    this.sql.exec('INSERT INTO tokens_v1(token_hash, account_id, audience, scopes, created_at, expires_ms) VALUES(?,?,?,?,?,?)',
      tokenHash, account.id, AUDIENCE, JSON.stringify([...DEFAULT_SCOPES]), nowIso(now), expiresMs);
    return {
      token, tokenKind: 'bearer', audience: AUDIENCE, scopes: [...DEFAULT_SCOPES],
      accountId: account.id, username: account.username, expiresAt: nowIso(expiresMs),
    };
  }

  // Validate a bearer token. Returns { accountId, username, scopes } or throws
  // a PolicyError with a distinct code: invalid_token | token_expired |
  // token_revoked | invalid_audience | account_deleted.
  async authorize(bearer) {
    if (typeof bearer !== 'string' || !/^[A-Za-z0-9_-]{32,86}$/.test(bearer)) {
      throw new PolicyError(401, 'invalid_token', 'a valid bearer token is required');
    }
    const tokenHash = await sha256Hex(bearer);
    if (!isHex64(tokenHash)) throw new PolicyError(401, 'invalid_token', 'a valid bearer token is required');
    const row = this.sql.exec(
      'SELECT t.account_id, t.audience, t.scopes, t.expires_ms, t.revoked_at, a.username, a.deleted_at, a.salt, a.password_hash, a.iterations FROM tokens_v1 t JOIN accounts_v1 a ON a.id = t.account_id WHERE t.token_hash = ?',
      tokenHash).toArray()[0];
    if (!row) throw new PolicyError(401, 'invalid_token', 'unknown or malformed token');
    if (row.audience !== AUDIENCE) throw new PolicyError(401, 'invalid_audience', 'token was issued for a different audience');
    if (row.expires_ms <= this.clock()) throw new PolicyError(401, 'token_expired', 'this token has expired; sign in again');
    if (row.deleted_at) throw new PolicyError(401, 'account_deleted', 'this account no longer exists');
    if (row.revoked_at) throw new PolicyError(401, 'token_revoked', 'this token has been revoked; sign in again');
    let scopes;
    try { scopes = JSON.parse(row.scopes); } catch { scopes = []; }
    if (!Array.isArray(scopes) || scopes.some((s) => typeof s !== 'string')) {
      throw new PolicyError(401, 'invalid_token', 'token has invalid scopes');
    }
    return { accountId: row.account_id, username: row.username, scopes };
  }

  async logout(bearer) {
    const auth = await this.authorize(bearer);
    const tokenHash = await sha256Hex(bearer);
    this.sql.exec('UPDATE tokens_v1 SET revoked_at = ? WHERE token_hash = ?', nowIso(this.clock()), tokenHash);
    return { revoked: true, accountId: auth.accountId };
  }

  async me(bearer) {
    const auth = await this.authorize(bearer);
    const account = this.sql.exec('SELECT username, created_at FROM accounts_v1 WHERE id = ?', auth.accountId).toArray()[0];
    return { accountId: auth.accountId, username: account?.username ?? auth.username, createdAt: account?.created_at ?? null, scopes: auth.scopes };
  }

  // Permanently delete the account (password re-confirmation required). The
  // caller (index.js) is responsible for purging the author's workspace DO;
  // this method revokes every token for the account.
  async delete(bearer, { password }) {
    const auth = await this.authorize(bearer);
    if (typeof password !== 'string') throw new PolicyError(400, 'invalid_password', 'password confirmation is required to delete the account');
    const account = this.sql.exec('SELECT password_hash, salt, iterations FROM accounts_v1 WHERE id = ?', auth.accountId).toArray()[0];
    if (!account) throw new PolicyError(404, 'not_found', 'account not found');
    const candidate = await passwordHash(password, account.salt, account.iterations);
    if (!constantTimeEqual(candidate, account.password_hash)) {
      throw new PolicyError(401, 'invalid_password', 'password does not match');
    }
    const deletedAt = nowIso(this.clock());
    this.sql.exec("UPDATE accounts_v1 SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL", deletedAt, auth.accountId);
    this.sql.exec("UPDATE tokens_v1 SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL", deletedAt, auth.accountId);
    return { deleted: true, accountId: auth.accountId, deletedAt };
  }
}

export function bearerFrom(request) {
  const h = request.headers.get('authorization');
  if (typeof h !== 'string') return null;
  const m = h.match(/^Bearer ([A-Za-z0-9_-]{32,86})$/);
  return m ? m[1] : null;
}

export { errBody };
