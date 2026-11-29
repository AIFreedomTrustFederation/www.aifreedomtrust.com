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
* **Aetherion** (`os/js/apps/aetherion.mjs`) first looks for the AIFT local
  companion (§5.1) on `http://127.0.0.1:8794`, then for a direct
  llama.cpp-compatible server on `http://127.0.0.1:8080` (`/health`,
  `/v1/models`, `/v1/chat/completions`). Nothing on loopback is contacted until
  you allow it. When neither answers it uses a deterministic mode that answers
  only from the registry, system state and the pinned library, and says so.

### 5.1 AIFT local companion connector — `aift-companion/0.1`

The browser side is `os/js/companion.mjs`; a reference mock that passes the
desktop's acceptance tests is `tests/mock-companion.mjs` (test fixture, not a
product). A native daemon built in AIFT-Runtime / AIFT-OS should match this.

**Transport.** HTTP/1.1 on `127.0.0.1:8794` (default; the model server stays on
`127.0.0.1:8080`). JSON bodies (`content-type: application/json`), UTF-8.
Request bodies ≤ 64 KiB except chat.

| Method | Path | Auth | Response |
|---|---|---|---|
| GET | `/aift/v1/companion` | none | `{protocol: "aift-companion/0.1", name, version, pairing: "code" \| "token-only"}` — no secrets, no status |
| POST | `/aift/v1/pair` | none | body `{client}` → `{pairingId, expiresAt}`; the daemon shows a one-time code **on the device** (terminal, tray or notification), never in the HTTP response |
| POST | `/aift/v1/pair/confirm` | none | body `{pairingId, code}` → `{token, expiresAt, scopes: ["status","chat"]}`; 403 `{error}` on wrong/expired code |
| GET | `/aift/v1/status` | Bearer | status document (below); 401 if the token is unknown/expired |
| POST | `/aift/v1/chat/completions` | Bearer | OpenAI-compatible request/response (`choices[0].message.content`), non-streaming in v0.1; forwards only to the local model server |
| DELETE | `/aift/v1/pair` | Bearer | 204; revokes that token |

**Status document**

```json
{
  "protocol": "aift-companion/0.1",
  "state": "not-installed | installing | initializing | ready | stopped | error",
  "progress": 0.0,
  "message": "human-readable, ≤ 300 chars",
  "runtime": { "name": "llama.cpp", "version": "b1234" },
  "model": { "id": "aetherion", "sha256": "<64 hex>", "sizeBytes": 0, "installed": false, "verified": false },
  "inference": { "ready": false, "openaiCompatible": true },
  "updatedAt": "ISO-8601"
}
```

* `ready` means the model file is installed **and** its SHA-256 matched the
  release manifest **and** a test completion succeeded. The desktop downgrades
  `ready` to *Initializing* unless `model.installed` and `inference.ready` are
  both true; any malformed document is shown as *Error*, never *Ready*.
* `progress` (0..1) is shown only for `installing`. The desktop polls every 3 s
  while `installing`/`initializing`, and only while the Aetherion window is open.

**Security requirements for the daemon (MUST)**

1. Bind `127.0.0.1` only (never `0.0.0.0`, never a public or LAN interface; no
   port forwarding, tunnels or UPnP).
2. Exact-origin allowlist from local config, e.g.
   `https://aifreedomtrust.com`, `https://<preview>.aifreedomtrust.pages.dev`
   only while testing, `http://127.0.0.1:<port>` for local development. Reply
   403 to any other `Origin`. Echo the allowed origin in
   `Access-Control-Allow-Origin` (never `*`), send `Vary: Origin`, never send
   `Access-Control-Allow-Credentials`.
3. Check `Host` is `127.0.0.1:<port>` or `localhost:<port>` (DNS rebinding); 421 otherwise.
4. Preflight (`OPTIONS`): allow `GET, POST, DELETE` and headers
   `authorization, content-type`. Sending `Access-Control-Allow-Private-Network: true`
   is optional (legacy PNA; Chrome's Local Network Access uses a permission prompt instead).
5. Tokens: ≥ 256-bit random, URL-safe (32–512 chars), stored **hashed**,
   expiry ≤ 30 days, bound to the origin that paired, revocable (`DELETE`).
   Auth only via `Authorization: Bearer`; no cookies, no query-string tokens.
6. Pairing codes: 6 digits, single use, expire in 2 minutes, ≤ 5 attempts,
   bound to the requesting origin; rate-limit `/pair`.
7. No external AI APIs or keys. Model and runtime downloads are verified against
   a signed/pinned release manifest before `installed`/`verified` become true.
8. The token unlocks only `status` and `chat`; there is no remote command
   execution, file access or settings endpoint in v0.1.

**Browser flow (what the desktop does)**

1. Aetherion opens in deterministic mode and contacts nothing.
2. *Connect local AI…* shows a consent dialog → on *Allow*, the desktop records
   the `network.loopback-ai` grant and, inside that click, makes the first
   loopback request so Chrome can show its **Local Network Access** prompt
   (`loopback-network` permission). Other browsers may block mixed-content
   `http://127.0.0.1` from an `https` page; that is shown as *Offline/Blocked*.
3. `GET /aift/v1/companion` → *Companion found · not paired* → pairing form:
   request a code, type the code shown on the device, or paste a token issued by
   the daemon's CLI. The token is stored in `aift-os.app.org.aift.aetherion.companionToken`.
4. `GET /aift/v1/status` → chip shows *Not installed / Installing N% /
   Initializing / Ready / Stopped / Error* exactly as validated.
5. *Disconnect & revoke* calls `DELETE /aift/v1/pair`, forgets the token and
   removes the grant.

Chip states and causes: *Not connected* (no grant), *Blocked by browser*
(loopback permission denied and nothing answered), *Offline* (nothing answered),
*Not paired*, *Token rejected*, then the daemon states above.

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
