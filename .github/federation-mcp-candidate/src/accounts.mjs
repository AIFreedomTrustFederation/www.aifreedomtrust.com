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
export const SECURITY_ATTEMPTS_PER_WINDOW = 8;
export const SECURITY_WINDOW_MS = 15 * 60 * 1000;
// FIAM-03 II.7: per-client limits taken atomically BEFORE any hashing, and a
// ceiling on concurrent key-derivation work in this single account store.
export const LOGIN_PER_CLIENT_PER_WINDOW = 30;
export const LOGIN_CLIENT_WINDOW_MS = 15 * 60 * 1000;
export const RECOVER_PER_CLIENT_PER_HOUR = 10;
export const MAX_CONCURRENT_KDF = 4;
export const MAX_KDF_QUEUE = 64;
export const MAX_ITERATIONS = 1000000;
// Algorithm identifiers stored beside every verifier so each can be rotated
// (e.g. a future post-quantum or memory-hard scheme) without a schema change.
// These name what is stored; they make no quantum-resistance claim.
export const PASSWORD_KDF = 'pbkdf2-sha256';
export const TOKEN_HASH_ALG = 'sha256';
export const RECOVERY_KEY_HASH_ALG = 'sha256';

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
  `CREATE TABLE IF NOT EXISTS security_attempts_v1 (
    account_id TEXT PRIMARY KEY, window_start_ms INTEGER NOT NULL, n INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS session_containment_attempts_v1 (
    token_hash TEXT PRIMARY KEY, window_start_ms INTEGER NOT NULL, n INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS session_containment_window_v1 ON session_containment_attempts_v1(window_start_ms)`,
  `CREATE TABLE IF NOT EXISTS recovery_keys_v1 (
    account_id TEXT PRIMARY KEY, key_hash TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS client_limits_v1 (
    bucket TEXT PRIMARY KEY, n INTEGER NOT NULL, expires_ms INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS client_limits_expiry_v1 ON client_limits_v1(expires_ms)`,
  // Durable, minimal erasure receipts. No manuscript text, credential or error detail.
  `CREATE TABLE IF NOT EXISTS workspace_erasure_v1 (
    account_id TEXT PRIMARY KEY, requested_at TEXT NOT NULL, state TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, next_attempt_ms INTEGER NOT NULL,
    confirmed_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS register_windows_v1 (
    window TEXT PRIMARY KEY, n INTEGER NOT NULL)`,
];

// FIAM-03 II.7 (review finding: IPv6 /64 rotation bypass). Per-client limiter
// keys must not let one network mint unlimited budgets by changing address.
//  - IPv4: per address (unchanged key form).
//  - IPv4-mapped IPv6 (::ffff:a.b.c.d): the embedded IPv4 address.
//  - Other IPv6: the /64 prefix, canonical lowercase hex, so compressed,
//    expanded, upper-case and zone-id spellings of one network share a key.
//  - Anything unparseable (or missing): one shared 'unknown' bucket, so
//    varying garbage can never create fresh budgets.
const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const HEX_GROUP_RE = /^[0-9a-f]{1,4}$/;

function parseIpv6(text) {
  // returns 8 sixteen-bit groups, or null
  let t = text;
  let tail = [];
  const lastColon = t.lastIndexOf(':');
  if (t.includes('.')) {
    const v4 = t.slice(lastColon + 1);
    if (!IPV4_RE.test(v4)) return null;
    const o = v4.split('.').map(Number);
    tail = [(o[0] << 8) | o[1], (o[2] << 8) | o[3]];
    t = t.slice(0, lastColon + 1) + '0:0'; // placeholder groups, replaced below
  }
  const halves = t.split('::');
  if (halves.length > 2) return null;
  const parse = (part) => (part === '' ? [] : part.split(':'));
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  const all = head.concat(rest);
  if (!all.every((g) => HEX_GROUP_RE.test(g))) return null;
  let groups;
  if (halves.length === 2) {
    const missing = 8 - all.length;
    if (missing < 1) return null; // '::' must stand for at least one group
    groups = head.concat(Array(missing).fill('0'), rest);
  } else {
    if (all.length !== 8) return null;
    groups = head;
  }
  const n = groups.map((g) => parseInt(g, 16));
  if (tail.length) { n[6] = tail[0]; n[7] = tail[1]; }
  return n;
}

