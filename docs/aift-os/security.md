# AIFT-OS desktop security model (Phase II)

Scope: the static desktop under `/os/` and the preview page `/gateway/`. Nothing
here changes the homepage or the other published pages.

## Inventory

| Surface | Control | Where |
|---|---|---|
| Page scripts and styles | Enforced CSP on `/os/*` (below); no inline scripts or `style=""` attributes; icon colours set via CSSOM | `_headers`, `os/js/main.mjs` |
| Embedded views | `sandbox="allow-scripts"` by default; `allow-same-origin` only for this site's pages; `allow-popups` only with `network.external` | `os/js/broker.mjs` `sandboxFor` |
| Cross-frame messages | Accepted only from frames the shell created, from the expected origin, with the `{aift:1,type:'publish',topic,data}` shape; everything else is logged and dropped | `validateFrameMessage` |
| App capabilities | Declared + implemented + (for loopback) granted by you; `financial`/`admin`/`device.actuators` never granted | `createBroker` |
| Network | Origin must be in the manifest and in CSP `connect-src`; cross-origin requests omit credentials and refuse redirects; loopback uses `targetAddressSpace:'loopback'` | `broker.fetch` |
| Local AI | Nothing contacts 127.0.0.1 until you allow it; the 8796 gateway uses a device-confirmed pairing code and an origin-bound, revocable bearer token; errors matched on `code`; inference ONLY through the 8796 gateway — the legacy 8794 companion / 8080 server fallbacks were removed from the client (the services on the device are untouched), and the broker, registry builder and CSP refuse every other loopback origin; the gateway's key-protected model server is never called; no API keys | `os/js/apps/aetherion.mjs`, `os/js/gateway.mjs`, `os/js/broker.mjs` |
| Federation MCP | Same-origin only (relative `/mcp/` base, no absolute/third-party option); bearer token re-proven on every request, no cookies; token in broker-namespaced app storage; tool results shown verbatim including tool-level `isError`; three honest states (`unavailable`/`auth-required`/`ready`), never over-claimed; exports (PDF/DOCX/EPUB/Markdown) are deterministic sha256-recorded jobs, no generated images are claimed; the gateway has no shell/git/fs/fetch and cannot reach Federation manuscripts | `os/js/mcp.mjs`, `os/js/apps/aetherion.mjs`, manifest `mcp` block, `.github/federation-mcp-candidate/` |
| Storage | Per-app namespaced keys `aift-os.app.<id>.*`; virtual folder `aift-os.vfs.v1` (256 KiB/file, 2 MiB, 500 entries, `..` refused); *Reset desktop* clears all `aift-os.*` | `broker`, `vfs.mjs`, `session.mjs` |
| Pinned content | Every document and data file is checked against its SHA-256 pin before display; mismatches are shown as failures | `integrity.mjs`, `collection.mjs` |
| Code execution | The only dynamic `import()` is the AetherCoin policy module, after its SHA-256 matches the pin; nothing from other repositories is executed | `os/js/apps/aethercoin.mjs` |
| Gateway | `/gateway/*` has a CSP with no scripts at all | `_headers` |

## CSP (enforced, not Report-Only)

```
default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:;
font-src 'self'; connect-src 'self' http://127.0.0.1:8796
https://raw.githubusercontent.com https://aifreedomtrustfederation.github.io;
frame-src 'self'; worker-src 'self'; manifest-src 'self'; media-src 'self';
object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'
```

Plus `Permissions-Policy` (camera, microphone, geolocation, payment, usb,
serial, hid disabled) and `Cross-Origin-Opener-Policy: same-origin`.

**Production note (owner decision).** On the production zone
(`aifreedomtrust.com`), Cloudflare's bot-detection injects an inline script
(`/cdn-cgi/challenge-platform/...`) into HTML responses. This CSP blocks it on
`/os/` (it is reported as one CSP violation; the desktop still works). Pages.dev
previews have no injection. Options: (a) keep the enforced CSP and accept that
JavaScript detections don't run on `/os/` (recommended); (b) turn off
JavaScript detections for `/os/*` in the zone (a settings change — needs your
approval); (c) weaken to `'unsafe-inline'` (not recommended).

## Negative tests

