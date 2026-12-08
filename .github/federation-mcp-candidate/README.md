# Federation MCP gateway candidate — `aift-mcp-gateway` (NOT DEPLOYED)

A Cloudflare Worker implementing the Federation MCP layer (`aift-mcp/0.1`) with
Booksmith as the first application: authenticated, per-author-isolated tools for
the Booksmith library (books, chapters with optimistic revisions, sources,
citations, figures, exports). This is a candidate source tree, not a deployed
service. Nothing here is routed on `aifreedomtrust.com`; commissioning and
routing are owner acts (see `PRODUCTION-COMMISSIONING.md`).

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
- **Tools (16)**: list/create/get books, read/create chapters, propose/review/
  accept/reject revisions (accept re-verifies the base hash; a stale revision
  returns `409 BOOKSMITH_CONFLICT` with a fresh `current` record, matching the
  canonical Booksmith Runtime), search/add sources, manage citations, prepare
  figure briefs, request/get/download exports. Exports are deterministic
  markdown/EPUB/DOCX in-worker (pure-JS STORE zip, CRC32 verified); PDF returns
  `status: "blocked"` with the exact reason — no fake rendering.
- **Boundaries**: no shell, git, filesystem paths, arbitrary fetching, cookie
  sessions, Federation-owned manuscripts, or publication. The gateway never
  contacts the local Aetherion gateway (127.0.0.1:8796).

## Layout

```
src/policy.mjs     shared policy: hashing, bounded JSON, schema-subset validator, errors
src/accounts.mjs   AccountsLogic: register/login/logout/me/delete/authorize
src/workspace.mjs  WorkspaceLogic: books, chapters, revisions, sources, citations,
                  figures, jobs, provenance, purge, tool budget
src/exports.mjs    deterministic markdown/EPUB/DOCX + STORE zip; pdf blocked honestly
src/tools.mjs      the 16 typed, scoped tools
src/mcp.mjs        JSON-RPC 2.0 / Streamable HTTP layer
src/index.js       Worker entry + AccountStore/WorkspaceStore DOs; tool execution in the caller's DO
wrangler.toml      pinned account, DO classes, observability (no legacy migrations block)
tests/*.test.mjs   29 unit tests with a node:sqlite mock (house pattern)
scripts/mcp_acceptance.py  stdlib two-account live acceptance (48 checks)
```

## Local verification

```bash
cd .github/federation-mcp-candidate
npm test                                   # 29/29 unit tests
node --check src/index.js                  # syntax
# live workerd acceptance (start the worker, then):
WRANGLER_SEND_METRICS=false CI=1 npx wrangler@4.171.0 dev --port 8787 --ip 127.0.0.1
python3 scripts/mcp_acceptance.py --base http://127.0.0.1:8787   # 48/48
```

The acceptance run exercises: health/provenance, anonymous and malformed-token
rejection, two accounts, wrong-password rejection, initialize negotiation, ping,
the 16-tool list, unknown-tool `-32602`, unsupported-method `-32601`, the full
authoring lifecycle, conflict with fresh `current`, review/`baseChanged`,
re-accept with the fresh hash, sources/citations/figures, all three export
formats (sha256/size/ZIP/epub mimetype-first), the honest PDF block, cross-tenant
negatives, revocation, deletion, and cleanup. It is stdlib-only.

## Honest status

- Unit tests: pass (29/29). Live workerd acceptance: pass (48/48) against
  `wrangler dev`, not a deployed URL.
- Not deployed, not pushed by the owner's deploy workflow, not commissioned,
  not routed, no hosted CI yet. A green local suite is not hosted CI, and a
  health check is self-reported provenance, not independent deployment evidence.
- No secrets or commissioning variables are set here. Do not deploy without the
  protected environment and exact-SHA variables described in
  `PRODUCTION-COMMISSIONING.md`.
