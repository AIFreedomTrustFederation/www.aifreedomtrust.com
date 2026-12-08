// Shared policy helpers for the AIFT Federation MCP gateway (aift-mcp/0.1).
// Pure module: no cloudflare:workers import, so the same code runs in the
// Worker, under `wrangler dev` (workerd) and in `node --test` unit tests.
//
// Security posture (mirrors docs/aift-os/security.md §MCP):
// * The ONLY loopback/AI origin any client may use remains the local Aetherion
//   gateway (127.0.0.1:8796, aetherion-gateway/1). This gateway never calls it.
// * Passwords: PBKDF2-HMAC-SHA256, per-account random salt, iterations are
//   configurable but floored at MIN_ITERATIONS. Constant-time comparison.
// * Tokens: 256-bit random bearer tokens, stored ONLY as SHA-256 hashes, with
//   audience, scopes, expiry and revocation. No cookies, ever.
// * Author workspaces are separate Durable Object namespaces keyed by account
//   id: one author's data never loads in another author's object.

export const SERVICE = 'aift-mcp-gateway';
export const PROTOCOL = 'aift-mcp/0.1';
// MCP Streamable HTTP protocol versions this server speaks (initialize).
export const MCP_PROTOCOL_VERSIONS = ['2025-06-18'];

export const AUDIENCE = 'aift-mcp';
export const SCOPES = ['booksmith:read', 'booksmith:write', 'booksmith:export'];
export const DEFAULT_SCOPES = Object.freeze([...SCOPES]);

export const MAX_BODY = 1024 * 1024;      // 1 MiB request body cap
export const MAX_TEXT = 512 * 1024;       // 512 KiB per manuscript/source text field
export const MAX_STRING = 2000;           // generic string field cap
export const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;  // 12 hours
export const MIN_ITERATIONS = 100000;
export const DEFAULT_ITERATIONS = 100000;

export const USERNAME_RE = /^[a-z0-9][a-z0-9-]{2,31}$/;
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const BOOKSLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
export const TOKEN_RE = /^[A-Za-z0-9_-]{32,86}$/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const HEX_RE = /^[0-9a-f]{40,64}$/;

export class PolicyError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'PolicyError';
    this.status = status;
    this.code = code;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
}

export function errBody(code, message) { return { error: message, code }; }

export function sha256Hex(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  return crypto.subtle.digest('SHA-256', bytes).then((d) => [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join(''));
}

export function b64urlEncode(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return b64urlEncode(buf);
}

export function isHex64(s) { return typeof s === 'string' && HEX_RE.test(s) && s.length === 64; }

// Git commit ids are 40-hex (SHA-1) or 64-hex (SHA-256 object format).
// SOURCE_COMMIT carries GITHUB_SHA, so /health must accept 40 hex; the
// original isHex64 check made every real deploy report UNSET.
export function isGitCommit(s) { return typeof s === 'string' && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(s); }

export function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// PBKDF2-HMAC-SHA256 password hash -> hex. Iterations are floored.
export async function passwordHash(password, saltB64url, iterations = DEFAULT_ITERATIONS) {
  const iters = Math.max(MIN_ITERATIONS, Number(iterations) | 0);
  const salt = b64urlDecode(saltB64url);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iters }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function b64urlDecode(s) {
  if (typeof s !== 'string' || !B64URL_RE.test(s)) throw new PolicyError(400, 'invalid_encoding', 'invalid base64url value');
  const padded = s.replace(/-/g, '+').replace(/_/g, '/');
  const withEq = padded + '='.repeat((4 - (padded.length % 4)) % 4);
  const raw = atob(withEq);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function nowIso(now = Date.now()) { return new Date(now).toISOString(); }

export function slugify(title) {
  const s = String(title).toLowerCase().normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return s || 'untitled';
}

export function validateUsername(username) {
  if (typeof username !== 'string' || !USERNAME_RE.test(username)) {
    throw new PolicyError(400, 'invalid_username', 'username must be 3-32 chars: lowercase letters, digits, hyphens; start with a letter or digit');
  }
  return username;
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 1024) {
    throw new PolicyError(400, 'invalid_password', 'password must be 10-1024 characters');
  }
  return password;
}

export function validateBookSlug(slug) {
  if (typeof slug !== 'string' || !BOOKSLUG_RE.test(slug)) {
    throw new PolicyError(400, 'invalid_book_slug', 'book slug must be 2-64 chars: lowercase letters, digits, hyphens');
  }
  return slug;
}

export function validateChapterSlug(slug) {
  if (typeof slug !== 'string' || !SLUG_RE.test(slug)) {
    throw new PolicyError(400, 'invalid_chapter_slug', 'chapter slug must be 1-64 chars: lowercase letters, digits, hyphens');
  }
  return slug;
}

export function boundedText(value, field, max = MAX_TEXT) {
  if (typeof value !== 'string' || value.length === 0) throw new PolicyError(400, `invalid_${field}`, `${field} must be a non-empty string`);
  if (value.length > max) throw new PolicyError(400, `${field}_too_large`, `${field} exceeds the ${max} character limit`);
  return value;
}

export function boundedOptional(value, field, max = MAX_STRING) {
  if (value == null) return null;
  if (typeof value !== 'string') throw new PolicyError(400, `invalid_${field}`, `${field} must be a string`);
  if (value.length > max) throw new PolicyError(400, `${field}_too_large`, `${field} exceeds the ${max} character limit`);
  return value;
}

export function countWords(text) {
  const m = String(text).trim().match(/\S+/g);
  return m ? m.length : 0;
}

// Bounded JSON body read. Mirrors the verifier's empty-body rule: a zero-byte
// body is treated as an error for authenticated POST endpoints that need one.
export async function readBoundedJSON(request, limit = MAX_BODY) {
  const buf = await request.arrayBuffer();
  if (buf.byteLength > limit) throw new PolicyError(413, 'body_too_large', `request body exceeds ${limit} bytes`);
  if (buf.byteLength === 0) throw new PolicyError(400, 'empty_body', 'request body is required');
  let parsed;
  try { parsed = JSON.parse(new TextDecoder().decode(buf)); } catch { throw new PolicyError(400, 'invalid_json', 'request body is not valid JSON'); }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new PolicyError(400, 'invalid_json', 'request body must be a JSON object');
  }
  return parsed;
}

