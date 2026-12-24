// Cloudflare Turnstile for the Federation sign-in surfaces (FIAM-03 Article III, F3).
//
// Server-side Siteverify gates register, login and recover-password in the
// Worker, before any Durable Object or password-hashing work. Contract
// (Cloudflare canonical): success === true, the expected action, and a
// frontend hostname from an explicit allowlist. Every error fails closed.
//
// Configuration is explicit; there is no silent "open" state:
//   enforced       TURNSTILE_SITE_KEY + TURNSTILE_SECRET (secret) + TURNSTILE_HOSTNAMES
//   disabled       none of the above and TURNSTILE_MODE = "disabled" (declared in
//                  wrangler.toml until the owner provisions the widget; reported
//                  in /health and /accounts/v1/config)
//   misconfigured  anything else (partial configuration, a missing mode, or a
//                  Cloudflare test secret paired with real hostnames): the
//                  protected endpoints refuse with 503 turnstile_unavailable.
// Cloudflare's documented test secrets return hostname "example.com" and no
// action, so they are accepted only when the allowlist is exactly
// "example.com" (isolated tests); with any real hostname they are refused.
import { PolicyError } from './policy.mjs';

export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
export const TURNSTILE_ACTIONS = Object.freeze({ register: 'register', 'register-native': 'register', login: 'login', 'recover-password': 'recover' });
const TEST_SECRET = /^[123]x0{31}AA$/;
const ACTION_RE = /^[A-Za-z0-9_-]{1,32}$/;

const str = (v) => (typeof v === 'string' ? v.trim() : '');

export function turnstileConfig(env = {}) {
  const siteKey = str(env.TURNSTILE_SITE_KEY);
  const secret = str(env.TURNSTILE_SECRET);
  const hostnames = str(env.TURNSTILE_HOSTNAMES).split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  const mode = str(env.TURNSTILE_MODE);
  if (!siteKey && !secret) {
    return mode === 'disabled' ? { state: 'disabled' } : { state: 'misconfigured', reason: 'TURNSTILE_MODE is not declared' };
  }
  if (!siteKey || !secret) return { state: 'misconfigured', reason: 'site key and secret must be configured together' };
  if (mode === 'disabled') return { state: 'misconfigured', reason: 'keys are configured but TURNSTILE_MODE says disabled' };
  if (!hostnames.length) return { state: 'misconfigured', reason: 'TURNSTILE_HOSTNAMES is empty' };
  const testSecret = TEST_SECRET.test(secret);
  if (testSecret && !(hostnames.length === 1 && hostnames[0] === 'example.com')) {
    return { state: 'misconfigured', reason: 'a Cloudflare test secret is configured with real hostnames' };
  }
  return { state: 'enforced', siteKey, secret, hostnames: new Set(hostnames), testSecret };
}

// Public view: never the secret.
export function turnstilePublic(env) {
  const c = turnstileConfig(env);
  return { state: c.state, siteKey: c.state === 'enforced' ? c.siteKey : null };
}

// CSP additions, only while Turnstile is enforced (script-src and frame-src only).
export function turnstileCspSources(env) {
  return turnstileConfig(env).state === 'enforced' ? ` ${TURNSTILE_ORIGIN}` : '';
}

const unavailable = () => new PolicyError(503, 'turnstile_unavailable', 'sign-in verification is not available right now; try again later');
const failed = () => new PolicyError(403, 'challenge_failed', 'the human check did not pass; complete it and try again');

export async function verifyTurnstile(env, { token, action, ip, fetchImpl = fetch, idempotencyKey = crypto.randomUUID() }) {
  const c = turnstileConfig(env);
  if (c.state === 'disabled') return { verified: false, state: 'disabled' };
  if (c.state !== 'enforced') throw unavailable();
  if (!ACTION_RE.test(action)) throw failed();
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) throw failed();
  let result;
  try {
    const form = new URLSearchParams({ secret: c.secret, response: token, idempotency_key: idempotencyKey });
    if (typeof ip === 'string' && ip && ip !== 'unknown') form.set('remoteip', ip);
    const r = await fetchImpl(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`siteverify ${r.status}`);
    result = await r.json();
  } catch {
    throw failed(); // network error, non-2xx or non-JSON: fail closed
  }
  const hostOk = typeof result?.hostname === 'string' && c.hostnames.has(result.hostname.toLowerCase());
  const actionOk = c.testSecret ? result?.action === undefined : result?.action === action;
  if (result?.success !== true || !hostOk || !actionOk) throw failed();
  return { verified: true, state: 'enforced' };
}
