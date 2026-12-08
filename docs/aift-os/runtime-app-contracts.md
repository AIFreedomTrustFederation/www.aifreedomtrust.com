# AIFT-OS shared runtime and application contracts (v0.1)

This is the single contract every Federation repository, automation engine and
contributor uses to put an application into AIFT-OS. There is **one desktop
shell** (`os/` in this repository) and **one registry**
(`os/data/registry.json`, built by `scripts/build_registry.py`). Extend them; do
not create parallel shells, registries or manifest formats. If the contract
needs to change, change this document, the schema and the builder together in
one reviewed PR and bump `manifestVersion`.

## 1. Components and where they live

| Component | Path | Owner of changes |
| --- | --- | --- |
| Manifest schema `aift.app.json` v0.1 | `os/schema/aift.app.schema.json` (published at `/os/schema/aift.app.schema.json`) | Contract change PRs only |
| Manifests (central, for now) | `federation/manifests/<id>.aift.app.json` | Any repo/engine via PR |
| Registry builder | `scripts/build_registry.py` | Contract change PRs |
| Generated registry | `os/data/registry.json` (never hand-edit) | Builder output |
| Pinned canonical content | `os/content/ai-freedom-trust/` + `os/data/library.json`, via `scripts/pin_library_content.py` | Re-pin PRs |
| Desktop shell | `os/index.html`, `os/os.css`, `os/js/main.mjs`, `os/js/wm.mjs`, `os/js/session.mjs` | UXI work |
| Builtin apps | `os/js/apps/<module>.mjs` exporting `mount(body, ctx)` | App work |
| Health service | `os/js/health.mjs` | System work |
| Aetherion client | `os/js/aetherion-core.mjs` | Intelligence work |
| Tests | `tests/aift-os-core.test.mjs`, `tests/test_build_registry.py`, `tests/aift-os-desktop-browser.mjs` | Everyone |
| CI | `.github/workflows/aift-os-desktop.yml`, deploy gate in `cloudflare-pages-deploy.yml` | Release readiness |
| Ledger | `docs/integration-ledger.md` | Every PR touching AIFT-OS |

## 2. Manifest contract

Every field in the schema is required (use `null`, `[]` or `"none"` when a field
does not apply). Key rules:

* `id` is stable reverse-DNS (`org.aift.<name>`); the file name is `<id>.aift.app.json`.
* `source.commit` is an immutable 40-hex SHA. `"self"` is allowed only for apps
  that ship inside this www.aifreedomtrust.com deployment.
* `entry.kind`:
  * `builtin` — a module in `os/js/apps/` (`entry.module`).
  * `static-view` — same-origin page(s) in this site (`entry.path`, `entry.views[]`).
  * `external-url` — an https site opened in a new tab (never embedded yet).
  * `local-service` — a `http://127.0.0.1:<port>` service on the user's device.
  * `native` — Android/Linux/etc. only; never runs in the browser.
  * `none` — not yet runnable.
* `status` is a *claim*. The builder computes `readiness.effective` and can only
  lower it.
* `permissions[]` uses the closed vocabulary in the schema. `financial`, `admin`
  and `device.actuators` cap readiness at `experimental` and require explicit
  owner approval before any change that grants them.
* `health` must be measurable: `http-get`, `content-hash`, `loopback-probe` or
  `builtin-selftest`. `none` caps readiness at `experimental`.
* `verification.evidence[]` records exact evidence (`ci`, `local-test`,
  `browser-acceptance`, `http-probe`, `content-hash`, `review`) with a date and
  `pass`/`fail`/`pending`.
* `mcp` (optional, v0.1) declares a Federation MCP registration: the
  Streamable HTTP endpoint (`^/mcp/[a-z][a-z0-9-]*/?$`), protocol
  `aift-mcp/0.1`, the auth scopes the author may grant, and the tool surface
  (`name`/`title`/`description`). It is a declaration only: declaring it never
  starts or deploys anything, and the builder additionally requires
  `identity.required` to be `participant` or stronger (an MCP endpoint must
  authenticate its caller).

## 3. Readiness computation (builder)

