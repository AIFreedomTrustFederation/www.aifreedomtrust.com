# Federation MCP gateway — `aift-mcp-gateway` (Booksmith AI + Aetherion)

A Cloudflare Worker implementing the Federation MCP layer (`aift-mcp/0.1`) with
Booksmith as the first application and a public web app: authenticated,
per-author-isolated authoring (books, chapters, saves and revisions, sources,
citations, illustrated figures, PDF/DOCX/EPUB/Markdown exports), the Aetherion
conversation endpoint, and a standard MCP Streamable HTTP endpoint. Deployment,
verification and rollback run through `.github/workflows/federation-mcp-deploy.yml`;
commissioning is described in `PRODUCTION-COMMISSIONING.md`. Served on
workers.dev only; no zone route.

## What it is

- **Transport**: MCP Streamable HTTP, JSON-RPC 2.0, one message per
  `POST /mcp/booksmith`, protocol `2025-06-18`. `initialize`, `ping`,
  `tools/list`, `tools/call`. Sessions are correlation handles only; the bearer
  token is re-proven on every request. No cookies, no CORS.
- **Accounts**: `/accounts/v1/register|login|logout`, `GET /me`,
  `POST /delete`. PBKDF2-HMAC-SHA256 (≥ 100k iterations), hashed tokens,
  audience `aift-mcp`, scopes `booksmith:read|write|export`, login lockout,
  per-IP registration rate limit.
- **Isolation**: two SQLite Durable Objects — `AccountStore`
  (`accounts:v1`) and one `WorkspaceStore` per author
  (`idFromName("author:<id>")`). Every tool executes inside the caller's own
  workspace DO, so cross-tenant access is structural, not a check. Scope is
  validated before arguments before execution.
- **Tools (20)**: list/create/get books, read/create chapters, `save_chapter`
  (expected-hash save) and propose/review/accept/reject revisions (a stale hash
  returns `409 BOOKSMITH_CONFLICT` with a fresh `current` record, matching the
  canonical Booksmith Runtime), search/add sources, manage citations, figures
  with author-supplied JPEG illustrations (`prepare_figure`,
  `attach_figure_image`, `list_figures`, `get_figure`), request/get/download
  exports. Exports are deterministic in-worker serializations — Markdown (inline
  images), EPUB 3 (epubcheck clean), DOCX (inline pictures) and PDF 1.4
  (`src/pdf.mjs`: Helvetica, US Letter, DCTDecode images) — each with sha256.
- **Web app** (`ui/` → `src/ui-assets.mjs` via `npm run build:ui`): sign-up /
  sign-in, library, chapter editor with conflict-safe saves, illustration
  upload (browser converts to JPEG), Aetherion chat, one-click exports. Strict
  CSP, same origin, token in `sessionStorage`. It is itself an MCP client.
