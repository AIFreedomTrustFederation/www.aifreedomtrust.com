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
Passkeys/WebAuthn, TOTP, recovery codes, verified email and recovery, and
genuine server-verified Turnstile remain subsequent gated increments.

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
