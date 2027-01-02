function stripTrailingSlashes(value) {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') end--;
  return value.slice(0, end);
}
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
import { purgeFuipAccount, pruneFuipRetention } from './fuip-retention.mjs';
import {
  PolicyError, errBody, sha256Hex, passwordHash, randomToken, constantTimeEqual,
  validateUsername, validatePassword, nowIso, AUDIENCE, DEFAULT_SCOPES, TOKEN_TTL_MS,
  DEFAULT_ITERATIONS, MIN_ITERATIONS, isHex64,
} from './policy.mjs';
import {
  NullEmailSender, normalizeEmail, maskEmail,
  EMAIL_VERIFICATION_TTL_MS, EMAIL_RESET_TTL_MS, EMAIL_CHANGE_TTL_MS,
  EMAIL_RESEND_MIN_INTERVAL_MS, EMAIL_SENDS_PER_EMAIL_PER_HOUR,
  EMAIL_SENDS_PER_EMAIL_PER_DAY, EMAIL_SENDS_PER_IP_PER_HOUR,
  verificationLink, resetLink, emailChangeLink,
} from './email.mjs';

export const MAX_LOGIN_FAILURES = 8;
export const LOCKOUT_MS = 15 * 60 * 1000;
export const REGISTER_PER_IP_PER_HOUR = 10;
export const REGISTER_WINDOW_MS = 3600000;
// Preserve accumulated partial failures for a full inactive day, and never
// remove a still-active lock. Per-client throttles remain independent.
export const LOGIN_FAILURE_RETENTION_MS = 24 * 3600000;
export const SECURITY_ATTEMPTS_PER_WINDOW = 8;
export const SECURITY_WINDOW_MS = 15 * 60 * 1000;
// Email send-limit windows (see _emailAllowance and _pruneEmailSendWindows).
export const EMAIL_HOUR_WINDOW_MS = 3600000;
export const EMAIL_DAY_WINDOW_MS = 86400000;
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