- **Aetherion** (`POST /aetherion/v1/message`, `src/aetherion.mjs`): commands
  run through a deterministic intent engine (`aetherion-intent/0.1`,
  `llm: false`) that acts only through the caller's scoped tools. Drafting
  (`develop <chapter>: …`) and open questions use hosted inference on the
  Worker's Workers AI binding (`src/inference.mjs`, no API key; `llm: true`
  with provider and model reported). Bearer required, 20 hosted calls per
  author per hour (budget kept in the author's own Durable Object), and a
  draft is only a `propose_revision` until the author says "accept the draft".
  Without the binding, or when the budget is spent, it falls back to the
  scripted path. The local Aetherion model in AIFT-OS is unaffected.
- **Boundaries**: no shell, git, filesystem paths, arbitrary fetching, cookie
  sessions, Federation-owned manuscripts, or publication. The gateway never
  contacts the local Aetherion gateway (127.0.0.1:8796).

## Layout

```
src/policy.mjs     shared policy: hashing, bounded JSON, schema-subset validator, errors
src/accounts.mjs   AccountsLogic: register/login/logout/me/delete/authorize
src/workspace.mjs  WorkspaceLogic: books, chapters, revisions, sources, citations,
                  figures, jobs, provenance, purge, tool budget
src/exports.mjs    deterministic markdown/EPUB/DOCX/PDF with embedded illustrations
src/pdf.mjs        dependency-free PDF 1.4 writer
src/images.mjs     JPEG header validation and size caps
src/aetherion.mjs  Aetherion intent engine over the scoped tools
src/ui-assets.mjs  GENERATED from ui/ (web app)
e2e/web.e2e.mjs    Playwright browser end-to-end (local or live)
src/tools.mjs      the 20 typed, scoped tools
src/mcp.mjs        JSON-RPC 2.0 / Streamable HTTP layer
src/index.js       Worker entry + AccountStore/WorkspaceStore DOs; tool execution in the caller's DO
wrangler.toml      pinned account, DO classes, observability (no legacy migrations block)
tests/*.test.mjs   37 unit tests with a node:sqlite mock (house pattern)
scripts/mcp_acceptance.py  stdlib two-account live acceptance (62 checks)
```

## Local verification

```bash
cd .github/federation-mcp-candidate
npm test                                   # 37/37 unit tests
node --check src/index.js                  # syntax
# live workerd acceptance (start the worker, then):
WRANGLER_SEND_METRICS=false CI=1 npx wrangler@4.171.0 dev --port 8787 --ip 127.0.0.1
python3 scripts/mcp_acceptance.py --base http://127.0.0.1:8787   # 62/62
node e2e/web.e2e.mjs http://127.0.0.1:8787   # 19/19 (run where playwright is installed)
```

The acceptance run exercises: health/provenance, anonymous and malformed-token
rejection, two accounts, wrong-password rejection, initialize negotiation, ping,
the 20-tool list, unknown-tool `-32602`, unsupported-method `-32601`, the full
authoring lifecycle, conflict with fresh `current`, review/`baseChanged`,
re-accept with the fresh hash, sources/citations, illustration attach/reject,
expected-hash saves and stale-save conflicts, all four export formats
(sha256/size, ZIP/epub mimetype-first, PDF xref/DCTDecode, the illustration's
exact bytes embedded), Aetherion (auth, book creation, chapter write, PDF
export, tenant isolation), the web app's CSP, cross-tenant negatives,
revocation, deletion, and cleanup. It is stdlib-only.

## Honest status

- Unit tests 37/37; local workerd acceptance 62/62; official MCP SDK
  (`@modelcontextprotocol/sdk` 1.32.2) handshake + tool calls; exported files
  validated (pypdf, python-docx, epubcheck 0 errors); Playwright web e2e 19/19 —
  all against `wrangler dev`, recorded in `docs/integration-ledger.md` Entry 7.
- Live status is recorded on issue #82 only from real deploy/acceptance runs.
  Deployment needs the owner's one-time setup in `PRODUCTION-COMMISSIONING.md`
  (deploy token secret, environment, variables).


## Federation Identity — staged universal account integration (PR #92)

Canonical public entry: `https://aifreedomtrust.com/login` (source candidate,
not a production availability claim). Public browsing remains available to
guests. The credential form is served by the existing gateway, never the
static portal; `/login` selects sign-in, and registration reuses the same
AccountStore and stable account IDs. Booksmith is the first connected client,
not a separate identity provider.

This increment adds password changes with current-password proof, bounded
reauthentication attempts, atomic session revocation, an account-scoped
session listing, HTTPS enforcement outside loopback development, no-store
login responses, HSTS on HTTPS UI responses, secure client-side password
generation and password-manager autocomplete. New endpoints:
`GET /accounts/v1/sessions`, `POST /accounts/v1/change-password`,
`POST /accounts/v1/revoke-sessions`. Existing bearer authentication and
workspace isolation remain mandatory.

Universal SSO is not yet implemented. The next integration must use a
standards-based OpenID Connect authorization-code flow with PKCE, issuer and
audience verification, exact registered redirects, single-use state and nonce,
short-lived app-scoped credentials, and independently tested logout and
revocation. Do not pass bearer tokens in URLs or share browser storage across
origins. Do not remove application authorization, or grant Booksmith scopes
to guests. Keep existing account IDs and manuscripts intact. Remove duplicate
application credential prompts only after the replacement flow is proven.
Passkeys/WebAuthn, TOTP, recovery codes and genuine server-verified
Turnstile remain subsequent gated increments. Verified email and email
recovery are implemented in the FIAM-03 increment below.

Transport release gate: verify actual HTTPS, HTTP-to-HTTPS edge redirection,
TLS policy, certificates, HSTS, no-store responses, exact origin and callback
allowlists, CSRF protections for any future cookies, and the production
login-to-application journey. Any custom domain or Cloudflare zone change
requires applicable authorization. Maintain cryptographic agility and assess
provider-supported hybrid post-quantum TLS, standardized post-quantum key
establishment/signature algorithms, and long-term data protection with
independent verification; do not advertise quantum-proof authentication or
replace established cryptography with unreviewed primitives.

No production route, email provider, MFA enforcement, paid membership, wallet
permission, or post-quantum security is commissioned by this source change.


## FIAM-02 recovery-key increment (candidate; not commissioned)

This additive migration uses the existing AccountStore and account IDs. An authenticated account can enroll or rotate one cryptographically random 256-bit recovery key using current-password proof, or revoke it. Only the SHA-256 digest is persisted. A key is displayed only in the enrollment response; protect it like a password. Reset atomically consumes the key, changes the password, clears login failures and revokes all existing sessions without minting a new session or changing the account ID. A normal password change or account deletion also invalidates the key. Users must opt in before losing access; this is not email recovery or MFA.

- POST /accounts/v1/enroll-recovery-key (bearer, {password}) returns {recoveryKey} once.
- POST /accounts/v1/revoke-recovery-key (bearer, {password}) returns {revoked: true}.
- POST /accounts/v1/recover-password ({recoveryKey,newPassword}) returns a reset result, not a token.

Required before production: exact-head unit and integration tests, review of abuse/rate controls and concurrent state transitions, browser enrollment and reset UI, secret redaction/no-store validation, two-account isolation and workspace preservation, independent review, and canonical-host acceptance. Never log or put recovery keys in URLs, browser persistence, analytics, screenshots or evidence. No email verification, passkeys, TOTP, SSO or production configuration is added here. Preserve legacy sign-in until the replacement is independently accepted.

## FIAM-03 email verification and email recovery (candidate; not commissioned)

Registration now requires an email address. The gateway stores the normalized address on the existing account; account IDs and usernames are unchanged, and legacy username accounts keep `email NULL` with their existing passwords until they choose to add an email. A new account is created unverified and cannot sign in (403 `email_not_verified`). Its verification link is a 30-minute, single-use token stored only as a SHA-256 digest, carried in the URL fragment (`#verify-email=...`) so it is not sent in the HTTP request. Resend is limited to one per minute per address, 5 per address per hour, 10 per address per day and 20 per source IP per hour; resend invalidates the previous link. Registration and resend return the same generic 202 for a new address, an existing address and an unknown address, so the response does not reveal account existence. Duplicate emails are rejected by a unique index; a second registration returns the same generic response and does not create or unlock an account.

Verified-email accounts can request a password reset. The reset link is 30 minutes, single-use and purpose-bound (a verification link cannot reset and a reset link cannot verify), consumed atomically inside the caller's transaction so concurrent submissions resolve to exactly one successful reset. Resetting changes the password, revokes every session, deletes recovery keys, clears login failures and mints no session. Reset is offered only for accounts with a verified email; unknown, unverified and duplicate responses are identical and send nothing. Email changes require the current session and current password, verify the new address with a separate link, keep the old email until confirmation, then revoke every session and remove recovery keys; pending reset/verification links are invalidated. Legacy username accounts keep their IDs and passwords and can add/verify an email.

- POST /accounts/v1/register ({username,password,email}) returns 202 {status:"pending_verification"} for new, duplicate and unknown addresses; it does not return an account ID.
- POST /accounts/v1/resend-verification ({email}) returns 202 generic.
- POST /accounts/v1/forgot-password ({email}) returns 202 {status:"pending_reset"} generic; only verified-email accounts receive a link.
- POST /accounts/v1/verify-email ({token}) returns {verified:true} or 410 token_invalid.
- POST /accounts/v1/reset-password ({token,newPassword}) returns {reset:true,reauthenticationRequired:true} or 410; it mints no session.
- POST /accounts/v1/email-change (bearer,{email,password}) returns 202 generic; the new address is verified by #confirm-email.
- POST /accounts/v1/confirm-email-change ({token}) returns {emailChanged:true} or 410; it revokes all sessions and recovery keys.

Email delivery is pluggable and not commissioned here. `src/email.mjs` provides a `NullEmailSender` (default), a `TestEmailSender` test double selected only by `EMAIL_SENDER=test` and `EMAIL_TEST_DOUBLES=1` (never a production setting), and a `FetchEmailSender` webhook seam that posts a plain-text message to an HTTPS URL, signs it with HMAC-SHA256 in `X-AIFT-Signature` (`t=...,v1=...`) or authenticates with a bearer token, with a timeout and no credential logging. A webhook URL without a secret/token is misconfigured and fails closed. Tokens are never logged, persisted raw, or returned to the client; the gateway does not own an inbox.

Live prerequisite (exact, before any production email claim): a real email provider (for example Postmark, Resend, SES or Mailgun) with a verified sending domain and sender, an HTTPS webhook URL the gateway can POST to, a shared signing secret or bearer token stored as a Worker secret (not a plaintext variable), `EMAIL_FROM`, and `EMAIL_PUBLIC_BASE_URL` set to the canonical public origin (for example https://booksmith.aifreedomtrust.com) so links are absolute. Configure with `wrangler secret put EMAIL_WEBHOOK_SECRET` (or the token equivalent) and the non-secret variables; keep the provider's bounce/complaint handling and delivery monitoring. The production provider, config, owner and the first live delivery/acceptance run are not established by this branch; no production email delivery, route or provider is commissioned or claimed. The live acceptance script must be run against a deployment with this sender configured and a way to capture or observe the one-time links.

Tests: `npm test` covers the full candidate suite plus adversarial cases for expiry, single-use/replay, concurrent reset, purpose binding, duplicate email, unknown/unverified enumeration, resend per-address and per-IP caps, session/recovery-key revocation, legacy username migration, no raw token/email in responses or the token table, and HTTPS/HMAC webhook misconfiguration. The test double never sends real email; no live email is claimed by the unit suite.