| Condition | Ceiling |
| --- | --- |
| Builtin module or static-view file missing | planned |
| `entry.kind = none` | planned |
| `external-url` | preview |
| `local-service` | experimental |
| `native` | unavailable |
| `health.kind = none` | experimental |
| No passing evidence (except builtin self-test) | experimental |
| `content-hash` health fails | experimental |
| Privileged permission | experimental |

`readiness.launch` is `builtin`, `window` or `new-tab` only when the effective
status is `available` or `preview`; otherwise `null` and the desktop refuses to
launch it. **Nothing executes merely because it is declared.**

## 4. Builtin app runtime contract (`mount(body, ctx)`)

```js
export async function mount(body, ctx) {
  // body: the window's content element (already in the DOM)
  // ctx.os: shell API — registry, library, state, settings, notify(title, body, level),
  //         openApp(id, {view}), showInfo(id), openDoc(docId), setState(patch), onChange(fn)
  // ctx.app: this app's registry entry (manifest + readiness)
  // ctx.view() / ctx.setView(id): persisted view selection
  // ctx.appState(patch?): small per-app state persisted in the session
  // Capability-gated (each throws CapabilityError and is logged when not allowed):
  // ctx.can(permission) -> boolean
  // ctx.fetch(url, init)            network.same-origin / network.external / network.loopback-ai
  // ctx.storage.get/set/remove(key) storage.local, namespaced aift-os.app.<id>.<key>
  // ctx.subscribe(topic, fn) / ctx.publish(topic, data)   messaging
  // ctx.vfs                          filesystem.read / filesystem.write (device-local virtual folder)
  // ctx.registerFrame(iframe, opaque) frames the shell created, for postMessage validation
}
```

### 4.1 Capability broker (`os/js/broker.mjs`)