const GENERIC_REGISTRATION = {
  status: 'pending_verification',
  message: 'If that address is available and not already registered, we have sent a verification link. A first-time address may instead get a one-time confirmation from our mail provider, Cloudflare: confirm it, then choose Resend verification email.',
};
const GENERIC_RESEND = {
  status: 'pending_verification',
  message: 'If that address can receive a verification email, a new link has been sent. If you have not yet confirmed the one-time message from our mail provider, Cloudflare, confirm it first and then resend.',
};
const GENERIC_RESET = {
  status: 'pending_reset',
  message: 'If an account with a verified email exists, a password reset link has been sent.',
};
const GENERIC_EMAIL_CHANGE = {
  status: 'pending_verification',
  message: 'If that address can receive a confirmation email, a link has been sent. Your current email stays in use until you confirm.',
};

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS accounts_v1 (
    id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
    salt TEXT NOT NULL, iterations INTEGER NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT,
    email TEXT, email_verified_at TEXT,
    kdf TEXT NOT NULL DEFAULT '${PASSWORD_KDF}')`,
  `CREATE TABLE IF NOT EXISTS tokens_v1 (
    token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, audience TEXT NOT NULL,
    scopes TEXT NOT NULL, created_at TEXT NOT NULL, expires_ms INTEGER NOT NULL,
    revoked_at TEXT, hash_alg TEXT NOT NULL DEFAULT '${TOKEN_HASH_ALG}')`,
  `CREATE INDEX IF NOT EXISTS tokens_v1_account ON tokens_v1(account_id)`,
  `CREATE INDEX IF NOT EXISTS tokens_v1_expiry ON tokens_v1(expires_ms)`,
  `CREATE TABLE IF NOT EXISTS login_failures_v1 (
    username TEXT PRIMARY KEY, fails INTEGER NOT NULL, locked_until_ms INTEGER NOT NULL DEFAULT 0,
    updated_ms INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS login_failures_updated_v1 ON login_failures_v1(updated_ms)`,
  `CREATE TABLE IF NOT EXISTS security_attempts_v1 (
    account_id TEXT PRIMARY KEY, window_start_ms INTEGER NOT NULL, n INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS security_attempts_window_v1 ON security_attempts_v1(window_start_ms)`,
  `CREATE TABLE IF NOT EXISTS session_containment_attempts_v1 (
    token_hash TEXT PRIMARY KEY, window_start_ms INTEGER NOT NULL, n INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS session_containment_window_v1 ON session_containment_attempts_v1(window_start_ms)`,
  `CREATE TABLE IF NOT EXISTS recovery_keys_v1 (
    account_id TEXT PRIMARY KEY, key_hash TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL,
    key_alg TEXT NOT NULL DEFAULT '${RECOVERY_KEY_HASH_ALG}')`,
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
  `CREATE TABLE IF NOT EXISTS email_tokens_v1 (
    token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, purpose TEXT NOT NULL,
    target_email TEXT, created_at TEXT NOT NULL, expires_ms INTEGER NOT NULL,
    consumed_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS email_tokens_account_v1 ON email_tokens_v1(account_id, purpose)`,
  `CREATE INDEX IF NOT EXISTS email_tokens_expiry_v1 ON email_tokens_v1(expires_ms)`,
  `CREATE TABLE IF NOT EXISTS email_send_windows_v1 (
    key TEXT PRIMARY KEY, window_start_ms INTEGER NOT NULL, count INTEGER NOT NULL,
    last_sent_ms INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS email_send_windows_start_v1 ON email_send_windows_v1(window_start_ms)`,
];

// Ported verbatim from 276a9fec (PR #95, feat/fiam-02-recovery-key) so both
// branches key per-client limits identically.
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
  constructor(storage, { clock = Date.now, uuid = () => crypto.randomUUID(), iterations = DEFAULT_ITERATIONS, ttlMs = TOKEN_TTL_MS, emailSender = new NullEmailSender(), emailBaseUrl = '' } = {}) {
    this.storage = storage;
    this.sql = storage.sql;
    this.clock = clock;
    this.uuid = uuid;
    this.iterations = Math.min(MAX_ITERATIONS, Math.max(MIN_ITERATIONS, Number(iterations) | 0));
    this.kdfInFlight = 0;
    this.kdfQueue = [];
    this.ttlMs = Number(ttlMs) || TOKEN_TTL_MS;
    this.emailSender = emailSender;
    this.emailBaseUrl = stripTrailingSlashes(String(emailBaseUrl || ''));
    for (const stmt of SCHEMA_STATEMENTS) this.sql.exec(stmt);
    // Existing databases may predate FIAM-02 algorithm identifiers or the
    // per-client limiter; add them without dropping or rewriting rows.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS client_limits_v1 (
      bucket TEXT PRIMARY KEY, n INTEGER NOT NULL, expires_ms INTEGER NOT NULL)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS client_limits_expiry_v1 ON client_limits_v1(expires_ms)');
    this._ensureColumn('accounts_v1', 'kdf', `kdf TEXT NOT NULL DEFAULT '${PASSWORD_KDF}'`);
    this._ensureColumn('tokens_v1', 'hash_alg', `hash_alg TEXT NOT NULL DEFAULT '${TOKEN_HASH_ALG}'`);
    this._ensureColumn('recovery_keys_v1', 'key_alg', `key_alg TEXT NOT NULL DEFAULT '${RECOVERY_KEY_HASH_ALG}'`);
    // Additive migration for accounts created before FIAM-03. The new columns
    // stay NULL for legacy username accounts; they keep their IDs, passwords
    // and login behaviour until they choose to add or change an email.
    this._ensureColumn('accounts_v1', 'email', 'email TEXT');
    this._ensureColumn('accounts_v1', 'email_verified_at', 'email_verified_at TEXT');
    this.sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS accounts_v1_email_unique ON accounts_v1(email) WHERE email IS NOT NULL');
    // Old accepted deletion requests may have encountered a swallowed purge
    // failure. Retry them idempotently, never schedule an active account.
    this.sql.exec("INSERT OR IGNORE INTO workspace_erasure_v1(account_id, requested_at, state, next_attempt_ms) SELECT id, deleted_at, 'pending', 0 FROM accounts_v1 WHERE deleted_at IS NOT NULL");
    this._scrubLegacyTombstones();
    this._pruneIdentityRetention(this.clock());
    this.pruneFederationRetention();
  }

  // Existing registration keys end in a decimal UTC hour, including IPv6
  // keys that contain colons. Parse only the final digit suffix; retain
  // current and future windows (clock rollback must not reset a quota).
  pruneFederationRetention() {
    pruneFuipRetention(this.sql, this.clock());
  }

  _pruneRegistrationWindows(now) {
    this.sql.exec(`DELETE FROM register_windows_v1
      WHERE substr(rtrim(window, '0123456789'), -1) = ':'
        AND length(window) > length(rtrim(window, '0123456789'))
        AND CAST(substr(window, length(rtrim(window, '0123456789')) + 1) AS INTEGER) < ?`,
    Math.floor(now / REGISTER_WINDOW_MS));
  }

  _pruneIdentityRetention(now) {
    this._pruneRegistrationWindows(now);
    this._pruneEmailSendWindows(now);
    // Consumed links can never be replayed, expired ones already fail closed.
    this.sql.exec('DELETE FROM email_tokens_v1 WHERE consumed_at IS NOT NULL OR expires_ms <= ?', now);
    // Keep every unexpired session, even revoked sessions, so revocation and
    // active-token denial semantics do not change. After expiry and cleanup,
    // a formerly expired token is unknown (still HTTP 401).
    this.sql.exec('DELETE FROM tokens_v1 WHERE expires_ms <= ?', now);
    this.sql.exec('DELETE FROM login_failures_v1 WHERE updated_ms <= ? AND locked_until_ms <= ?', now - LOGIN_FAILURE_RETENTION_MS, now);
    this.sql.exec('DELETE FROM client_limits_v1 WHERE expires_ms <= ?', now);
    this.sql.exec('DELETE FROM security_attempts_v1 WHERE window_start_ms <= ?', now - SECURITY_WINDOW_MS);
    this.sql.exec('DELETE FROM session_containment_attempts_v1 WHERE window_start_ms <= ?', now - SECURITY_WINDOW_MS);
  }

  // email_send_windows_v1 keys hold a deterministic email digest or a source
  // network key plus the window index. Only the current hour and day windows
  // enforce a limit (_windowRow resets any row from an older window), so a
  // row whose window has ended carries no abuse control and is deleted:
  // hour rows once their hour is over, day rows once their day is over.
  // Rows for the current windows are kept, so live limits never reset early.
  // Runs on store open and before each send decision.
  _pruneEmailSendWindows(now) {
    this.sql.exec(`DELETE FROM email_send_windows_v1
      WHERE window_start_ms <= ? OR (instr(key, ':h:') > 0 AND window_start_ms <= ?)`,
    now - EMAIL_DAY_WINDOW_MS, now - EMAIL_HOUR_WINDOW_MS);
  }

  // Accounts deleted before the deletion transaction cleared personal data
  // can still hold an email, its verification time, a password hash and salt,
  // email links, a recovery key or unrevoked sessions, and they can never call
  // delete again. Reduce every deleted account to the same minimal tombstone
  // a new deletion leaves (id, username, created/deleted timestamps).
  // Idempotent: each statement matches only deleted accounts that still hold
  // something, so a clean store is left unchanged. This clears the gateway's
  // own rows only; it is not a claim of physical erasure from storage media
  // or of removal from any mail provider (see forget() in email-destinations).
  _scrubLegacyTombstones() {
    const deleted = 'SELECT id FROM accounts_v1 WHERE deleted_at IS NOT NULL';
    this.storage.transactionSync(() => {
      this.sql.exec(`UPDATE accounts_v1 SET email = NULL, email_verified_at = NULL, password_hash = '', salt = ''
        WHERE deleted_at IS NOT NULL AND (email IS NOT NULL OR email_verified_at IS NOT NULL OR password_hash <> '' OR salt <> '')`);
      this.sql.exec(`DELETE FROM email_tokens_v1 WHERE account_id IN (${deleted})`);
      this.sql.exec(`DELETE FROM recovery_keys_v1 WHERE account_id IN (${deleted})`);
      this.sql.exec(`UPDATE tokens_v1 SET revoked_at = (SELECT deleted_at FROM accounts_v1 a WHERE a.id = tokens_v1.account_id)
        WHERE revoked_at IS NULL AND account_id IN (${deleted})`);
    });
  }

  _ensureColumn(table, column, ddl) {
    const cols = this.sql.exec(`SELECT name FROM pragma_table_info('${table}')`).toArray().map((row) => row.name);
    if (!cols.includes(column)) this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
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

  // Links are only useful if the public origin is configured. Failing closed
  // here keeps a missing base URL from minting accounts or tokens whose links
  // would point at a relative, unusable URL.
  _requireLinks() {
    if (!this.emailBaseUrl) throw new PolicyError(503, 'email_base_url_missing', 'email links are not configured');
  }

  _account(username) {
    return this.sql.exec('SELECT id, username, password_hash, salt, iterations, created_at, deleted_at, email, email_verified_at, kdf FROM accounts_v1 WHERE username = ?', username).toArray()[0] ?? null;
  }

  _accountByEmail(email) {
    return this.sql.exec('SELECT id, username, email, email_verified_at FROM accounts_v1 WHERE email = ?', email).toArray()[0] ?? null;
  }

  _registerWindow(ip) {
    const hour = Math.floor(this.clock() / REGISTER_WINDOW_MS);
    return `ip:${clientKey(ip)}:${hour}`;
  }

  _checkRegistrationRate(w) {
    const row = this.sql.exec('SELECT n FROM register_windows_v1 WHERE window = ?', w).toArray()[0];
    return !row || row.n < REGISTER_PER_IP_PER_HOUR;
  }

  _bumpRegistrationRate(w) {
    this.sql.exec('INSERT INTO register_windows_v1(window, n) VALUES(?, 1) ON CONFLICT(window) DO UPDATE SET n = n + 1', w);
  }

  async register({ username, password, email }, ip = 'unknown') {
    this._requireLinks();
    validateUsername(username);
    validatePassword(password);
    const normalizedEmail = normalizeEmail(email);
    if (!this.emailSender?.configured) {
      throw new PolicyError(503, 'email_sender_unavailable', 'email delivery is not configured');
    }
    this._pruneIdentityRetention(this.clock());
    if (!this._checkRegistrationRate(this._registerWindow(ip))) {
      throw new PolicyError(429, 'rate_limited', 'too many accounts created from this address; try again later');
    }
    const id = this.uuid();
    const salt = randomToken(16);
    const hash = await this._hash(password, salt, this.iterations);
    const created = nowIso(this.clock());
    // The token is generated before the synchronous transaction; only its SHA-256
    // is stored. Hashing yields to other requests, so the transaction re-checks
    // the username, email and per-IP quota and commits account + token together.
    const token = randomToken(32);
    const tokenHash = await sha256Hex(token);
    const emailHash = await sha256Hex(normalizedEmail);
    const ipKey = clientKey(ip);
    let outcome = 'created';
    this.storage.transactionSync(() => {
      const window = this._registerWindow(ip);
      if (!this._checkRegistrationRate(window)) throw new PolicyError(429, 'rate_limited', 'too many accounts created from this address; try again later');
      if (this._account(username)) throw new PolicyError(409, 'username_taken', 'that username is already registered');
      if (this._accountByEmail(normalizedEmail)) { this._bumpRegistrationRate(window); outcome = 'duplicate'; return; }
      if (!this._emailAllowance(emailHash, ipKey)) { outcome = 'limited'; return; }
      this.sql.exec('INSERT INTO accounts_v1(id, username, password_hash, salt, iterations, created_at, email, email_verified_at, kdf) VALUES(?,?,?,?,?,?,?,?,?)',
        id, username, hash, salt, this.iterations, created, normalizedEmail, null, PASSWORD_KDF);
      this._insertEmailTokenTx(id, 'verify_email', normalizedEmail, tokenHash, EMAIL_VERIFICATION_TTL_MS);
      this._bumpRegistrationRate(window);
      outcome = 'created';
    });
    if (outcome === 'created') {
      try {
        await this.emailSender.send({
          to: normalizedEmail,
          subject: 'Confirm your AI Freedom Trust email',
          text: [
            'Confirm your AI Freedom Trust email',
            '',
            'Open this link to verify your email address and finish creating your account:',
            verificationLink(this.emailBaseUrl, token),
            '',
            'The link expires in 30 minutes and can be used once.',
            'If you did not create an account, you can ignore this message.',
            '',
            'AI Freedom Trust Federation',
          ].join('\n'),
          url: verificationLink(this.emailBaseUrl, token),
        });
      } catch (err) {
        // The account remains unverified so a resend can work. Never log the
        // address, the token or the message body.
        if (err?.name === 'PolicyError' && err.code === 'email_sender_unavailable') throw err;
        console?.error?.('email_send_failed', { code: err?.code || 'send_failed', cause: err?.cause?.code, message: String(err?.message || '').slice(0, 200) });
      }
    }
    // New and duplicate registrations return the same 202 body. The account ID
    // is deliberately not returned so a duplicate email cannot be correlated
    // with an account that already exists.
    return { ...GENERIC_REGISTRATION };
  }

  async login({ username, password }, ip = 'unknown', identity = false) {
    if (typeof username !== 'string' || typeof password !== 'string' || password.length > 1024) {
      throw new PolicyError(400, 'invalid_credentials', 'username and password are required');
    }
    // Reject impossible account names without creating unbounded failure rows.
    if (!/^[a-z0-9][a-z0-9-]{2,31}$/.test(username)) {
      throw new PolicyError(401, 'invalid_credentials', 'username or password is incorrect');
    }
    this._pruneIdentityRetention(this.clock());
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
        current.salt === account.salt && current.iterations === account.iterations &&
        current.kdf === account.kdf &&
        current.email === account.email && current.email_verified_at === account.email_verified_at);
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
      // New accounts are unusable until the address in their verification link
      // is confirmed. Legacy accounts with no email keep the original path.
      if ((identity && (!current.email || !current.email_verified_at)) || (current.email && !current.email_verified_at)) return { unverified: true };
      this.sql.exec('DELETE FROM login_failures_v1 WHERE username = ?', username);
      const expiresMs = now + (identity ? Math.min(this.ttlMs, TOKEN_TTL_MS) : this.ttlMs);
      this.sql.exec('INSERT INTO tokens_v1(token_hash, account_id, audience, scopes, created_at, expires_ms, hash_alg) VALUES(?,?,?,?,?,?,?)',
        tokenHash, current.id, identity ? 'aift-identity' : AUDIENCE, JSON.stringify(identity ? [] : [...DEFAULT_SCOPES]), nowIso(now), expiresMs, TOKEN_HASH_ALG);
      return { expiresMs };
    });
    if (outcome.locked) throw lockedError();
    if (outcome.invalid) throw new PolicyError(401, 'invalid_credentials', 'username or password is incorrect');
    if (outcome.unverified) throw new PolicyError(403, 'email_not_verified',
      'Check your email to finish creating your account. If the link already arrived, open it; you can also request a new one.');
    return {
      token, tokenKind: 'bearer', audience: identity ? 'aift-identity' : AUDIENCE, scopes: identity ? [] : [...DEFAULT_SCOPES],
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

  _authorizeHash(tokenHash, now = this.clock(), expectedAudience = AUDIENCE) {
    const row = this.sql.exec(
      'SELECT t.account_id, t.audience, t.scopes, t.expires_ms, t.revoked_at, t.hash_alg, a.username, a.deleted_at, a.salt, a.password_hash, a.iterations, a.email, a.email_verified_at FROM tokens_v1 t JOIN accounts_v1 a ON a.id = t.account_id WHERE t.token_hash = ?',
      tokenHash).toArray()[0];
    if (!row || row.hash_alg !== TOKEN_HASH_ALG) throw new PolicyError(401, 'invalid_token', 'unknown or malformed token');
    if (row.audience !== expectedAudience) throw new PolicyError(401, 'invalid_audience', 'token was issued for a different audience');
    if (expectedAudience === 'aift-identity' && (!row.email || !row.email_verified_at)) throw new PolicyError(403, 'email_not_verified', 'verified email is required');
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
    const account = this.sql.exec('SELECT username, created_at, email, email_verified_at FROM accounts_v1 WHERE id = ?', auth.accountId).toArray()[0];
    // Recovery-key status only (never the key or its digest), for the account security center.
    const recovery = this.sql.exec('SELECT created_at FROM recovery_keys_v1 WHERE account_id = ?', auth.accountId).toArray()[0];
    // The raw address is never returned; the UI gets a masked form and a status.
    const email = account?.email
      ? { status: account.email_verified_at ? 'verified' : 'unverified', verifiedAt: account.email_verified_at ?? null, masked: maskEmail(account.email) }
      : { status: 'not_set', verifiedAt: null, masked: null };
    return { accountId: auth.accountId, username: account?.username ?? auth.username, createdAt: account?.created_at ?? null, scopes: auth.scopes,
      email, recoveryKey: { enrolled: !!recovery, createdAt: recovery?.created_at ?? null } };
  }

  // Account security actions require a current bearer AND current password.
  // Reserve a bounded attempt before hashing. Containment has a separate per-session
  // budget so a stolen bearer cannot lock out revocation from another session.
  // Password changes and account deletion retain the shared account-wide budget.
  async _passwordProof(bearer, password, containment = false, expectedAudience = AUDIENCE) {
    if (typeof bearer !== 'string' || !/^[A-Za-z0-9_-]{32,86}$/.test(bearer)) {
      throw new PolicyError(401, 'invalid_token', 'a valid bearer token is required');
    }
    if (typeof password !== 'string' || password.length > 1024) {
      throw new PolicyError(400, 'invalid_password', 'current password is required');
    }
    const tokenHash = await sha256Hex(bearer);
    const snapshot = this.storage.transactionSync(() => {
      const auth = this._authorizeHash(tokenHash, this.clock(), expectedAudience);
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
    return { tokenHash, auth, account, expectedAudience };
  }

  // Must run inside the same synchronous transaction as the mutation.
  _recheckPasswordProof(proof) {
    const auth = this._authorizeHash(proof.tokenHash, this.clock(), proof.expectedAudience || AUDIENCE);
    const current = this._account(auth.username);
    const old = proof.account;
    if (!current || current.deleted_at || auth.accountId !== proof.auth.accountId ||
        current.id !== old.id || current.password_hash !== old.password_hash ||
        current.salt !== old.salt || current.iterations !== old.iterations ||
        current.kdf !== old.kdf) {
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

  async revokeSessions(bearer, { password, includeCurrent = false }, expectedAudience = AUDIENCE) {
    if (typeof includeCurrent !== 'boolean') throw new PolicyError(400, 'invalid_arguments', 'includeCurrent must be boolean');
    const proof = await this._passwordProof(bearer, password, true, expectedAudience);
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
    // Per-client cap before hashing; rotating recovery keys cannot bypass it.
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

  // Email verification, single-use expiring links, resend limits, account
  // enumeration resistance, verified-email password recovery, and
  // account-management email changes.
  //
  // Token rows store only SHA-256(token). Raw tokens exist in the email message
  // and in the request body, never in the database, a response, or a log.
  // Links use the URL fragment so the token is not sent in the HTTP request.
  _insertEmailTokenTx(accountId, purpose, targetEmail, tokenHash, ttlMs) {
    const now = this.clock();
    this.sql.exec('DELETE FROM email_tokens_v1 WHERE account_id = ? AND purpose = ? AND consumed_at IS NULL',
      accountId, purpose);
    this.sql.exec('INSERT INTO email_tokens_v1(token_hash, account_id, purpose, target_email, created_at, expires_ms) VALUES(?,?,?,?,?,?)',
      tokenHash, accountId, purpose, targetEmail, nowIso(now), now + ttlMs);
  }

  // Must be called inside the caller's transaction. Re-reads after the
  // conditional consume so a concurrent request cannot both consume and use it.
  _consumeEmailTokenTx(tokenHash, purpose) {
    const now = this.clock();
    const row = this.sql.exec(`SELECT t.token_hash, t.account_id, t.purpose, t.target_email, t.expires_ms, t.consumed_at,
          a.username, a.email, a.email_verified_at, a.deleted_at
        FROM email_tokens_v1 t JOIN accounts_v1 a ON a.id = t.account_id
        WHERE t.token_hash = ? AND t.purpose = ?`, tokenHash, purpose).toArray()[0];
    if (!row || row.consumed_at || row.deleted_at || row.expires_ms <= now) return null;
    this.sql.exec('UPDATE email_tokens_v1 SET consumed_at = ? WHERE token_hash = ? AND consumed_at IS NULL',
      nowIso(now), tokenHash);
    const again = this.sql.exec('SELECT consumed_at FROM email_tokens_v1 WHERE token_hash = ?', tokenHash).toArray()[0];
    if (!again || !again.consumed_at) return null;
    return row;
  }

  _windowRow(key, windowStart) {
    const row = this.sql.exec('SELECT key, window_start_ms, count, last_sent_ms FROM email_send_windows_v1 WHERE key = ?', key).toArray()[0];
    if (row && row.window_start_ms === windowStart) return row;
    this.sql.exec('INSERT INTO email_send_windows_v1(key, window_start_ms, count, last_sent_ms) VALUES(?,?,0,0) ON CONFLICT(key) DO UPDATE SET window_start_ms = excluded.window_start_ms, count = 0, last_sent_ms = 0',
      key, windowStart);
    return { key, window_start_ms: windowStart, count: 0, last_sent_ms: 0 };
  }

  // Fixed-window abuse caps: 5 per address per hour, 10 per address per day,
  // one per minute per address, 20 per source IP per hour. The allowance is
  // consumed even when the address is unknown so the response and throttling
  // do not reveal whether an account exists. Call inside a transaction.
  _emailAllowance(emailHash, ipKey) {
    const now = this.clock();
    this._pruneIdentityRetention(now);
    const hour = Math.floor(now / EMAIL_HOUR_WINDOW_MS);
    const day = Math.floor(now / EMAIL_DAY_WINDOW_MS);
    const emailHour = this._windowRow(`email:${emailHash}:h:${hour}`, hour * EMAIL_HOUR_WINDOW_MS);
    if (emailHour.count >= EMAIL_SENDS_PER_EMAIL_PER_HOUR) return false;
    if (now - emailHour.last_sent_ms < EMAIL_RESEND_MIN_INTERVAL_MS) return false;
    const emailDay = this._windowRow(`email:${emailHash}:d:${day}`, day * EMAIL_DAY_WINDOW_MS);
    if (emailDay.count >= EMAIL_SENDS_PER_EMAIL_PER_DAY) return false;
    const ipHour = this._windowRow(`ip:${ipKey}:h:${hour}`, hour * EMAIL_HOUR_WINDOW_MS);
    if (ipHour.count >= EMAIL_SENDS_PER_IP_PER_HOUR) return false;
    for (const row of [emailHour, emailDay, ipHour]) {
      this.sql.exec('UPDATE email_send_windows_v1 SET count = count + 1, last_sent_ms = ? WHERE key = ?', now, row.key);
    }
    return true;
  }

  async _deliver(to, subject, text, url) {
    await this.emailSender.send({ to, subject, text, url });
  }

  // Always the same status/body for a well-formed address, whether or not an
  // account exists, is verified, or the resend is throttled. Malformed syntax
  // is a 400 because the requester typed the address; it reveals no account.
  async resendVerification({ email }, ip = 'unknown') {
    this._requireLinks();
    const normalized = normalizeEmail(email);
    const token = randomToken(32);
    const tokenHash = await sha256Hex(token);
    const emailHash = await sha256Hex(normalized);
    const ipKey = clientKey(ip);
    let sent = false;
    this.storage.transactionSync(() => {
      if (!this._emailAllowance(emailHash, ipKey)) return;
      const account = this._accountByEmail(normalized);
      if (!account || account.deleted_at || !account.email || account.email_verified_at) return;
      this._insertEmailTokenTx(account.id, 'verify_email', normalized, tokenHash, EMAIL_VERIFICATION_TTL_MS);
      sent = true;
    });
    if (sent) {
      try {
        await this._deliver(normalized, 'Confirm your AI Freedom Trust email',
          'Confirm your AI Freedom Trust email\n\n' +
          'Open this link to verify your email address and finish creating your account:\n' +
          `${verificationLink(this.emailBaseUrl, token)}\n\n` +
          'The link expires in 30 minutes and can be used once.\n\nAI Freedom Trust Federation',
          verificationLink(this.emailBaseUrl, token));
      } catch (err) {
        if (err?.name === 'PolicyError' && err.code === 'email_sender_unavailable') throw err;
        console?.error?.('email_send_failed', { code: err?.code || 'send_failed', cause: err?.cause?.code, message: String(err?.message || '').slice(0, 200) });
      }
    }
    return { ...GENERIC_RESEND };
  }

  async forgotPassword({ email }, ip = 'unknown') {
    this._requireLinks();
    const normalized = normalizeEmail(email);
    const token = randomToken(32);
    const tokenHash = await sha256Hex(token);
    const emailHash = await sha256Hex(normalized);
    const ipKey = clientKey(ip);
    let sent = false;
    this.storage.transactionSync(() => {
      if (!this._emailAllowance(emailHash, ipKey)) return;
      const account = this._accountByEmail(normalized);
      if (!account || account.deleted_at || !account.email || !account.email_verified_at) return;
      this._insertEmailTokenTx(account.id, 'reset_password', normalized, tokenHash, EMAIL_RESET_TTL_MS);
      sent = true;
    });
    if (sent) {
      try {
        await this._deliver(normalized, 'Reset your AI Freedom Trust password',
          'Reset your AI Freedom Trust password\n\n' +
          'Open this link to choose a new password:\n' +
          `${resetLink(this.emailBaseUrl, token)}\n\n` +
          'The link expires in 30 minutes and can be used once. This resets the password and signs out every device; no new session is created.\n\n' +
          'If you did not request this, you can ignore this message and keep your current password.\n\nAI Freedom Trust Federation',
          resetLink(this.emailBaseUrl, token));
      } catch (err) {
        if (err?.name === 'PolicyError' && err.code === 'email_sender_unavailable') throw err;
        console?.error?.('email_send_failed', { code: err?.code || 'send_failed', cause: err?.cause?.code, message: String(err?.message || '').slice(0, 200) });
      }
    }
    return { ...GENERIC_RESET };
  }

  async verifyEmail({ token }) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new PolicyError(400, 'invalid_token', 'This link is invalid or has expired.');
    }
    const tokenHash = await sha256Hex(token);
    const outcome = this.storage.transactionSync(() => {
      const row = this._consumeEmailTokenTx(tokenHash, 'verify_email');
      if (!row) return { ok: false };
      const account = this._account(row.username);
      if (!account || account.deleted_at || row.target_email !== account.email) return { ok: false };
      this.sql.exec('UPDATE accounts_v1 SET email_verified_at = ? WHERE id = ?', nowIso(this.clock()), row.account_id);
      this.sql.exec('DELETE FROM email_tokens_v1 WHERE account_id = ? AND purpose = ? AND consumed_at IS NULL',
        row.account_id, 'verify_email');
      return { ok: true };
    });
    if (!outcome.ok) throw new PolicyError(410, 'token_invalid', 'This link is invalid, expired or has already been used.');
    return { verified: true, emailVerified: true };
  }

  async resetPassword({ token, newPassword }) {
    validatePassword(newPassword);
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new PolicyError(400, 'invalid_token', 'This link is invalid or has expired.');
    }
    const tokenHash = await sha256Hex(token);
    const salt = randomToken(16);
    const hash = await passwordHash(newPassword, salt, this.iterations);
    const outcome = this.storage.transactionSync(() => {
      const row = this._consumeEmailTokenTx(tokenHash, 'reset_password');
      if (!row) return { ok: false };
      const account = this._account(row.username);
      // A reset link is bound to the address that received it. If that address
      // was changed, the old link must not work.
      if (!account || account.deleted_at || row.target_email !== account.email) return { ok: false };
      const now = nowIso(this.clock());
      this.sql.exec('UPDATE accounts_v1 SET password_hash = ?, salt = ?, iterations = ? WHERE id = ?',
        hash, salt, this.iterations, row.account_id);
      // Credential recovery revokes every existing session and every recovery
      // key, and mints no new session. The caller signs in with the new password.
      this.sql.exec('UPDATE tokens_v1 SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL', now, row.account_id);
      this.sql.exec('DELETE FROM recovery_keys_v1 WHERE account_id = ?', row.account_id);
      this.sql.exec('DELETE FROM login_failures_v1 WHERE username = ?', row.username);
      this.sql.exec('DELETE FROM security_attempts_v1 WHERE account_id = ?', row.account_id);
      this.sql.exec('DELETE FROM email_tokens_v1 WHERE account_id = ? AND consumed_at IS NULL', row.account_id);
      return { ok: true };
    });
    if (!outcome.ok) throw new PolicyError(410, 'token_invalid', 'This link is invalid, expired or has already been used.');
    return { reset: true, reauthenticationRequired: true };
  }

  // Account-management email change: the current session plus the current
  // password prove the requester. The new address is verified by a link before
  // it becomes the account email; the old address remains in use until then.
  async requestEmailChange(bearer, { email, password }, ip = 'unknown') {
    this._requireLinks();
    const normalized = normalizeEmail(email);
    const proof = await this._passwordProof(bearer, password, true);
    const token = randomToken(32);
    const tokenHash = await sha256Hex(token);
    const emailHash = await sha256Hex(normalized);
    const ipKey = clientKey(ip);
    const outcome = this.storage.transactionSync(() => {
      const auth = this._recheckPasswordProof(proof);
      const account = this._account(auth.username);
      if (!account) return { ok: false };
      if (normalized === account.email) throw new PolicyError(409, 'email_unchanged', 'The account already uses this email address.');
      const claimed = this.sql.exec('SELECT id FROM accounts_v1 WHERE email = ? AND id != ?', normalized, auth.accountId).toArray()[0];
      if (claimed) return { ok: false, duplicate: true };
      if (!this._emailAllowance(emailHash, ipKey)) return { ok: false, limited: true };
      this._insertEmailTokenTx(auth.accountId, 'change_email', normalized, tokenHash, EMAIL_CHANGE_TTL_MS);
      return { ok: true };
    });
    if (outcome.ok) {
      try {
        await this._deliver(normalized, 'Confirm your new AI Freedom Trust email',
          'Confirm your new AI Freedom Trust email\n\n' +
          'Open this link to use this address as the account email:\n' +
          `${emailChangeLink(this.emailBaseUrl, token)}\n\n` +
          'Your current email stays in use until you confirm. The link expires in 30 minutes, can be used once, and signing out all sessions is required after a confirmed change.\n\n' +
          'AI Freedom Trust Federation',
          emailChangeLink(this.emailBaseUrl, token));
      } catch (err) {
        if (err?.name === 'PolicyError' && err.code === 'email_sender_unavailable') throw err;
        console?.error?.('email_send_failed', { code: err?.code || 'send_failed', cause: err?.cause?.code, message: String(err?.message || '').slice(0, 200) });
      }
    }
    // Same response for sent, duplicate-address and throttled requests: an
    // authenticated caller cannot use this to enumerate other accounts.
    return { ...GENERIC_EMAIL_CHANGE };
  }

  async confirmEmailChange({ token }) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new PolicyError(400, 'invalid_token', 'This link is invalid or has expired.');
    }
    const tokenHash = await sha256Hex(token);
    let retiredEmail = null;
    const outcome = this.storage.transactionSync(() => {
      const row = this._consumeEmailTokenTx(tokenHash, 'change_email');
      if (!row) return { ok: false };
      const account = this._account(row.username);
      if (!account || account.deleted_at) return { ok: false };
      const now = nowIso(this.clock());
      if (account.email && account.email !== row.target_email) retiredEmail = account.email;
      this.sql.exec('UPDATE accounts_v1 SET email = ?, email_verified_at = ? WHERE id = ?',
        row.target_email, now, row.account_id);
      // The old address is replaced; invalidate every other pending link and
      // revoke all sessions. The recovery key is removed so it must be
      // re-enrolled after the account owner signs in again.
      this.sql.exec('DELETE FROM email_tokens_v1 WHERE account_id = ? AND consumed_at IS NULL', row.account_id);
      this.sql.exec('UPDATE tokens_v1 SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL', now, row.account_id);
      this.sql.exec('DELETE FROM recovery_keys_v1 WHERE account_id = ?', row.account_id);
      return { ok: true };
    });
    if (!outcome.ok) throw new PolicyError(410, 'token_invalid', 'This link is invalid, expired or has already been used.');
    if (retiredEmail) await this._forgetDestination(retiredEmail);
    return { emailChanged: true };
  }

  // Revoke the account and durably queue workspace erasure in one SQL
  // transaction. Schedule the alarm before committing, after password proof,
  // so a scheduling failure cannot leave a newly disabled account unqueued.
  // Personal account data is cleared in the same transaction; only a minimal
  // tombstone (id, username, created/deleted timestamps) remains so the
  // username cannot be re-registered to impersonate the former author.
  async delete(bearer, { password }, schedule = async () => {}) {
    const proof = await this._passwordProof(bearer, password);
    await schedule();
    let retiredEmail = null;
    const out = this.storage.transactionSync(() => {
      const auth = this._recheckPasswordProof(proof);
      const deletedAt = nowIso(this.clock());
      retiredEmail = this.sql.exec('SELECT email FROM accounts_v1 WHERE id = ?', auth.accountId).toArray()[0]?.email ?? null;
      this.sql.exec("UPDATE accounts_v1 SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL", deletedAt, auth.accountId);
      this.sql.exec("UPDATE tokens_v1 SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL", deletedAt, auth.accountId);
      this.sql.exec('DELETE FROM recovery_keys_v1 WHERE account_id = ?', auth.accountId);
      this.sql.exec('DELETE FROM email_tokens_v1 WHERE account_id = ?', auth.accountId);
      purgeFuipAccount(this.sql, auth.accountId);
      this.sql.exec("UPDATE accounts_v1 SET email = NULL, email_verified_at = NULL, password_hash = '', salt = '' WHERE id = ?", auth.accountId);
      this.sql.exec("INSERT INTO workspace_erasure_v1(account_id, requested_at, state, next_attempt_ms) VALUES(?, ?, 'pending', ?)", auth.accountId, deletedAt, this.clock());
      return { deleted: true, accountId: auth.accountId, deletedAt, workspacePurge: 'pending' };
    });
    // Mail v1: tell the sender the address is no longer used by this account.
    // The current sender deliberately RETAINS the provider destination (it may
    // be shared; ownership is unverified), so the address can remain with the
    // mail provider after deletion until an operator reconciles it. Nothing
    // here retries, and nothing claims the provider copy was removed.
    if (retiredEmail) await this._forgetDestination(retiredEmail);
    return out;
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

  async _forgetDestination(email) {
    try { await this.emailSender?.forget?.(email); } catch { /* best effort */ }
  }
}

export function bearerFrom(request) {
  const h = request.headers.get('authorization');
  if (typeof h !== 'string') return null;
  const m = h.match(/^Bearer ([A-Za-z0-9_-]{32,86})$/);
  return m ? m[1] : null;
}

export { errBody };