export function clientKey(ip) {
  if (typeof ip !== 'string') return 'unknown';
  let t = ip.trim().toLowerCase();
  if (!t || t.length > 128) return 'unknown';
  if (t.startsWith('[') && t.endsWith(']')) t = t.slice(1, -1);
  if (IPV4_RE.test(t)) return t;
  if (!t.includes(':')) return 'unknown';
  const pct = t.indexOf('%');
  if (pct !== -1) {
    if (pct === t.length - 1) return 'unknown'; // empty zone id
    t = t.slice(0, pct);
  }
  const g = parseIpv6(t);
  if (!g) return 'unknown';
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  }
  return `v6:${g.slice(0, 4).map((x) => x.toString(16)).join(':')}/64`;
}

export class AccountsLogic {
  constructor(storage, { clock = Date.now, uuid = () => crypto.randomUUID(), iterations = DEFAULT_ITERATIONS, ttlMs = TOKEN_TTL_MS } = {}) {
    this.storage = storage;
    this.sql = storage.sql;
    this.clock = clock;
    this.uuid = uuid;
    this.iterations = Math.min(MAX_ITERATIONS, Math.max(MIN_ITERATIONS, Number(iterations) | 0));
    this.kdfInFlight = 0;
    this.kdfQueue = [];
    this.ttlMs = Number(ttlMs) || TOKEN_TTL_MS;
    for (const stmt of SCHEMA_STATEMENTS) this.sql.exec(stmt);
    // Old accepted deletion requests may have encountered a swallowed purge
    // failure. Retry them idempotently, never schedule an active account.
    this.sql.exec("INSERT OR IGNORE INTO workspace_erasure_v1(account_id, requested_at, state, next_attempt_ms) SELECT id, deleted_at, 'pending', 0 FROM accounts_v1 WHERE deleted_at IS NOT NULL");
    // Additive, rollback-safe columns on existing tables (constant defaults;
    // older code ignores them and its inserts receive the defaults).
    this._ensureColumn('accounts_v1', 'kdf', `TEXT NOT NULL DEFAULT '${PASSWORD_KDF}'`);
    this._ensureColumn('tokens_v1', 'hash_alg', `TEXT NOT NULL DEFAULT '${TOKEN_HASH_ALG}'`);
    this._ensureColumn('recovery_keys_v1', 'key_alg', `TEXT NOT NULL DEFAULT '${RECOVERY_KEY_HASH_ALG}'`);
  }

  _ensureColumn(table, column, decl) {
    const cols = this.sql.exec(`PRAGMA table_info(${table})`).toArray().map((c) => c.name);
    if (!cols.includes(column)) this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
  }

  // Fixed-window per-client counter. Synchronous (no await between read and
  // write), so concurrent requests in this Durable Object cannot overshoot it.
  _takeClientSlot(kind, ip, limit, windowMs) {
    const now = this.clock();
    const idx = Math.floor(now / windowMs);
    const bucket = `${kind}:${clientKey(ip)}:${idx}`;
    this.sql.exec('DELETE FROM client_limits_v1 WHERE expires_ms <= ?', now);
    const row = this.sql.exec('SELECT n FROM client_limits_v1 WHERE bucket = ?', bucket).toArray()[0];
    if (row && row.n >= limit) {
      throw new PolicyError(429, 'rate_limited', 'too many attempts from this network; try again later');
    }
    this.sql.exec('INSERT INTO client_limits_v1(bucket, n, expires_ms) VALUES(?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET n = n + 1',
      bucket, (idx + 1) * windowMs);
  }