// Line-level diff statistics (additions/deletions), used by revision review so
// the author sees what a proposal changes before accepting it.
export function diffStats(oldText, newText) {
  const a = String(oldText).split('\n');
  const b = String(newText).split('\n');
  // Longest-common-subsequence on lines, capped for bounded CPU.
  const cap = 4000;
  if (a.length > cap || b.length > cap) {
    return { additions: 0, deletions: 0, truncated: true, beforeLines: a.length, afterLines: b.length };
  }
  const n = a.length, m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  let i = 0, j = 0, same = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { same++; i++; j++; }
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) i++;
    else j++;
  }
  return {
    additions: m - same,
    deletions: n - same,
    truncated: false,
    beforeLines: n,
    afterLines: m,
  };
}

// Minimal JSON-Schema subset validator for tool input schemas (draft 2020-12
// shapes actually used by tools.mjs): type, required, properties, enum,
    // pattern, minLength, maxLength, minimum, maximum, additionalProperties.
export function validateArgs(schema, args, path = 'args') {
  const fail = (why) => { throw new PolicyError(400, 'invalid_arguments', `${path}: ${why}`); };
  if (args === null || typeof args !== 'object' || Array.isArray(args)) fail('must be a JSON object');
  for (const key of schema.required || []) {
    if (!(key in args)) fail(`missing required property "${key}"`);
  }
  const props = schema.properties || {};
  const allowed = new Set(Object.keys(props));
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(args)) if (!allowed.has(key)) fail(`unknown property "${key}"`);
  }
  for (const [key, value] of Object.entries(args)) {
    const p = props[key];
    if (!p) continue;
    if (p.type === 'string') {
      if (typeof value !== 'string') fail(`"${key}" must be a string`);
      if (p.minLength != null && value.length < p.minLength) fail(`"${key}" is shorter than ${p.minLength} characters`);
      if (p.maxLength != null && value.length > p.maxLength) fail(`"${key}" is longer than ${p.maxLength} characters`);
      if (p.pattern && !new RegExp(p.pattern).test(value)) fail(`"${key}" does not match the required pattern`);
      if (p.maxLengthBytes && new TextEncoder().encode(value).length > p.maxLengthBytes) fail(`"${key}" exceeds the byte limit`);
    } else if (p.type === 'integer') {
      if (!Number.isSafeInteger(value)) fail(`"${key}" must be an integer`);
      if (p.minimum != null && value < p.minimum) fail(`"${key}" is below ${p.minimum}`);
      if (p.maximum != null && value > p.maximum) fail(`"${key}" is above ${p.maximum}`);
    } else if (p.type === 'boolean') {
      if (typeof value !== 'boolean') fail(`"${key}" must be a boolean`);
    } else if (p.type === 'object') {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(`"${key}" must be an object`);
      if (p.properties) validateArgs(p, value, `${path}.${key}`);
    }
    if (p.enum && !p.enum.includes(value)) fail(`"${key}" must be one of: ${p.enum.join(', ')}`);
  }
  return args;
}