Unit/integration (`tests/aift-os-phase2.test.mjs`, Node):
undeclared permission/unlisted origin/non-launchable app denied and logged;
financial/admin/actuators never granted even when declared; tampered grant
storage cannot grant non-user permissions; loopback requires an explicit
revocable grant; messaging requires both sides to declare it, size-limited;
postMessage from unknown windows, wrong origins or malformed data rejected;
VFS traversal and quota refused; gateway over-claiming or malformed status
downgraded (ready without health+acceptance); every SPEC §8.8 error `code`
mapped, error text never interpreted; streams without `[DONE]` shown as
interrupted; loopback origins other than the 8796 gateway (8794, 8080,
18080, localhost/[::1]) refused by the broker even when a manifest lists them;
the client source never addresses a legacy port; CSP `connect-src` has exactly
one loopback origin (also `tests/test_os_csp_gateway_only.py` and the registry
builder); denied capability never reported as reachable; CSP has no
`unsafe-*` or wildcards; no inline scripts/styles/eval in the desktop.

Browser (`tests/aift-os-phase2-browser.mjs`, with `_headers` applied):
CSP header present and enforced; no loopback request on load; privilege
escalation from page script refused; postMessage from an unregistered frame
rejected and logged; injected inline script blocked and counted; consent dialog
before any loopback request; only the deliberately injected script violated CSP.
Direct page-script requests to `127.0.0.1:8794`, `:8080`, `:18080` and
`localhost:8796` are blocked by `connect-src` (`securitypolicyviolation` observed).
Gateway-only run (no gateway, decoys on 8794/8080): only 8796 is contacted and the
decoys receive zero requests; with the gateway (emulator or real) only 8796 is
contacted.

## Federation MCP (aift-mcp/0.1) — boundaries

The Booksmith MCP gateway (`aift-mcp-gateway`, candidate
`.github/federation-mcp-candidate/`) and the desktop client (`os/js/mcp.mjs`)
are implemented and locally tested but **not deployed and not routed**; the
Booksmith manifest stays `planned` until the owner commissions the worker and
routes `/mcp/*`.

* **Authentication**: PBKDF2-HMAC-SHA256 with ≥ 100,000 iterations and a per-user
  salt; tokens stored only as hashes, audience-pinned to `aift-mcp`, expiring
  and revocable (logout, deletion, password/account change); login lockout and
  a per-IP registration rate limit. The client sends `Authorization: Bearer`
  only, with `credentials: omit`, and never stores a cookie or an API key.
* **Isolation**: tools execute inside the caller's per-author `WorkspaceStore`
  Durable Object; scope is checked before validation before execution; a
  second author structurally cannot read or accept another author's revisions.
* **Tool surface limits**: no shell, git, filesystem paths, arbitrary HTTP
  fetching, no access to Federation-owned manuscripts; exports are deterministic
  author-owned artifacts (markdown/EPUB/DOCX/PDF, the PDF written in-worker by
  `src/pdf.mjs`); illustrations are author-supplied JPEGs validated by header
  parsing (no image generation is claimed); nothing is published.
* **Public web app**: served same-origin by the gateway (`/`, `/app.js`,
  `/app.css`) under `default-src 'none'; script-src 'self'; connect-src 'self';
  frame-ancestors 'none'`; DOM built with `textContent` only; bearer token in
  `sessionStorage` (tab-scoped), no cookies, no CORS.
* **Aetherion conversation** (`POST /aetherion/v1/message`): commands run
  through a deterministic intent engine that executes only through the
  caller's scoped Booksmith tools in the caller's own workspace (`engine.llm:
  false`). Drafting and open questions use the Worker's Workers AI binding
  (no key; `engine.llm: true` with provider/model), only for an authorized
  author, within a 20-per-hour budget kept in that author's Durable Object;
  model output is staged as a revision proposal and never written without the
  author's "accept the draft". Fallback is the scripted path.
* **Client honesty**: `unavailable` / `auth-required` / `ready` reflect observed
  responses (404 vs 401 vs initialize success); a malformed response or a desktop
  capability refusal is surfaced as such, never as a silent success or a false
  "connected". Tool errors are shown as the gateway returned them, including
  `isError` and `BOOKSMITH_CONFLICT` with its fresh `current` record.
* **Not claimed**: no Cloudflare deployment, no zone routing, no hosted CI yet,
  no production acceptance, no third-party origin, no Federation-owned data.

## Reporting

Security log: System Monitor app. CSP violations are counted in Status.
