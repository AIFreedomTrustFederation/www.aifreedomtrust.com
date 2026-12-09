// Cloudflare Email Routing destination addresses as a delivery gate (FIAM-03 mail v1).
//
// On the Workers Free plan Cloudflare Email Sending only delivers to destination
// addresses that the recipient has verified with Cloudflare. This module makes
// that rule part of the existing sender path instead of a separate flow:
//
//   * send(message): if message.to is a VERIFIED destination address, the
//     inner sender (FetchEmailSender -> aift-mail Worker) delivers it.
//     Otherwise the address is registered as a destination (Cloudflare then sends
//     its own one-time confirmation email) and the send is refused with
//     `email_destination_pending`. AccountsLogic already treats a failed send as
//     "account stays unverified, resend later", so the member confirms with
//     Cloudflare, then presses "Resend verification email".
//   * forget(email): removes the destination address (account deletion, or the
//     old address after an email change). Best effort; never throws.
//
// Cloudflare's confirmation only proves the address can receive mail; it is NOT
// treated as proof that the account holder owns it. The gateway's own single-use
// link still has to be opened.
//
// Privacy: no address, token or message body is logged or stored here. Logs
// carry only a reason code. Cloudflare necessarily holds the address.
// Abuse: callers reach send() only after the existing per-address and per-client
// (IPv4 / IPv6 /64) allowances. On top of that the gate refuses to create new
// destinations when too many are pending or the account is near Cloudflare's
// 200-address limit, and prunes unconfirmed destinations older than a day.
import { EmailSender, buildEmailSender, normalizeEmail } from './email.mjs';
import { PolicyError } from './policy.mjs';

export const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
export const DESTINATION_ACCOUNT_LIMIT = 200;      // Cloudflare: destination addresses per account
export const DESTINATION_HEADROOM = 10;            // stop creating new ones at 190
export const DESTINATION_MAX_PENDING = 25;         // unconfirmed at any time
export const DESTINATION_PENDING_TTL_MS = 24 * 3600 * 1000;
export const DESTINATION_MAX_EMAIL_CHARS = 90;     // Cloudflare destination address maxLength
const PER_PAGE = 50;                               // API maximum
const MAX_PAGES = Math.ceil(DESTINATION_ACCOUNT_LIMIT / PER_PAGE) + 1;

const ACCOUNT_ID_RE = /^[0-9a-f]{32}$/;

export class CloudflareDestinations {
  constructor({ accountId, token, fetchImpl = globalThis.fetch, clock = Date.now, timeoutMs = 8000 } = {}) {
    if (typeof accountId !== 'string' || !ACCOUNT_ID_RE.test(accountId)) throw new PolicyError(500, 'email_destinations_misconfigured', 'destination account is not configured');
    if (typeof token !== 'string' || token.length < 20) throw new PolicyError(500, 'email_destinations_misconfigured', 'destination token is not configured');
    this.accountId = accountId;
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.clock = clock;
    this.timeoutMs = Number(timeoutMs) || 8000;
  }

  async _call(method, path, { query, body } = {}) {
    const url = new URL(`${CF_API_BASE}/accounts/${this.accountId}/email/routing/addresses${path}`);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, String(v));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const doFetch = this.fetchImpl.bind(globalThis);
      const res = await doFetch(url.toString(), {
        method,
        headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json', accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      return { status: res.status, ok: res.ok && data?.success !== false, data };
    } finally {
      clearTimeout(timer);
    }
  }

  // All destination addresses (at most 200 by Cloudflare's limit), paged.
  async list() {
    const out = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const r = await this._call('GET', '', { query: { page, per_page: PER_PAGE } });
      if (!r.ok) throw new PolicyError(503, 'email_destinations_unavailable', 'destination lookup failed');
      const rows = Array.isArray(r.data?.result) ? r.data.result : [];
      out.push(...rows);
      const info = r.data?.result_info;
      if (rows.length < PER_PAGE || (info && info.total_pages && page >= info.total_pages)) break;
    }
    return out;
  }

  async find(email) {
    const target = normalizeEmail(email);
    const rows = await this.list();
    return { row: rows.find((x) => typeof x.email === 'string' && x.email.toLowerCase() === target) || null, rows };
  }

  async create(email) {
    const r = await this._call('POST', '', { body: { email: normalizeEmail(email) } });
    if (!r.ok) throw new PolicyError(503, 'email_destinations_unavailable', 'destination create failed');
    return r.data?.result || null;
  }

  async remove(id) {
    if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return false;
    const r = await this._call('DELETE', `/${id}`);
    return r.ok;
  }
}

