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
}
```

Rules: no network origins beyond the manifest's `network.origins`; no external AI
providers or API keys; never report an action as done unless it was done; show
failures as failures.

## 5. System services

* **Registry Health** (`os/js/health.mjs`) measures each entry: HTTP status,
  content type and an expected string for pages; SHA-256 for pinned content; CORS
  status for external sites; builtin module availability. Loopback probes run only
  on user request.
* **Aetherion** (`os/js/aetherion-core.mjs`) talks only to
  `http://127.0.0.1:8080` (`/health`, `/v1/models`, `/v1/chat/completions`, the
  contract defined in AIFT-Runtime). When unreachable it uses a deterministic mode
  that answers only from the registry, system state and the pinned library.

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