  // Bounded key-derivation work: at most MAX_CONCURRENT_KDF hashes run at once
  // and at most MAX_KDF_QUEUE wait; beyond that a request is refused at once
  // (503 busy) instead of growing an unbounded backlog behind a flood.
  async _hash(password, salt, iterations) {
    if (this.kdfInFlight >= MAX_CONCURRENT_KDF) {
      if (this.kdfQueue.length >= MAX_KDF_QUEUE) {
        throw new PolicyError(503, 'busy', 'the sign-in service is busy; try again in a moment');
      }
      await new Promise((resolve) => this.kdfQueue.push(resolve));
    } else {
      this.kdfInFlight++;
    }
    try { return await passwordHash(password, salt, Math.min(MAX_ITERATIONS, iterations)); }
    finally {
      const next = this.kdfQueue.shift();
      if (next) next(); else this.kdfInFlight--;
    }
  }

  _account(username) {
    return this.sql.exec('SELECT id, username, password_hash, salt, iterations, created_at, deleted_at, kdf FROM accounts_v1 WHERE username = ?', username).toArray()[0] ?? null;
  }

  _registerWindow(ip) {
    const hour = Math.floor(this.clock() / 3600000);
    return `ip:${clientKey(ip)}:${hour}`;
  }

  _checkRegistrationRate(w) {
    const row = this.sql.exec('SELECT n FROM register_windows_v1 WHERE window = ?', w).toArray()[0];
    return !row || row.n < REGISTER_PER_IP_PER_HOUR;
  }

  _bumpRegistrationRate(w) {
    this.sql.exec('INSERT INTO register_windows_v1(window, n) VALUES(?, 1) ON CONFLICT(window) DO UPDATE SET n = n + 1', w);
  }

  async register({ username, password }, ip = 'unknown') {
    validateUsername(username);
    validatePassword(password);
    if (!this._checkRegistrationRate(this._registerWindow(ip))) {
      throw new PolicyError(429, 'rate_limited', 'too many accounts created from this address; try again later');
    }
    if (this._account(username)) {
      throw new PolicyError(409, 'username_taken', 'that username is already registered');
    }
    const id = this.uuid();
    const salt = randomToken(16);
    const hash = await this._hash(password, salt, this.iterations);
    const created = nowIso(this.clock());
    // Hashing yields to other requests. Re-check both admission conditions
    // and commit the account and rate counter together, without an await.
    this.storage.transactionSync(() => {
      const window = this._registerWindow(ip);
      if (!this._checkRegistrationRate(window)) {
        throw new PolicyError(429, 'rate_limited', 'too many accounts created from this address; try again later');
      }
      if (this._account(username)) {
        throw new PolicyError(409, 'username_taken', 'that username is already registered');
      }
      this.sql.exec('INSERT INTO accounts_v1(id, username, password_hash, salt, iterations, created_at, kdf) VALUES(?,?,?,?,?,?,?)',
        id, username, hash, salt, this.iterations, created, PASSWORD_KDF);
      this._bumpRegistrationRate(window);
    });
    return { accountId: id, username, createdAt: created };
  }