const isVerified = (row) => Boolean(row && row.verified);

export class VerifiedDestinationSender extends EmailSender {
  constructor({ inner, destinations, clock = Date.now, log = defaultLog } = {}) {
    super();
    this.inner = inner;
    this.destinations = destinations;
    this.clock = clock;
    this.log = log;
  }

  get configured() { return Boolean(this.inner?.configured && this.destinations); }

  async send(message) {
    const to = normalizeEmail(message?.to);
    if (to.length > DESTINATION_MAX_EMAIL_CHARS) {
      this.log('email_destination_refused', { reason: 'address_too_long' });
      throw new PolicyError(422, 'email_destination_unsupported', 'this address cannot receive mail from this service');
    }
    const { row, rows } = await this.destinations.find(to);
    if (isVerified(row)) return this.inner.send({ ...message, to });
    if (row) {
      // Already registered and waiting for the member to confirm with Cloudflare.
      this.log('email_destination_pending', { reason: 'awaiting_confirmation' });
      throw new PolicyError(409, 'email_destination_pending', 'confirm the mail provider message first');
    }
    await this._pruneStale(rows);
    const pending = rows.filter((x) => !isVerified(x) && !this._stale(x)).length;
    if (rows.length >= DESTINATION_ACCOUNT_LIMIT - DESTINATION_HEADROOM) {
      this.log('email_destination_refused', { reason: 'account_capacity' });
      throw new PolicyError(503, 'email_destination_capacity', 'mail delivery is at capacity');
    }
    if (pending >= DESTINATION_MAX_PENDING) {
      this.log('email_destination_refused', { reason: 'pending_cap' });
      throw new PolicyError(429, 'email_destination_busy', 'too many confirmations are pending; try again later');
    }
    await this.destinations.create(to);
    this.log('email_destination_created', { reason: 'confirmation_sent_by_provider' });
    throw new PolicyError(409, 'email_destination_pending', 'confirm the mail provider message first');
  }

  _stale(row) {
    const created = Date.parse(row?.created || '');
    return !isVerified(row) && Number.isFinite(created) && this.clock() - created > DESTINATION_PENDING_TTL_MS;
  }

  async _pruneStale(rows) {
    for (const row of rows) {
      if (this._stale(row)) {
        try { if (await this.destinations.remove(row.id)) this.log('email_destination_pruned', { reason: 'unconfirmed_24h' }); } catch { /* best effort */ }
      }
    }
  }

  // Remove a member's destination address. Never throws, never logs the address.
  async forget(email) {
    try {
      const { row } = await this.destinations.find(email);
      if (!row) return false;
      const ok = await this.destinations.remove(row.id);
      this.log(ok ? 'email_destination_removed' : 'email_destination_remove_failed', { reason: 'account_or_address_retired' });
      return ok;
    } catch {
      this.log('email_destination_remove_failed', { reason: 'lookup_failed' });
      return false;
    }
  }
}

function defaultLog(event, fields) {
  console?.log?.(JSON.stringify({ event, ...fields }));
}

class MisconfiguredGate extends EmailSender {
  get configured() { return false; }
  async send() { throw new PolicyError(503, 'email_sender_misconfigured', 'email delivery is not configured correctly'); }
}

// The sender the gateway uses. EMAIL_DESTINATION_GATE=cloudflare wraps the
// existing webhook sender with the verified-destination gate; it needs the
// account id (CF_EMAIL_ACCOUNT_ID) and a token limited to "Email Routing
// Addresses: Edit" on that account (CF_EMAIL_DESTINATIONS_TOKEN, a secret).
// A gate that is requested but not fully configured fails closed.
export function buildGatedEmailSender(env = {}, { fetchImpl, clock, log } = {}) {
  const inner = buildEmailSender(env);
  if (env.EMAIL_DESTINATION_GATE !== 'cloudflare') return inner;
  if (!inner.configured) return inner;
  try {
    const destinations = new CloudflareDestinations({
      accountId: env.CF_EMAIL_ACCOUNT_ID,
      token: env.CF_EMAIL_DESTINATIONS_TOKEN,
      ...(fetchImpl ? { fetchImpl } : {}),
      ...(clock ? { clock } : {}),
    });
    return new VerifiedDestinationSender({ inner, destinations, ...(clock ? { clock } : {}), ...(log ? { log } : {}) });
  } catch {
    return new MisconfiguredGate();
  }
}