* A permission is usable only if it is (a) declared in the app's manifest,
  (b) implemented by the desktop, and (c) for `network.loopback-ai`, granted by
  you in a consent dialog (stored in `aift-os.grants.v1`, revocable in
  Settings, App info and Aetherion's *Disconnect & revoke*).
* `financial`, `admin` and `device.actuators` are **never** granted in the
  browser, regardless of manifest or grant.
* Network: the URL's origin must be listed in the manifest's `network.origins`
  (same-origin is implicit for `network.same-origin`). Same-origin requests use
  `credentials: 'same-origin'`; all others use `credentials: 'omit'` and
  `redirect: 'error'`. Loopback requests add `targetAddressSpace: 'loopback'`.
* Messaging topics match `^[a-z][a-z0-9.-]{0,63}$`; payloads ≤ 64 KiB (JSON).
  Topics in use: `doc.open {docId}` (open a Covenant/BookSmith document),
  `file.open {path}` (Files), `file.drop {name, type, size, text?}` (dropped on a window).
* Every denial is written to the security log (System Monitor).
* iframes get `sandbox="allow-scripts"`; `allow-same-origin` only for this
  site's own pages (`commit: self` + `network.same-origin`); `allow-popups` only
  with `network.external`. `postMessage` is accepted only from a frame the shell
  registered, with the expected origin (`'null'` for opaque frames), shape
  `{aift: 1, type: 'publish', topic, data}`.
* `/os/*` is served with an enforced CSP (see `docs/aift-os/security.md`).

Rules: no network origins beyond the manifest's `network.origins`; no external AI
providers or API keys; never report an action as done unless it was done; show
failures as failures.

## 5. System services

* **Registry Health** (`os/js/health.mjs`) measures each entry: HTTP status,
  content type and an expected string for pages; SHA-256 for pinned content; CORS
  status for external sites; builtin module availability. Loopback probes run only
  on user request.
* **Aetherion** (`os/js/apps/aetherion.mjs`) connects, after your consent,
  **only** to the authenticated **Aetherion gateway** `aetherion-gateway/1` on
  `http://127.0.0.1:8796` (§5.1). There is no other local inference path: the
  former direct fallbacks to the legacy companion (8794) and the legacy
  llama.cpp server (8080) were removed from the desktop (owner direction t44u,
  §5.2). The broker (`LOOPBACK_AI_ORIGINS`), the registry builder and the CSP
  each refuse any other loopback origin. Nothing on loopback is contacted until
  you allow it. When the gateway does not answer, the panel uses a
  deterministic mode that answers only from the registry, system state and the
  pinned library, and says so.

### 5.1 Aetherion gateway connector — `aetherion-gateway/1` (primary)

**Authoritative contract:** AIFT-Runtime `docs/aetherion-bootstrap/SPEC.md` §8
(branch `docs/aetherion-bootstrap-spec`, PR #21; implementation
`runtime/bootstrap/aetherion_bootstrap/gateway.py`, PR #22). This section only
records how the desktop implements it; if they differ, SPEC §8 wins and this
desktop is fixed. Browser side: `os/js/gateway.mjs`. Test emulator:
`tests/mock-gateway.mjs`. Real end-to-end runner: `tests/run-real-gateway-e2e.sh`.

* **Endpoints used:** `GET /aetherion/v1/status` (optional bearer),
  `POST /aetherion/v1/pair/start` (`{}`), `POST /aetherion/v1/pair/complete`
  (`{pairing_id, code}` — exactly 6 digits), `GET /v1/models`,
  `POST /v1/chat/completions` (`stream: true`, `max_tokens: 512`),
  `DELETE /aetherion/v1/pair`. The gateway's own model server (port 18080) is
  key-protected and never called by the desktop.
* **Status:** `protocol` must be `aetherion-gateway/1` (anything else → *Error*).
  The chip shows *Ready* only for `state == "ready"` **and** `health` and
  `accepted` true; `ready` without them is downgraded to *Live* / *Offline*.
  *Live · not accepted* and *Offline · runtime not running* keep the
  deterministic mode; the panel re-checks every 5 s while open.
  `state == "idle"` (the gateway unloaded the model after inactivity or memory
  pressure; `health` is false by design) → *Idle · model resting*. Idle is a
  normal state, not *Error* or *Offline*: an authorized browser stays in local
  mode, the desktop does **not** call `/v1/models` while idle (that would wake
  the model), and the next message is sent as usual — the gateway reloads and
  re-verifies the model (chip *Loading model…*), then the status is re-read
  (normally *Ready*). While *Ready* or *Idle* the panel re-checks every 30 s.
  `authorized: false` → pairing form.
* **Edition badge:** `community` → "Community edition"; `research` →
  "Research edition · non-commercial research/evaluation only" (the notice
  SPEC §8.5 requires); `null` → no badge.
* **Pairing:** consent dialog → `pair/start` from the page origin → the code is
  shown **on the device** only → the user types it → `pair/complete` from the
  same origin → session token (30 days, bound to that exact origin) stored as
  `aift-os.app.org.aift.aetherion.gatewayToken`, sent only as
  `Authorization: Bearer`. *Disconnect & revoke* → `DELETE /aetherion/v1/pair`,
  token and grant forgotten. The gateway **owner token** is never requested or
  accepted by the web page.
* **Errors:** every gateway error body is `{"error", "code"}`; the desktop
  matches on `code` only: `invalid_request`, `invalid_generation_options`,
  `origin_required`, `unauthorized` (token dropped → pair again),
  `origin_not_allowed`, `pairing_failed`, `not_found`, `host_not_allowed`,
  `pairing_rate_limited` (wait ≥ 2 s), `runtime_offline`, `runtime_timeout`,
  `insufficient_resources` (503: an idle model could not be reloaded for lack of
  memory — the message is not lost, the chip stays *Idle*, the user can retry).
  A body without `code` (relayed llama-server error) is reported by HTTP status
  (`http_<status>`), never by its text. A fetch `TypeError` (unreachable, LNA
  denied, or `403 origin_not_allowed`, which has no CORS headers) → truthful
  offline state (deterministic mode; no fallback).
* **Streaming:** SSE `data:` deltas render as they arrive; *Stop* aborts the
  fetch (the gateway closes upstream). A stream that ends without
  `data: [DONE]` is labelled **Interrupted**, not complete.
* **Origins:** the desktop works only from origins the owner allowlists
  exactly in the gateway (`serve --allow-origin https://<exact-host>` or
  `gateway.json`). Production `https://aifreedomtrust.com` /
  `https://www.aifreedomtrust.com` are built in. For a Cloudflare preview, add
  that one preview's exact HTTPS origin; **the `*.aifreedomtrust.pages.dev`
  pattern stays disabled** (owner condition t41u) and the desktop does not rely
  on it. Each origin pairs separately and its token works only from that origin.
* **CSP:** `/os/*` `connect-src` allows exactly one loopback origin,
  `http://127.0.0.1:8796` (the client never uses `localhost:8796`, so it is not
  listed). `8794`, `8080`, `18080` and every other loopback origin are blocked
  (tested in `tests/test_os_csp_gateway_only.py`, `tests/aift-os-phase2.test.mjs`
  and in a real browser by `tests/aift-os-phase2-browser.mjs`).

### 5.2 Removed: direct legacy inference fallbacks (8794, 8080)

Until head `979582d` the desktop fell back to the legacy AIFT companion
(`aift-companion/0.1` on `127.0.0.1:8794`) and to a direct llama.cpp-compatible
server (`127.0.0.1:8080`) when the gateway did not answer. Those client paths,
`os/js/companion.mjs`, the companion token form, the `companionToken` storage key
and their CSP/manifest entries were **removed** (owner direction t44u, Release
Readiness gate "Desktop gateway security"), because they bypassed the gateway's
pairing, origin-bound tokens and model acceptance check.

**The services themselves are not affected.** The owner's existing 8794
companion and 8080 llama.cpp server keep running on the device and are preserved
until their replacements pass physical acceptance (AIFT-Runtime SPEC §8.1;
owner condition t41u). The desktop simply no longer contacts them. A token left
in browser storage by the old companion path is deleted locally on *Disconnect
& revoke* and never sent. Registry Health no longer probes 8080
(`org.aift.runtime.local-inference` has health `none`).

Negative proof in CI (`aift-os-desktop.yml`, step "Gateway-only negative
acceptance"): with no gateway and decoy listeners on 8794 and 8080 that answer
everything with permissive CORS, the desktop must contact only 8796, the decoys
must receive zero requests, and direct page-script requests to 8794/8080/18080
must be blocked by the CSP.

### 5.3 Federation MCP gateway — `aift-mcp/0.1` (Booksmith, first application)

**Status: implemented and locally tested; not deployed and not routed.** The
worker candidate is `.github/federation-mcp-candidate/` (worker
`aift-mcp-gateway`, two SQLite Durable Objects). Deployment, commissioning and
zone routing are owner acts; the manifest for
`org.aift.booksmith-library` keeps `status: planned` until then. The client
module is `os/js/mcp.mjs`, used by the Aetherion panel's "Federation MCP —
Booksmith" section.

* **Transport.** MCP Streamable HTTP over JSON-RPC 2.0, one message per
  `POST /mcp/<app>`, protocol version `2025-06-18`, methods `initialize`,
  `notifications/initialized`, `ping`, `tools/list`, `tools/call`. Errors use
  `-32600` (invalid request), `-32601` (method not found) and `-32602`
  (invalid params/unknown tool); a tool-level failure is an `isError` result
  with structured content, not a protocol error. Sessions are correlation
  handles only — the bearer token is re-proven on every request, so nothing is
  gained by holding a session id. No cookies, no CORS.
* **Accounts.** `POST /accounts/v1/register|login|logout`, `GET /accounts/v1/me`,
  `POST /accounts/v1/delete`. PBKDF2-HMAC-SHA256 (≥ 100,000 iterations), salted
  hashes, tokens stored hashed with an audience of `aift-mcp` and scopes
  `booksmith:read|write|export`; login lockout and a per-IP registration rate
  limit; deletion revokes tokens and purges the author's workspace. Wrong
  credentials and revoked/deleted accounts are `401`; registration collisions
  `409`; abuse `429`.
* **Isolation.** Every tool executes inside the caller's own
  `WorkspaceStore` Durable Object (`idFromName("author:<id>")`). Scope is
  checked before argument validation before execution, and the workspace object
  a handler receives can only contain that author's data — cross-tenant access
  is a structural impossibility, not a check. Revisions mirror the canonical
  Booksmith Runtime: accept requires the base hash, and a stale revision returns
  `409 BOOKSMITH_CONFLICT` with the fresh `current` record (the desktop client
  carries `current` through the Durable-Object hop and the MCP error payload).
* **Tools (20).** `booksmith.list_books … download_export`: books/chapters with
  optimistic revisions and direct `save_chapter` (expected-hash, Runtime save
  semantics), sources/citations, figures with author-supplied JPEG
  illustrations (`attach_figure_image`, `list_figures`, `get_figure`),
  allowlisted job records, deterministic markdown/EPUB/DOCX/PDF exports with
  the illustrations embedded (verified sha256 + structure), and a tool budget
  per author. The PDF is a portable reading PDF written in-worker; LaTeX
  typesetting remains the canonical Booksmith Runtime pipeline.
* **Boundaries (never crossed).** No shell, git, filesystem paths, arbitrary
  fetching, cookie sessions, or access to Federation-owned manuscripts; exports
  are author-owned artifacts and nothing is published. The gateway never
  contacts the local Aetherion gateway (127.0.0.1:8796).
* **Desktop side.** The Aetherion panel shows three honest states —
  `unavailable` (path not routed / nothing answers), `auth-required` (routed,
  sign in), `ready` (initialized + tool list) — with a sign-in/create-account
  control and a tool runner that prints results into the conversation log.
  The token lives in the broker-namespaced app storage
  (`aift-os.app.org.aift.aetherion.mcpToken`), sent only as `Authorization:
  Bearer` with `credentials: omit`; the base is the relative same-origin path
  `/mcp/booksmith` only, so the `/os/` CSP (`connect-src 'self'`) needs no
  change. A desktop refusal (undeclared permission) is shown as *Blocked by the
  desktop*, never as "unavailable".
* **Manifest and builder.** `federation/manifests/org.aift.booksmith-library.aift.app.json`
  carries the `mcp` block (20 tools, scopes, endpoint) with
  `identity.required: "participant"` and `storage.kind: "server"`; the registry
  builder validates the block (endpoint pattern, scope allowlist, unique
  well-formed tools, and identity `participant` or stronger) and passes it
  through to `os/data/registry.json`. The Aetherion manifest declares the
  same-origin permission and `network.origins: ["self", "http://127.0.0.1:8796"]`.
* **Evidence today.** Local unit tests (37 gateway + 10 client), a two-account
  workerd acceptance run (62/62, including illustrations, all four exports,
  Aetherion, the web app CSP, cross-tenant negatives, revocation and deletion),
  an official MCP SDK client handshake, epubcheck and a Playwright web
  end-to-end are recorded in the integration ledger (Entry 6). Live production
  acceptance is recorded there only once the worker is commissioned.

## 6. Hosting boundary

The desktop is static files on Cloudflare Pages: no server code, no secrets, no
privileged services. Authentication, personal data, infrastructure
administration (VPS, AIFT-OS daemon), financial features and physical actuation
stay outside this site until a governed API boundary exists and the owner
approves it. Proposed hostnames (`os.`, `apps.`, `api.`, `ai.`, `vps.`) are not
configured and need explicit DNS approval.

## 7. Coordination between automation engines

* One PR per change; never push to `main` directly for AIFT-OS changes; never
  merge architecture or security changes without owner review.
* Before starting, read `docs/integration-ledger.md` and open PRs touching `os/`,
  `federation/` or `scripts/build_registry.py`; extend the existing branch/PR
  instead of starting a competing one.
* Suggested ownership: UXI → `os/` shell and visual design; Continuous
  Engineering → manifests and app integration; Release Readiness → CI, preview
  acceptance and the ledger's evidence table; Embodied Frontier → native/hardware
  manifests (always `native`/`unavailable` in the browser; actuation disabled).
* Every PR updates `docs/integration-ledger.md` with exact head SHA and evidence.