  async login({ username, password }, ip = 'unknown') {
    if (typeof username !== 'string' || typeof password !== 'string' || password.length > 1024) {
      throw new PolicyError(400, 'invalid_credentials', 'username and password are required');
    }
    // Reject impossible account names without creating unbounded failure rows.
    if (!/^[a-z0-9][a-z0-9-]{2,31}$/.test(username)) {
      throw new PolicyError(401, 'invalid_credentials', 'username or password is incorrect');
    }
    const readLock = () => this.sql.exec('SELECT fails, locked_until_ms FROM login_failures_v1 WHERE username = ?', username).toArray()[0];
    const lockedError = () => new PolicyError(429, 'rate_limited', 'too many failed attempts; this account name is locked for a few minutes');
    if ((readLock()?.locked_until_ms ?? 0) > this.clock()) throw lockedError();
    // Per-client budget before any hashing: rotating usernames cannot bypass it.
    this._takeClientSlot('login', ip, LOGIN_PER_CLIENT_PER_WINDOW, LOGIN_CLIENT_WINDOW_MS);
    const account = this._account(username);
    const active = account && !account.deleted_at && account.kdf === PASSWORD_KDF;
    // Unknown and deleted accounts take the same hash path as active ones.
    const candidate = await this._hash(password, active ? account.salt : randomToken(16),
      active ? account.iterations : this.iterations);
    const ok = active && constantTimeEqual(candidate, account.password_hash);
    const token = ok ? randomToken(32) : null;
    const tokenHash = ok ? await sha256Hex(token) : null;
    // Every decision after an async hash uses current account/lock state.
    // Commit failed-attempt counters before throwing, so rollback never loses them.
    const outcome = this.storage.transactionSync(() => {
      const now = this.clock();
      const lock = readLock();
      if ((lock?.locked_until_ms ?? 0) > now) return { locked: true };
      const current = this._account(username);
      const unchanged = (!current && !account) || (current && account && current.id === account.id &&
        current.deleted_at === account.deleted_at && current.password_hash === account.password_hash &&
        current.salt === account.salt && current.iterations === account.iterations);
      // An attempt against superseded credentials must not debit the new credential's budget.
      if (!unchanged) return { invalid: true };
      if (!ok) {
        const previous = lock?.locked_until_ms > 0 ? 0 : (lock?.fails ?? 0);
        const fails = previous + 1;
        const locked = fails >= MAX_LOGIN_FAILURES ? now + LOCKOUT_MS : 0;
        this.sql.exec('INSERT INTO login_failures_v1(username, fails, locked_until_ms, updated_ms) VALUES(?,?,?,?) ON CONFLICT(username) DO UPDATE SET fails = excluded.fails, locked_until_ms = excluded.locked_until_ms, updated_ms = excluded.updated_ms',
          username, fails, locked, now);
        return { invalid: true };
      }
      this.sql.exec('DELETE FROM login_failures_v1 WHERE username = ?', username);
      const expiresMs = now + this.ttlMs;
      this.sql.exec('INSERT INTO tokens_v1(token_hash, account_id, audience, scopes, created_at, expires_ms, hash_alg) VALUES(?,?,?,?,?,?,?)',
        tokenHash, current.id, AUDIENCE, JSON.stringify([...DEFAULT_SCOPES]), nowIso(now), expiresMs, TOKEN_HASH_ALG);
      return { expiresMs };
    });
    if (outcome.locked) throw lockedError();
    if (outcome.invalid) throw new PolicyError(401, 'invalid_credentials', 'username or password is incorrect');
    return {
      token, tokenKind: 'bearer', audience: AUDIENCE, scopes: [...DEFAULT_SCOPES],
      accountId: account.id, username: account.username, expiresAt: nowIso(outcome.expiresMs),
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
    return this._authorizeHash(tokenHash);
  }

  _authorizeHash(tokenHash, now = this.clock()) {
    const row = this.sql.exec(
      'SELECT t.account_id, t.audience, t.scopes, t.expires_ms, t.revoked_at, t.hash_alg, a.username, a.deleted_at, a.salt, a.password_hash, a.iterations FROM tokens_v1 t JOIN accounts_v1 a ON a.id = t.account_id WHERE t.token_hash = ?',
      tokenHash).toArray()[0];
    if (!row || row.hash_alg !== TOKEN_HASH_ALG) throw new PolicyError(401, 'invalid_token', 'unknown or malformed token');
    if (row.audience !== AUDIENCE) throw new PolicyError(401, 'invalid_audience', 'token was issued for a different audience');
    if (row.expires_ms <= now) throw new PolicyError(401, 'token_expired', 'this token has expired; sign in again');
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
    // Recovery-key status only (never the key or its digest), for the account security center.
    const recovery = this.sql.exec('SELECT created_at FROM recovery_keys_v1 WHERE account_id = ?', auth.accountId).toArray()[0];
    return { accountId: auth.accountId, username: account?.username ?? auth.username, createdAt: account?.created_at ?? null, scopes: auth.scopes,
      recoveryKey: { enrolled: !!recovery, createdAt: recovery?.created_at ?? null } };
  }

  // Account security actions require a current bearer AND current password.
  // Reserve a bounded attempt before hashing. Containment has a separate per-session
  // budget so a stolen bearer cannot lock out revocation from another session.
  // Password changes and account deletion retain the shared account-wide budget.
  async _passwordProof(bearer, password, containment = false) {
    if (typeof bearer !== 'string' || !/^[A-Za-z0-9_-]{32,86}$/.test(bearer)) {
      throw new PolicyError(401, 'invalid_token', 'a valid bearer token is required');
    }
    if (typeof password !== 'string' || password.length > 1024) {
      throw new PolicyError(400, 'invalid_password', 'current password is required');
    }
    const tokenHash = await sha256Hex(bearer);
    const snapshot = this.storage.transactionSync(() => {
      const auth = this._authorizeHash(tokenHash);
      const now = this.clock();
      const row = containment
        ? this.sql.exec('SELECT window_start_ms, n FROM session_containment_attempts_v1 WHERE token_hash = ?', tokenHash).toArray()[0]
        : this.sql.exec('SELECT window_start_ms, n FROM security_attempts_v1 WHERE account_id = ?', auth.accountId).toArray()[0];
      const fresh = !row || now - row.window_start_ms >= SECURITY_WINDOW_MS;
      const n = fresh ? 0 : row.n;
      if (n >= SECURITY_ATTEMPTS_PER_WINDOW) {
        throw new PolicyError(429, 'rate_limited', 'too many security verification attempts; try again later');
      }
      if (containment) {
        this.sql.exec('DELETE FROM session_containment_attempts_v1 WHERE window_start_ms <= ?', now - SECURITY_WINDOW_MS);
        this.sql.exec('INSERT INTO session_containment_attempts_v1(token_hash, window_start_ms, n) VALUES(?,?,?) ON CONFLICT(token_hash) DO UPDATE SET window_start_ms = excluded.window_start_ms, n = excluded.n',
          tokenHash, fresh ? now : row.window_start_ms, n + 1);
      } else {
        this.sql.exec('INSERT INTO security_attempts_v1(account_id, window_start_ms, n) VALUES(?,?,?) ON CONFLICT(account_id) DO UPDATE SET window_start_ms = excluded.window_start_ms, n = excluded.n',
          auth.accountId, fresh ? now : row.window_start_ms, n + 1);
      }
      return { auth, account: this._account(auth.username) };
    });
    const { auth, account } = snapshot;
    const hash = await this._hash(password, account.salt, account.iterations);
    if (!constantTimeEqual(hash, account.password_hash)) {
      throw new PolicyError(401, 'invalid_password', 'password does not match');
    }
    return { tokenHash, auth, account };
  }

  // Must run inside the same synchronous transaction as the mutation.
  _recheckPasswordProof(proof) {
    const auth = this._authorizeHash(proof.tokenHash);
    const current = this._account(auth.username);
    const old = proof.account;
    if (!current || current.deleted_at || auth.accountId !== proof.auth.accountId ||
        current.id !== old.id || current.password_hash !== old.password_hash ||
        current.salt !== old.salt || current.iterations !== old.iterations) {
      throw new PolicyError(401, 'reauthentication_required', 'account security changed; sign in again');
    }
    return auth;
  }

  async sessions(bearer) {
    if (typeof bearer !== 'string' || !/^[A-Za-z0-9_-]{32,86}$/.test(bearer)) {
      throw new PolicyError(401, 'invalid_token', 'a valid bearer token is required');
    }
    const tokenHash = await sha256Hex(bearer);
    return this.storage.transactionSync(() => {
      const now = this.clock();
      const auth = this._authorizeHash(tokenHash, now);
      const rows = this.sql.exec('SELECT token_hash, created_at, expires_ms FROM tokens_v1 WHERE account_id = ? AND audience = ? AND revoked_at IS NULL AND expires_ms > ? ORDER BY created_at DESC',
        auth.accountId, AUDIENCE, now).toArray();
      // No bearer tokens, token hashes, or other account identifiers leave the store.
      return { activeCount: rows.length, sessions: rows.map(row => ({
        current: row.token_hash === tokenHash, createdAt: row.created_at, expiresAt: nowIso(row.expires_ms),
      })) };
    });
  }

  async revokeSessions(bearer, { password, includeCurrent = false }) {
    if (typeof includeCurrent !== 'boolean') throw new PolicyError(400, 'invalid_arguments', 'includeCurrent must be boolean');
    const proof = await this._passwordProof(bearer, password, true);
    return this.storage.transactionSync(() => {
      const auth = this._recheckPasswordProof(proof);
      const now = nowIso(this.clock());
      if (includeCurrent) {
        this.sql.exec('UPDATE tokens_v1 SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL', now, auth.accountId);
      } else {
        this.sql.exec('UPDATE tokens_v1 SET revoked_at = ? WHERE account_id = ? AND token_hash != ? AND revoked_at IS NULL',
          now, auth.accountId, proof.tokenHash);
      }
      return { revoked: true, currentRevoked: includeCurrent };
    });
  }

  async changePassword(bearer, { currentPassword, newPassword }) {
    validatePassword(newPassword);
    const proof = await this._passwordProof(bearer, currentPassword);
    // TextEncoder replaces isolated surrogates; compare the effective UTF-8 password.
    if (newPassword.toWellFormed() === currentPassword.toWellFormed()) throw new PolicyError(400, 'invalid_password', 'choose a different password');
    const salt = randomToken(16);
    const hash = await this._hash(newPassword, salt, this.iterations);
    return this.storage.transactionSync(() => {
      const auth = this._recheckPasswordProof(proof);
      this.sql.exec('UPDATE accounts_v1 SET password_hash = ?, salt = ?, iterations = ?, kdf = ? WHERE id = ?',
        hash, salt, this.iterations, PASSWORD_KDF, auth.accountId);
      this.sql.exec('UPDATE tokens_v1 SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL',
        nowIso(this.clock()), auth.accountId);
      this.sql.exec('DELETE FROM login_failures_v1 WHERE username = ?', auth.username);
      this.sql.exec('DELETE FROM recovery_keys_v1 WHERE account_id = ?', auth.accountId);
      return { changed: true, reauthenticationRequired: true };
    });
  }

  // A recovery key is a 256-bit bearer secret, displayed once, never stored raw.
  // Enrollment/rotation requires an active session and current password.
  async enrollRecoveryKey(bearer, { password }) {
    const proof = await this._passwordProof(bearer, password);
    const recoveryKey = randomToken(32);
    const hash = await sha256Hex(recoveryKey);
    return this.storage.transactionSync(() => {
      const auth = this._recheckPasswordProof(proof);
      this.sql.exec('INSERT INTO recovery_keys_v1(account_id, key_hash, created_at, key_alg) VALUES(?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET key_hash = excluded.key_hash, created_at = excluded.created_at, key_alg = excluded.key_alg',
        auth.accountId, hash, nowIso(this.clock()), RECOVERY_KEY_HASH_ALG);
      return { recoveryKey };
    });
  }

  async revokeRecoveryKey(bearer, { password }) {
    const proof = await this._passwordProof(bearer, password);
    return this.storage.transactionSync(() => {
      const auth = this._recheckPasswordProof(proof);
      this.sql.exec('DELETE FROM recovery_keys_v1 WHERE account_id = ?', auth.accountId);
      return { revoked: true };
    });
  }

  // Recovery is opt-in. No username lookup, email claim, or low-entropy PIN.
  // Unknown keys never cause expensive password hashing or account lockout.
  // Recheck and consume the key atomically after hashing; concurrent requests
  // cannot both succeed. Do not mint a session after resetting credentials.
  async recoverPassword({ recoveryKey, newPassword }, ip = 'unknown') {
    validatePassword(newPassword);
    const invalid = () => new PolicyError(401, 'invalid_recovery_key', 'Recovery key is invalid or no longer available.');
    if (typeof recoveryKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(recoveryKey)) throw invalid();
    this._takeClientSlot('recover', ip, RECOVER_PER_CLIENT_PER_HOUR, 3600000);
    const keyHash = await sha256Hex(recoveryKey);
    const lookup = () => this.sql.exec('SELECT r.account_id, a.username, a.password_hash, a.salt, a.iterations FROM recovery_keys_v1 r JOIN accounts_v1 a ON a.id = r.account_id WHERE r.key_hash = ? AND r.key_alg = ? AND a.deleted_at IS NULL', keyHash, RECOVERY_KEY_HASH_ALG).toArray()[0];
    const account = lookup();
    if (!account) throw invalid();
    const salt = randomToken(16);
    const hash = await this._hash(newPassword, salt, this.iterations);
    return this.storage.transactionSync(() => {
      const current = lookup();
      if (!current || current.account_id !== account.account_id || current.password_hash !== account.password_hash || current.salt !== account.salt || current.iterations !== account.iterations) throw invalid();
      const now = nowIso(this.clock());
      this.sql.exec('DELETE FROM recovery_keys_v1 WHERE account_id = ?', current.account_id);
      this.sql.exec('UPDATE accounts_v1 SET password_hash = ?, salt = ?, iterations = ?, kdf = ? WHERE id = ?', hash, salt, this.iterations, PASSWORD_KDF, current.account_id);
      this.sql.exec('UPDATE tokens_v1 SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL', now, current.account_id);
      this.sql.exec('DELETE FROM login_failures_v1 WHERE username = ?', current.username);
      this.sql.exec('DELETE FROM security_attempts_v1 WHERE account_id = ?', current.account_id);
      return { changed: true, reauthenticationRequired: true };
    });
  }

  // Revoke the account and durably queue workspace erasure in one SQL
  // transaction. Schedule the alarm before committing, after password proof,
  // so a scheduling failure cannot leave a newly disabled account unqueued.
  async delete(bearer, { password }, schedule = async () => {}) {
    const proof = await this._passwordProof(bearer, password);
    await schedule();
    return this.storage.transactionSync(() => {
      const auth = this._recheckPasswordProof(proof);
      const deletedAt = nowIso(this.clock());
      this.sql.exec("UPDATE accounts_v1 SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL", deletedAt, auth.accountId);
      this.sql.exec("UPDATE tokens_v1 SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL", deletedAt, auth.accountId);
      this.sql.exec('DELETE FROM recovery_keys_v1 WHERE account_id = ?', auth.accountId);
      this.sql.exec("INSERT INTO workspace_erasure_v1(account_id, requested_at, state, next_attempt_ms) VALUES(?, ?, 'pending', ?)", auth.accountId, deletedAt, this.clock());
      return { deleted: true, accountId: auth.accountId, deletedAt, workspacePurge: 'pending' };
    });
  }
  hasPendingPurges() {
    return !!this.sql.exec("SELECT account_id FROM workspace_erasure_v1 WHERE state = 'pending' LIMIT 1").toArray()[0];
  }

  duePurges(limit = 20) {
    return this.sql.exec("SELECT account_id FROM workspace_erasure_v1 WHERE state = 'pending' AND next_attempt_ms <= ? ORDER BY next_attempt_ms, account_id LIMIT ?", this.clock(), Math.min(20, Math.max(1, limit | 0))).toArray().map(r => r.account_id);
  }

  confirmPurge(accountId) {
    this.sql.exec("UPDATE workspace_erasure_v1 SET state = 'purged', confirmed_at = ? WHERE account_id = ? AND state = 'pending'", nowIso(this.clock()), accountId);
  }

  deferPurge(accountId) {
    this.storage.transactionSync(() => {
      const row = this.sql.exec("SELECT attempts FROM workspace_erasure_v1 WHERE account_id = ? AND state = 'pending'", accountId).toArray()[0];
      if (!row) return;
      const attempts = row.attempts + 1;
      const next = this.clock() + Math.min(3600000, 60000 * 2 ** Math.min(6, attempts - 1));
      this.sql.exec("UPDATE workspace_erasure_v1 SET attempts = ?, next_attempt_ms = ? WHERE account_id = ? AND state = 'pending'", attempts, next, accountId);
    });
  }
}

export function bearerFrom(request) {
  const h = request.headers.get('authorization');
  if (typeof h !== 'string') return null;
  const m = h.match(/^Bearer ([A-Za-z0-9_-]{32,86})$/);
  return m ? m[1] : null;
}

export { errBody };
