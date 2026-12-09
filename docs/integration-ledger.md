# AIFT-OS integration ledger

Shared, append-only record for every change that touches AIFT-OS (`os/`,
`federation/manifests/`, `scripts/build_registry.py`,
`scripts/pin_library_content.py`). Humans and automation engines read this first
and extend the existing shell, registry and PRs instead of creating competing
ones. Contracts: [`docs/aift-os/runtime-app-contracts.md`](aift-os/runtime-app-contracts.md).
How to add an app: [`docs/aift-os/adding-an-app.md`](aift-os/adding-an-app.md).

**Rule for entries:** record the exact commit the evidence was produced on. A
commit that only edits this ledger does not change the site; verify with
`git diff <evidence-commit> HEAD --stat` (it must list only
`docs/integration-ledger.md`), and CI re-runs on every head regardless.

---

## Entry 1 — Phase 1: discovery, manifest/registry, first Universal Desktop slice

| Field | Value |
| --- | --- |
| PR | [#69](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/pull/69), branch `feat/aift-os-phase1-desktop`, base `main` @ `6d3a67a` |
| Evidence commit (exact head when tested) | `4b71708238eca68b13d9eb8a05bf15c325dc0237` |
| Commits | `438579b` feature · `5edd229` CodeQL fix (slugify) · `4b71708` acceptance evidence recorded in manifests · next commit: this ledger only |
| Merge status | **Open. Do not merge without owner review** (site architecture change). Not deployed to production. |
| Preview (immutable, head `4b71708`) | https://a3f6990d.aifreedomtrust.pages.dev/os/ |
| Preview (branch alias, moves with the branch) | https://feat-aift-os-phase1-desktop.aifreedomtrust.pages.dev/os/ |
| Recorded | 2026-11-28 (America/Los_Angeles) |

### Exact-head test evidence (head `4b71708`)

| Check | Result | Where |
| --- | --- | --- |
| All PR check runs | 11 genuine checks pass + 2 skipped reviews (Devin, CodeRabbit — recorded as skipped, not as completed independent reviews). Genuine checks include CodeQL actions/JS/Python, Validate public site, Deploy to Cloudflare Pages + smoke check, AIFT-OS contracts, AIFT-OS browser | PR #69 checks |
| `AIFT-OS desktop` workflow | success — run [46237409557](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/46237409557) (tested PR merge commit `0585e17` = head `4b71708` on base `6d3a67a`) | GitHub Actions |
| `scripts/build_registry.py --check` | 22 manifests valid, registry current (6 available · 3 preview · 1 experimental · 10 planned · 2 unavailable) | CI + local |
| `scripts/pin_library_content.py --check` | 14/14 documents match `AI-Freedom-Trust@0a1d7738ebd0` | CI + local |
| `python -m unittest tests.test_build_registry` | 11 tests OK | CI + local |
| `python -m unittest discover -s tests` | 55 tests OK (existing 44 + 11 new) | Portal Validation + deploy gate |
| `node --test tests/aift-os-core.test.mjs` | 10/10 pass | CI + local |
| Browser acceptance in CI (local static server, staged `_site`) | 43/43 checks pass (desktop 1440×900: 34, Pixel 7: 9) | run 46237409557 artifact `aift-os-acceptance` |
| Browser acceptance on Cloudflare preview `a3f6990d` (deployed with `--commit-hash 4b71708238eca68b13d9eb8a05bf15c325dc0237`) | **43/43 pass**: launch, Living Universe view switch, Library SHA-256 render, focus/drag/keyboard move/maximize/restore/minimize/dock-restore/close, permissions dialog, Ctrl+K palette, Registry Health (7/7 same-site entries pass; 14/14 hashes), Aetherion truthful deterministic mode, launcher readiness, notifications, session restore after reload, reduced motion, high contrast, accessible names, Pixel 7 full-screen/one-app-at-a-time/Home/dock/no overflow, **0 JS errors, 0 same-origin HTTP errors** on both | `tests/aift-os-desktop-browser.mjs` run from the operator box, 2026-11-28 ~11:17 PM PT |
| Existing public pages on preview `819cedf9` (head `5edd229`, same public files) | 38 page loads (19 pages × desktop/Pixel 7), 0 JS errors, no mobile overflow; `/atlas` has an iframe with no `src` that is identical on production (pre-existing, not a regression) | operator box |

### Readiness per app (effective = computed by the builder)

| App id | Name | Repository | Declared | Effective | Launch |
| --- | --- | --- | --- | --- | --- |
| `org.aift.app-center` | App Library | www.aifreedomtrust.com | available | **available** | builtin |
| `org.aift.covenant-library` | Covenant Library | AI-Freedom-Trust | available | **available** | builtin |
| `org.aift.living-universe` | Living Universe | www.aifreedomtrust.com | available | **available** | window |
| `org.aift.system.health` | Registry Health | www.aifreedomtrust.com | available | **available** | builtin |
| `org.aift.system.settings` | Settings | www.aifreedomtrust.com | available | **available** | builtin |
| `org.aift.system.status` | System Status | www.aifreedomtrust.com | available | **available** | builtin |
| `org.aift.aetherion` | Aetherion | www.aifreedomtrust.com | preview | **preview** | builtin |
| `org.aift.biozone` | BioZone | biozone-harmony-boost | preview | **preview** | new-tab |
| `org.aift.booksmith-studio` | BookSmith Studio | booksmith-ai | preview | **preview** | new-tab |
| `org.aift.runtime.local-inference` | Aetherion Local Runtime | AIFT-Runtime | experimental | **experimental** | — |
| `org.aift.control-plane` | AIFT-OS Control Plane | AIFT-OS | experimental | **planned** | — |
| `org.aift.aethercoin-research` | AetherCoin Research | Aether_Coin_biozonecurrency | experimental | **planned** | — |
| `org.aift.governance` | Aetherian Governance | AetherianGovernance | planned | **planned** | — |
| `org.aift.app-forge` | App Forge | AIFT-Forge | experimental | **planned** | — |
| `org.aift.booksmith-library` | BookSmith Library | BookSmith-Federation-OS | planned | **planned** | — |
| `org.aift.cloud-foundry` | Cloud App Foundry | VPS | planned | **planned** | — |
| `org.aift.commerce` | Federation Commerce | capital-city-provisions | planned | **planned** | — |
| `org.aift.model-registry` | Model Registry | TheMindofAll | planned | **planned** | — |
| `org.aift.openmontage` | OpenMontage Studio | OpenMontage | planned | **planned** | — |
| `org.aift.trust-genesis` | Trust Genesis | AIFT-Genesis | planned | **planned** | — |
| `org.aift.latex-check` | ChkTeX | chktex | planned | **unavailable** | — |
| `org.aift.mobox` | MoBox Compatibility | mobox | unavailable | **unavailable** | — |

Repository-level readiness (0–3) for all 22 repos: [`docs/federation-inventory.md`](federation-inventory.md).

### Open blockers (need owner decisions)

1. **Merge of PR #69**: architecture change, needs owner review. Nothing here deploys to production until it is merged.
2. **Aether_Coin_biozonecurrency GitHub Pages claims the custom domain `aifreedomtrust.com`** (HTTPS not enforced, status null). It conflicts with the Cloudflare apex. Removing it is a repo settings change that needs approval.
3. **Licenses**: 14 of 22 repos have no license file (including this one and AI-Freedom-Trust, whose doctrine the Library republishes). AIFT-OS declares MIT only in package.json.
4. **Local Aetherion from the hosted site**: browsers may block `https://…` → `http://127.0.0.1:8080` (Private/Local Network Access prompts, CORS). It was not verified with a real server in this cycle. Needs a physical check on the owner's device with `llama-server --cors`, or equivalent.
5. **No CSP yet** on the site, so "network" permissions are declared and explained but not browser-enforced (see `_headers` note).
6. **Proposed hostnames** (`os.` etc.) and replacing the homepage with the gateway both need DNS/production approval.

### Next actions (highest priority first)

1. Owner review of #69. Then decide on merge and whether `/os/` should be linked from the homepage.
2. Registry discovery from repo-root `aift.app.json` files (each repo declares, builder pins, the central list becomes a cache) plus a scheduled re-pin PR.
3. Content-Security-Policy for `/os/` (connect-src self, raw.githubusercontent.com, 127.0.0.1:8080, aifreedomtrustfederation.github.io) to enforce manifest network permissions.
4. Next repo-backed vertical slices: BookSmith Studio embedded read-only, Trust Genesis schema explorer (AIFT-Genesis schemas, no identity writes), AetherCoin protocol simulation (education only).
5. Verify Aetherion local inference on the owner's device and record evidence here.
6. Public gateway draft at `/gateway/` per `docs/aift-os/public-gateway-plan.md`.
7. Workspaces/tiling/split view and a file/document manager (Directive §IV items not in this slice).

### Not claimed

No native OS, installation, sync, sign-in, identity, financial, robotics or hardware capability exists in this slice. The Aetherion panel was verified only in deterministic mode. External apps (BookSmith Studio, BioZone) open their own sites in a new tab and are not sandboxed or reviewed inside AIFT-OS.

---

## Entry 2 — Phase II: security hardening, local companion connector, verified apps, desktop features, gateway preview

| Field | Value |
| --- | --- |
| PR | [#69](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/pull/69) (same branch `feat/aift-os-phase1-desktop`, no competing shell/registry/contract), base `main` @ `6d3a67a` |
| Evidence commit (exact head when tested) | `b92ca89fd8dc23a5e1c52809f9f1f3ddb61c03a7` |
| Commits | `b92ca89` Phase II · next commit: this ledger only (verify `git diff b92ca89 HEAD --stat`) |
| Merge status | **Open. Hold merge** until owner preview acceptance, security sign-off and licensing authorization. Not deployed to production. No DNS, settings or financial changes. |
| Preview (immutable, head `b92ca89`) | https://8b878abc.aifreedomtrust.pages.dev/os/ · https://8b878abc.aifreedomtrust.pages.dev/gateway/ |
| Preview (branch alias) | https://feat-aift-os-phase1-desktop.aifreedomtrust.pages.dev/os/ · `/gateway/` |
| Recorded | 2026-11-29 ~12:47 AM PT |

### Exact-head test evidence (head `b92ca89`)

| Check | Result | Where |
| --- | --- | --- |
| PR check runs | **11 genuine checks pass + 2 skipped reviews** (Devin: "trial expired"; CodeRabbit: "manual review required") — skipped reviews are not independent reviews | PR #69 checks |
| `AIFT-OS desktop` workflow | success — run [46243856785](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/46243856785) | GitHub Actions |
| `build_registry.py --check` | 29 manifests valid; 6 available · 10 preview · 1 experimental · 10 planned · 2 unavailable | CI + local |
| `pin_federation_data.py --check` / `pin_library_content.py --check` | all pinned files match (BookSmith, Genesis, AetherCoin, Mysterion, Forge; Library 14/14) | CI + local |
| `python -m unittest discover -s tests` | 70 OK (incl. 26 registry builder tests) | CI + local |
| `node --test` core / Phase II | 10/10 · 21/21 (broker, negatives, VFS, WM, JSON Schema, AetherCoin parity, companion with mock daemon, WebGPU eval, Mysterion, pins, CSP) | CI + local |
| Browser, CI (header-aware server, enforced CSP, mock companion) | Phase 1 suite 43/43 · Phase II suite **40/40** incl. companion pairing → Installing 50% → Ready → chat → revoke | run 46243856785 |
| Browser, Cloudflare preview `8b878abc` | Phase 1 suite **43/43** · Phase II suite **35/35** (no companion; the https→loopback path needs a real device) — desktop, Pixel 7, reduced motion; 0 JS errors; CSP header verified | operator box, 2026-11-29 ~12:45 AM PT |
| 19 public pages non-regression on `8b878abc` | 38 page loads (desktop + Pixel 7): all HTTP 200, 0 JS errors, no mobile overflow; `/atlas` iframe without `src` is pre-existing (same as Entry 1) | `accept.mjs`, operator box |

### What changed (short)

* **Security**: enforced CSP on `/os/*`, script-free CSP on `/gateway/*`; iframe sandbox policy; postMessage validation; capability broker with user grants; negative tests. See [`aift-os/security.md`](aift-os/security.md).
* **Aetherion**: `aift-companion/0.1` connector (127.0.0.1:8794, pairing code → bearer token, Chrome Local Network Access consent, exact-origin CORS, no keys), truthful status chip, direct 127.0.0.1:8080 fallback, deterministic offline mode, WebGPU/WASM detection-only. Contract: [`runtime-app-contracts.md` §5.1](aift-os/runtime-app-contracts.md). Device checklist: [`aetherion-device-checklist.md`](aift-os/aetherion-device-checklist.md). In-browser inference: [plan, deferred](aift-os/in-browser-inference.md).
* **Apps (read-only, pinned + hash-verified)**: BookSmith Reader, Genesis Schema Explorer, AetherCoin Simulator (education only, no money), Mysterion graph, Forge Discovery, Files (device-local), System Monitor. Evidence: local tests (2026-11-29) → effective *preview*.
* **Desktop**: 4 workspaces, snap/tile, drag-and-drop (icons → workspaces/windows, files in/out), broker messaging (`doc.open`, `file.open`, `file.drop`), Alt+Shift shortcuts; mobile/zoom/reduced motion unchanged.
* **Registry**: repo-owned `aift.app.json` discovery at pinned SHAs (`--discover`; all 16 pinned repos currently have none), stale/failed-evidence, API-version and dependency ceilings.
* **Gateway**: `/gateway/` preview, plain language, *Launch AIFT-OS* link; homepage unchanged.
* **Prepared, not applied**: domain removal ([`domain-reconciliation.md`](aift-os/domain-reconciliation.md)); licensing framework ([`licensing.md`](aift-os/licensing.md)).

### Rollback

* PR not merged → nothing to roll back in production. To drop Phase II from the PR: `git revert b92ca89` on the branch (new commit, no force-push).
* If merged later: revert the merge commit on `main` via a PR; Cloudflare Pages redeploys the previous files. `/os/` and `/gateway/` are additive; the homepage and 19 pages are unchanged.
* CSP only: remove the `/os/*` and `/gateway/*` blocks in `_headers` (or switch to `Content-Security-Policy-Report-Only`).
* Browser state: *Settings → Reset desktop* clears all `aift-os.*` keys (grants, tokens, virtual folder).

### Open blockers / decisions needed

1. Merge hold (owner preview acceptance, security sign-off, licensing authorization).
2. Apply the domain removal (`cname: null` on Aether_Coin_biozonecurrency Pages) — approved in principle, needs explicit go.
3. Production CSP vs Cloudflare JS detections inline script on `/os/` (keep enforced — recommended; or a zone setting change, which needs approval).
4. Licensing: authorize per-repo licences (no LICENSE files added, nothing relicensed in this PR).
5. Real-device Aetherion verification with the native companion (checklist).

### Deferred

Per-repo `aift.app.json` PRs (documented how; none opened) · IndexedDB-backed VFS · in-browser inference · BioZone/BookSmith Studio stay external new-tab previews · streaming chat in the companion protocol.

### Not claimed

No local inference was verified on a real device; the companion path was verified only against the mock daemon in CI/local. No deployment to production, no DNS change, no financial capability.

---

## Entry 3 — Aetherion connector switched to the AIFT-Runtime gateway (`aetherion-gateway/1`, 127.0.0.1:8796); legacy 8794/8080 kept

| Field | Value |
| --- | --- |
| PR | [#69](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/pull/69), branch `feat/aift-os-phase1-desktop` |
| Evidence commit (exact head when tested) | `f51e6b6b15601083beb9e415434bb0c54e8758ed` |
| Commits | `f51e6b6` gateway connector · next commit: this ledger only (verify `git diff f51e6b6 HEAD --stat`) |
| Contract | AIFT-Runtime `docs/aetherion-bootstrap/SPEC.md` §8 (PR #21 branch @ `2445bb5`), implementation `gateway.py` (PR #22 @ `6d0e49d`) |
| Approvals | Switch approved by the owner (t39s337); owner conditions t41u applied: exact HTTPS preview origins only (no `*.pages.dev` pattern), error bodies matched on `code`, **8080 and 8794 compat paths preserved** until the gateway passes physical acceptance |
| Merge status | **Open. Hold merge.** No production, DNS, settings or financial change. |
| Preview (immutable, head `f51e6b6`) | https://b373263a.aifreedomtrust.pages.dev/os/ · https://b373263a.aifreedomtrust.pages.dev/gateway/ |
| Recorded | 2026-11-29 ~1:50 AM PT |

### What changed

* `os/js/gateway.mjs`: status (`ready` only with `health` + `accepted`, otherwise *Live* / *Offline*), edition badge (Community / Research with the non-commercial notice), device-confirmed 6-digit pairing → origin-bound bearer token, `DELETE` revoke, SSE streaming with **Stop**, streams without `[DONE]` shown as **Interrupted**, every SPEC §8.8 error matched on `code` (never on text).
* Order: gateway 8796 first; **legacy** AIFT companion 8794 (`aift-companion/0.1`, incl. token paste) and direct server 8080 are tried only when 8796 does not answer. Nothing was removed for them. The gateway's key-protected model server is never called.
* CSP `connect-src` adds `http://127.0.0.1:8796` (keeps 8794, 8080). New manifest `org.aift.runtime.aetherion-gateway` (pinned to AIFT-Runtime `6d0e49d`, effective *experimental*); `org.aift.runtime.local-inference` kept and labelled legacy 8080.
* Tests: gateway emulator `tests/mock-gateway.mjs` (SPEC §8 codes, offline → live → ready), legacy companion browser run, real-gateway runner `tests/run-real-gateway-e2e.sh` (local only).
* Docs: `runtime-app-contracts.md` §5.1 gateway / §5.2 legacy companion / §5.3 legacy 8080; device checklist; security inventory.

### Exact-head test evidence (head `f51e6b6`)

| Check | Result | Where |
| --- | --- | --- |
| PR check runs | **11 genuine checks pass + 2 skipped reviews** (Devin, CodeRabbit) | PR #69 checks |
| `AIFT-OS desktop` workflow | success — run [46248945405](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/46248945405) | GitHub Actions |
| Registry | 30 manifests valid; 6 available · 10 preview · 2 experimental · 10 planned · 2 unavailable | CI + local |
| Unit | Python 70 OK · Node core 10/10 · Phase II 26/26 (gateway status/edition/pairing/429/403/401/400/421/503/504 codes, code-not-text, SSE split chunks, Stop, interrupted, legacy companion + 8080 kept) | CI + local |
| Browser, CI | Phase 1 43/43 · Phase II with **gateway emulator 45/45** · **legacy companion 8794 compat 40/40** | run 46248945405 |
| **Real gateway end-to-end (local, operator box)** | **43/43**: real AIFT-Runtime gateway (PR #22 @ `6d0e49d`) + llama.cpp `b12843` + Qwen2.5-0.5B-Instruct Q4_K_M (community, Apache-2.0, sha256 `74a4da8c…`, startup self-test passed). Not paired → wrong code refused → paired → Ready → streamed reply → Stop → full reply → only 8796 contacted → revoke. Loopback page origin `http://127.0.0.1:4179` (no LNA prompt); **not** a device test | `tests/run-real-gateway-e2e.sh`, 2026-11-29 ~1:30 AM PT |
| Cloudflare preview `b373263a` | Phase 1 43/43 · Phase II 35/35 (no gateway reachable from the box's browser to an https page; nothing claimed) · CSP `connect-src` verified | operator box, ~1:48 AM PT |
| 19 public pages on `b373263a` | 38 loads, all 200, 0 JS errors, no mobile overflow; `/atlas` iframe without `src` pre-existing | `accept.mjs` |

### Not claimed

No physical/device acceptance yet (checklist: `docs/aift-os/aetherion-device-checklist.md`). No CI run of the real gateway (it needs the runtime build + a 491 MB model; CI uses the emulator). The real run was with the 0.5B community model only.

### Rollback

`git revert f51e6b6` on the branch restores the companion-first connector (no force-push). CSP: drop `http://127.0.0.1:8796` from `_headers`.

## Entry 4 — Desktop gateway security: gateway-only local inference (CSP `connect-src` loopback = `127.0.0.1:8796` only; 8794/8080 client fallbacks removed)

Supersedes the "legacy 8794/8080 kept" parts of Entry 3 **for the desktop client only**.

| Field | Value |
| --- | --- |
| PR | [#69](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/pull/69), branch `feat/aift-os-phase1-desktop` |
| Evidence commit (exact head when tested) | `b11db8a91204cddc2226169f0a8d7ddac5b10c26` (parent `979582d`) |
| Commits | `b11db8a` gateway-only fix · next commit: this ledger only (verify `git diff b11db8a HEAD --stat`) |
| Direction | Owner Release Readiness review t44u, gate **"Desktop gateway security"** (was BLOCKED at `979582d`). The owner's existing 8794 companion and 8080 llama.cpp services are **not** stopped, changed or contacted by this work (t41u: preserved until their replacements pass physical acceptance) — only the desktop's fallback path is gone |
| Coordination | `git fetch` before push: no new commits from other engines on the branch; normal push, no force-push |
| Merge status | **Open. Hold merge.** No production deploy, DNS or settings change. |
| Preview (Pages preview only, head `b11db8a`) | https://645e2194.aifreedomtrust.pages.dev/os/ · branch alias https://feat-aift-os-phase1-desktop.aifreedomtrust.pages.dev/os/ |
| Recorded | 2026-11-29 ~8:50 AM PT |

### CSP diff (`_headers`, `/os/*`, `connect-src`)

```diff
- connect-src 'self' http://127.0.0.1:8796 http://127.0.0.1:8794 http://127.0.0.1:8080 https://raw.githubusercontent.com https://aifreedomtrustfederation.github.io;
+ connect-src 'self' http://127.0.0.1:8796 https://raw.githubusercontent.com https://aifreedomtrustfederation.github.io;
```

The only loopback origin is the authenticated gateway `http://127.0.0.1:8796`. `localhost:8796` is not listed (the client never uses it). `18080` (key-protected model server behind the gateway) was never listed. All other directives unchanged. Served header on the preview verified with `curl -I` (identical on the immutable URL and the branch alias).

### What was removed / changed

* Client: `os/js/companion.mjs` (legacy `aift-companion/0.1` connector, 8794) deleted; legacy direct 8080 probe/chat (`AETHERION_BASE`, `LEGACY_DIRECT_BASE`, `probe`, `chat`) removed from `os/js/aetherion-core.mjs`; companion token form, legacy pairing/states and every fallback branch removed from `os/js/apps/aetherion.mjs`. With no gateway the panel stays in deterministic mode and says so. A leftover `companionToken` in browser storage is only deleted locally on revoke, never sent.
* Broker: `LOOPBACK_AI_ORIGINS = {http://127.0.0.1:8796}` — any other loopback origin is refused and logged even if a manifest lists it.
* Registry: builder rejects a manifest whose `network.origins` lists a loopback origin other than the gateway; `org.aift.aetherion` origins are `[8796]` only; `org.aift.runtime.local-inference` health is `none` (Registry Health no longer probes 8080). 30 manifests, counts unchanged.
* Tests: `tests/mock-companion.mjs` removed; `tests/legacy-port-decoy.mjs` added (permissive-CORS listeners on 8794/8080 that record every hit); `tests/test_os_csp_gateway_only.py` added; CI step "Legacy compat acceptance" replaced by "Gateway-only negative acceptance" (fails if the decoys receive any request).
* Docs: `runtime-app-contracts.md` §5 / §5.2 (removed paths), `security.md`, `aetherion-device-checklist.md` (step 15 now checks that no request goes to 8794/8080).

### Exact-head test evidence (head `b11db8a`)

| Check | Result | Where |
| --- | --- | --- |
| PR check runs | **11 genuine checks pass + 2 skipped reviews**: CodeRabbit "Review skipped: manual review required", Devin "Full review skipped: trial expired" — recorded as **skipped**, not as reviews | PR #69 checks |
| `AIFT-OS desktop` | success — run [46285751799](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/46285751799): Phase 1 43/43 · Phase II gateway emulator 46/46 · **gateway-only negative 41/41, decoy hits 0** | GitHub Actions |
| Other workflows | Portal Validation [46285751789](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/46285751789) · Living Universe [46285751781](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/46285751781) · Evidence Odyssey [46285751787](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/46285751787) · Cloudflare Pages deploy (preview) [46285751807](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/46285751807) · CodeQL — all success | GitHub Actions |
| Unit (local + CI) | Python 74 OK (incl. CSP gate and registry loopback guard) · Node Phase II + core 36/36 (source scan: no `host:8794/8080/18080` in `os/js`; broker refuses 8794/8080/18080/localhost/other loopback even when a manifest lists them, no fetch reaches the network, refusals logged; registry never probes 8080; CSP) | local, 2026-11-29 ~8:45 AM PT |
| Browser CSP negative | page-script `fetch` to `127.0.0.1:8794`, `:8080`, `:18080` and `localhost:8796` → `TypeError` + `securitypolicyviolation` for each | CI + local + preview |
| **Negative control (old head `979582d`, decoy mode)** | **35/41 — 6 FAIL**: old client hit the 8794 and 8080 decoys (incl. `/v1/chat/completions`), reported "Connected to a legacy local model server", old CSP allowed the fetches. Proves the tests discriminate | local |
| Cloudflare preview `645e2194` | gateway-only decoy run from the box's browser: **41/41, decoy hits 0**; CSP header as above; `/os/js/companion.mjs` no longer served (falls back to HTML) | operator box, ~8:47 AM PT |
| **Real gateway end-to-end (local, operator box)** | **44/44** at exact head `b11db8a`: real AIFT-Runtime gateway (PR #22 @ `e25cd3b`) + Qwen2.5-0.5B-Instruct (community). Ready only with health + acceptance → streamed reply → Stop → full reply → **only 127.0.0.1:8796 contacted** → revoke. Loopback page origin (no LNA prompt); **not** a device test. All test ports closed afterwards | `tests/run-real-gateway-e2e.sh`, ~8:48 AM PT |

### Not claimed

No physical/device acceptance (checklist `docs/aift-os/aetherion-device-checklist.md`). No bot code review (both skipped). The 8794/8080 services on the owner's device were not exercised or modified; the box had none running (decoys only, test-only, stopped afterwards).

### Follow-up

AIFT-Runtime #22 now can report runtime `state: "idle"` (commit `edfed3d`); `os/js/gateway.mjs` does not yet map it and would show it as an unknown state. Not changed here (out of scope).

### Rollback

`git revert b11db8a` (no force-push) restores the 8794/8080 client fallbacks and their CSP entries.

---

## Entry 5 — Federation MCP gateway (`aift-mcp/0.1`): Booksmith first — client, registration, acceptance (not deployed)

> Superseded for commissioning and rollback by Entry 6. The SHAs in this entry are feature-branch commits; they are not on `main` and cannot be deployed by `federation-mcp-deploy.yml`.

| Field | Value |
| --- | --- |
| PR | none (standing rule: no new PRs). Branch `feat/aetherion-mcp-booksmith`, base `main` @ `595d6970d3d6e38c49112158185afce689ea45ea` |
| Evidence commit (exact head when tested) | `53553c37a56d48820dee8df58ab48fdf65ea4e24` |
| Commits | `c4401f0` feature (gateway candidate, acceptance, client, manifests, docs, workflows) · `53553c3` lazy MCP probe fix · next commit: this ledger only |
| Merge status | Not merged, not deployed, not commissioned. Branch pushed; hosted CI green on the exact head (run 48028663492). No PR opened (standing rule); merge/routing remain owner/Grok acts. |
| Recorded | 2026-12-08 (UTC) |

### Exact-head test evidence (head `53553c3`)

| Check | Result | Where |
| --- | --- | --- |
| Hosted `AIFT-OS desktop` (contracts + browser) | **success** — run [48028663492](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/48028663492): contracts success (new MCP candidate `npm test` + `wrangler deploy --dry-run` steps green); browser success — desktop **43/43**, Phase II **54/54**, gateway-only negative **42/42** | GitHub Actions, head `53553c3` |
| First hosted run on `c4401f0` | run [48022883623](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/48022883623): browser failed one check — 3 same-origin 404 `/mcp/booksmith` from the load-time MCP probe (the gateway is unrouted); fixed by lazy probing in `53553c3` | GitHub Actions |
| Gateway unit tests (`node --test tests/*.test.mjs`) | **29/29 pass** — accounts, cross-tenant isolation, conflict-with-current, scope enforcement, exports/zip, budget, validation | local |
| Live workerd acceptance (`wrangler dev` :8787) | **48/48 pass** — lifecycle, `BOOKSMITH_CONFLICT` + fresh `current`, review/`baseChanged`, re-accept, sources/citations/figures, all three exports (sha256/size/ZIP/epub mimetype-first), pdf-blocked, cross-tenant negatives, revocation, deletion, cleanup. Two real defects found and fixed here: `current` dropped across the DO error hop, and markdown mimeType `text/markdown; charset=utf-8` vs the contract's `text/markdown` | local, `mcp-acceptance-run2.txt` |
| Desktop MCP client unit tests (`tests/aift-os-mcp.test.mjs`) | **10/10 pass** — probe states, 404/401 routing, ready, rejected-token clearing, malformed tools/results, token storage, same-origin/cookie-less/bearer-only, manifest schema (16 tools, root closed) | local |
| Desktop node suites (core + phase2 + mcp) | **50/50 pass** | local |
| `python -m unittest discover -s tests` | **113 tests OK** (incl. 5 new MCP manifest/builder tests) | local + CI contracts |
| `python scripts/build_registry.py --check` | 30 manifests valid, registry current (6 available · 10 preview · 2 experimental · 10 planned · 2 unavailable); `mcp` block passed through for Booksmith | local + CI |
| Sitemap / published site / diff gate | sitemap current (212 pages); published-site 214 pages / 5670 references; `git diff --check` clean | local |

### Not claimed

- **Not deployed, not commissioned, not routed.** No protected-environment approval, no `MCP_APPROVED_SHA`/`MCP_CONFIRMED_LIFECYCLE`, no `MCP_CLOUDFLARE_DEPLOY_TOKEN`, no zone change, no production traffic. The workers.dev URL does not exist yet.
- The directive's release gate is **not met**: no two independent test users, no live production HTTPS acceptance, and no PDF export — the gateway honestly returns `blocked` (no rendering backend was commissioned). PDF remains an explicit non-goal until a commissioned isolated Booksmith execution backend exists.
- The desktop panel's sign-in / create-account / sign-out / tool-run path is unit-tested with mocks, **not browser-e2e tested** (the endpoint is unrouted in CI, and the strict "0 same-origin HTTP errors" check would flag a load-time probe — hence lazy probing). `federation-mcp-acceptance.yml` is added but not dispatched (nothing deployed to accept).
- No PR and no merge; the owner/Grok merge through the protected process.

### Follow-up

Owner commissioning, exactly: create secret `MCP_CLOUDFLARE_DEPLOY_TOKEN` (or consciously reuse the verifier token); set repo vars `MCP_APPROVED_SHA` and `MCP_CONFIRMED_LIFECYCLE=declarative-sqlite`; `gh workflow run federation-mcp-deploy.yml -f sha=53553c37a56d48820dee8df58ab48fdf65ea4e24 -f confirm=DEPLOY`; then `python3 scripts/mcp_acceptance.py --base https://aift-mcp-gateway.aifreedomtrust.workers.dev --expect-commit <sha>`; then dispatch `federation-mcp-acceptance.yml`; only then route `/mcp/*` on the zone (owner act). After a live deployment: browser-e2e the MCP panel (open section, sign in, `booksmith.list_books`, conflict re-accept) and run the directive's two-user release gate; decide the PDF backend separately.

### Rollback

`git revert --no-edit c4401f0 53553c3` (no force-push) removes the feature and the lazy-probe fix; manifests, registry and docs revert with them. The candidate directory is inert if deleted. No production state existed to roll back before deployment.

## Entry 6 — Federation MCP gateway integrated into `main` (website live; MCP Worker not deployed)

| Field | Value |
| --- | --- |
| Directive | Owner, 2026-12-08: "Immediate Main Integration and Publication Directive" (#82) |
| PR | none. Direct fast-forward of `main`, which the directive prefers when permitted. At push time GitHub reported "Bypassed rule violations: 3 of 3 required status checks are expected" (ruleset 27999774, repository-admin bypass); all three then succeeded on the exact commit (below) |
| `main` | `595d6970d3d6e38c49112158185afce689ea45ea` → `b0c7fd50ea5abbc011bb412357bdc37c795aaeb9` (fast-forward, no force-push) |
| Integration commit | `cd1d33b0474df362264c6a0d3dad5ce9fb68343a`: squash of `feat/aetherion-mcp-booksmith` @ `18d3e66` (`c4401f0` + `53553c3` + `18d3e66`). Its tree equals `18d3e66` except for two accidental artifacts it leaves out: `node_modules/` (513 Playwright files from CI's `npm install --no-save`) and `.github/federation-mcp-candidate/.wrangler/` (36 local miniflare state files). Both paths are now in `.gitignore` |
| Integration fix | `b0c7fd50ea5abbc011bb412357bdc37c795aaeb9`: publish check pins the reviewed MCP `wrangler.toml` |
| Feature branch | Unchanged as the provenance record |
| Recorded | 2026-12-08 (UTC) |

### Regression found and fixed during integration

The repository scan in `scripts/check_published_site.py` flagged `.github/federation-mcp-candidate/wrangler.toml` by its sensitive-name pattern. That failed `test_repository_passes` and the canonical gate in `docs/validation.md`. The feature branch's hosted CI ran only `AIFT-OS desktop`, not Portal Validation, so the failure first appeared here. The file was reviewed and holds no secrets: the Worker name, the public account id already pinned for the verifier, DO bindings, provenance vars and observability. It is now an exact-bytes exception (SHA-256 `e09c435f5d7dc57d1dd891028e0772d5876601fc43235dd6f3e9c10025e20387`), valid in the repository scan only, the same rule as the verifier config. Staged publication scans still allow no exception, and `.github` is never staged.

### Exact-head evidence (`b0c7fd5`)

| Check | Result | Where |
| --- | --- | --- |
| Canonical gate (`docs/validation.md`) plus release staging | py_compile; unittest **113 OK**; static validation; sitemap current (212); published site 214 pages / 5670 references; registry 30 manifests; library and federation pins; stage → `check_published_site --root` → stamp → `verify_release_artifact` (**629 hashes match**); `git diff --check`; clean tree | local |
| Node suites | **504/504** (`tests/*.test.mjs`, `tests/*.test.cjs`); MCP candidate **29/29**; desktop MCP client **10/10**; phase 2 **30/30** | local |
| Pre-push hosted, same SHA (dispatch on temporary branch `integrate/aetherion-mcp-booksmith`) | `AIFT-OS desktop` [48034095400](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/48034095400) success; `Public release acceptance` [48034100067](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/48034100067) success (`acceptance`) | GitHub Actions |
| Post-push hosted on `main` | Portal Validation [48034496204](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/48034496204) (`validate`) success; Cloudflare Pages release [48034496461](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/48034496461) (`Build and stage release`, security gate, production promotion, production verify) success; AIFT-OS desktop [48034496289](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/48034496289) success; Living Universe, Flight Deck and Evidence Atlas contracts, verifier review tests and CodeQL success | GitHub Actions |
| Website production | Cloudflare promotion accepted: receipt `751f33538d1409e907c04c605fe3647023e2d916e14a8774cb6d3f475951830c`, deployment `3b1adeba-5259-46fb-b10f-0a172a5cd6ca`, 230 URLs, 18/18 browser, 0 discrepancies | #82 bot receipt |
| Workflows registered on the default branch | `Federation MCP Deploy` (id 445321465, active); `Federation MCP Acceptance` (id 445321463, active) | Actions API |

### Not claimed

- **The MCP gateway Worker is not deployed, commissioned or routed.** The website now ships the MCP client. The Booksmith MCP section reports `unavailable` until `/mcp/*` is routed, and Booksmith's registry status stays `planned`.
- Still unmet: the two-user release gate, live HTTPS acceptance, PDF export (`blocked` by design) and browser end-to-end tests of the MCP panel.
- The protected environment `federation-mcp-production`, its variables and its secret could not be inspected from this session (the environments API is not reachable through its proxy). Whether they exist is unverified.
- The feature branch's committed miniflare state includes 7 local test accounts and 10 hashed tokens from local acceptance runs. They are development-only, were never on `main` and are not production credentials.

### Commissioning (replaces Entry 5's SHA)

`federation-mcp-deploy.yml` requires `inputs.sha` = `vars.MCP_APPROVED_SHA` = `GITHUB_SHA`, the `main` head at dispatch. The verified gateway source revision is `b0c7fd50ea5abbc011bb412357bdc37c795aaeb9`. Later documentation-only commits do not change it.

```bash
SHA=$(git ls-remote https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com refs/heads/main | cut -f1)
# Must print nothing: gateway source and deploy workflow unchanged since verification
git diff --stat b0c7fd50ea5abbc011bb412357bdc37c795aaeb9 "$SHA" -- \
  .github/federation-mcp-candidate/src .github/federation-mcp-candidate/wrangler.toml \
  .github/federation-mcp-candidate/package.json .github/workflows/federation-mcp-deploy.yml
# Owner/Grok: protected environment federation-mcp-production with
#   MCP_APPROVED_SHA=$SHA, MCP_CONFIRMED_LIFECYCLE=declarative-sqlite, secret MCP_CLOUDFLARE_DEPLOY_TOKEN
gh workflow run federation-mcp-deploy.yml --ref main -f sha="$SHA" -f confirm=DEPLOY
python3 scripts/mcp_acceptance.py --base https://aift-mcp-gateway.aifreedomtrust.workers.dev --expect-commit "$SHA"
gh workflow run federation-mcp-acceptance.yml --ref main -f base_url=https://aift-mcp-gateway.aifreedomtrust.workers.dev -f expected_sha="$SHA"
```

Route `/mcp/*` on the zone only after live acceptance passes; that is an owner/Grok act.

### Rollback

`git revert --no-edit b0c7fd5 cd1d33b` (no force-push) removes the integration and the publish-check pin. The website then redeploys through the normal pipeline. No MCP production state exists to roll back.

## Entry 7 — Booksmith AI public app: illustrations, PDF, Aetherion, web app, automated deploy/verify/rollback; integration into `main`

| Field | Value |
| --- | --- |
| PR | none (standing rule: no new PRs). Continued on `feat/aetherion-mcp-booksmith` from `18d3e66` (already squash-integrated as `cd1d33b` + `b0c7fd5`, Entry 6); this entry's work lands as one squashed commit on top of `main` through the existing `integrate/aetherion-mcp-booksmith` branch, fast-forwarded into `main` only after `validate`, `acceptance` and `Build and stage release` passed on that exact commit (no bypass, no force-push). |
| Author | Grok Engineering (Chief of Staff executor), 2026-12-08 PT |
| Exact SHAs | Recorded on issue #82 (a file cannot name the commit that contains it). |

### What changed

- **Repository hygiene:** `53553c3` had committed `node_modules/playwright-core` and the gateway's local `.wrangler/` Miniflare state (dev SQLite, ~17.7 MB). They never reached `main` (squash integration); the feature branch untracks them in a normal commit.
- **Illustrations:** `prepare_figure` (optional chapter placement), `attach_figure_image` (author JPEG, header-parsed, 400 KiB per image / 900 KiB per book), `list_figures`, `get_figure`. No image generation is claimed.
- **Editing:** `save_chapter` — direct author save with the Runtime's expected-hash check (`BOOKSMITH_CONFLICT` + fresh `current`).
- **Exports:** PDF is now real (`src/pdf.mjs`, dependency-free PDF 1.4, Helvetica/WinAnsi, pagination, JPEG DCTDecode images); EPUB gained `dcterms:modified` (epubcheck clean) and images; DOCX inline pictures; Markdown inline data-URI images. All deterministic with sha256.
- **Aetherion:** `POST /aetherion/v1/message`, deterministic intent engine over the caller's scoped tools (`llm: false`).
- **Public web app:** `/`, `/app.js`, `/app.css` served by the gateway with a strict CSP; sign-up/sign-in, library, editor, illustration upload, Aetherion chat, exports; itself an MCP client.
- **Defect fixed:** `/health` used a 64-hex check for `SOURCE_COMMIT`, so a real 40-hex git SHA reported `UNSET` and the deploy workflow's exact-SHA health gate could never pass. Now `isGitCommit` (40 or 64 hex).
- **Defect fixed:** `federation-mcp-acceptance.yml` passed a SHA to `--expect-commit`, which was a boolean flag (argparse would reject it). It now takes the exact expected commit.
- **Validate gate:** `validate.yml` gains `workflow_dispatch` so the required `validate` check can run on an exact integration commit before it is pushed to `main` (same job, same steps; previously only `push: main` and `pull_request` produced it). The gateway `wrangler.toml` publication-scan pin landed separately in `b0c7fd5`.
- **Automation:** `federation-mcp-deploy.yml` — dispatch (commissioning, exact `main` SHA) or push-to-`main` once `MCP_AUTO_DEPLOY=enabled`; regression tests + dry-run → protected environment → deploy → exact-SHA health → live acceptance → browser e2e → evidence artifact → automatic `wrangler rollback` to the recorded recovery version on failure. `federation-mcp-acceptance.yml` adds the browser e2e.
- **Commissioning SHA correction:** `PRODUCTION-COMMISSIONING.md` defines the approved SHA as the verified `main` HEAD at dispatch (`inputs.sha == GITHUB_SHA == vars.MCP_APPROVED_SHA`), with the exact commands. Entry 5's `53553c3` is superseded. This entry changes the gateway source and deploy workflow, so Entry 6's verified gateway revision `b0c7fd5` is superseded too: the gateway source is re-verified at this entry's integration commit, and its exact SHA and hosted runs are recorded on #82 and in the follow-up below.

### Evidence (local workerd via `wrangler dev`, this head's code)

| Check | Result |
| --- | --- |
| Gateway unit tests | **37/37** |
| `scripts/mcp_acceptance.py` (two accounts) | **62/62** |
| Official MCP SDK client (`@modelcontextprotocol/sdk` 1.32.2, Streamable HTTP) | `initialize` (2025-06-18), `tools/list` (20), `tools/call` create/chapter/figure/attach/export ×4 |
| Export validation | PDF: pypdf strict parse, 5 pages, 1 image, text extractable; DOCX: python-docx opens, 1 inline picture; EPUB: **epubcheck 5 — 0 errors / 0 warnings**; Markdown: UTF-8 with inline image |
| Playwright web e2e (`e2e/web.e2e.mjs`) | **19/19** — sign-up, book, chapter, save, illustration upload, Aetherion edit/status, PDF/DOCX/EPUB/MD downloads, persistence, second-author isolation, no console errors |
| Repository suites | `python -m unittest` 114 OK; validate node suites 54/54; AIFT-OS core/phase2/mcp node suites pass; registry/sitemap/published-site/staged-site checks pass |

### Not claimed

- **Live operation is not claimed here.** The worker cannot deploy until the owner creates `MCP_CLOUDFLARE_DEPLOY_TOKEN`, the `federation-mcp-production` environment and the commissioning variables (see `PRODUCTION-COMMISSIONING.md`). Live results are recorded on #82 only from real runs.
- No custom-domain route; no LLM; no hosted image generation; PDF is not LaTeX typesetting.

### Rollback

Code: `git revert` of this entry's commits (no force-push). Worker: automatic `wrangler rollback` in the deploy workflow, or manually per `PRODUCTION-COMMISSIONING.md`. Storage is additive (`CREATE TABLE IF NOT EXISTS`), so code rollback needs no data migration.

## Entry 8 — Booksmith AI commissioning follow-up: acceptance client fix, controlled diagnostics, hosted Aetherion drafting (Workers AI)

| Field | Value |
| --- | --- |
| PR | none. One commit on top of `main`, fast-forwarded after `validate`, `acceptance` and `Build and stage release` passed on the exact commit (owner-approved direct push, #82) |
| Author | Grok Engineering (Chief of Staff executor), 2026-12-08 PT |
| Exact SHAs, run URLs, Worker version ids | Recorded on issue #82 |

### What changed

- **Error 1010 root cause:** in commissioning run 48039342568 the Worker deployed and passed exact-SHA health (curl), but every acceptance request got `403 error code: 1010`. Cloudflare's edge Browser Integrity Check rejects the `Python-urllib/*` User-Agent before the Worker runs. It does the same on `aifreedomtrust.com` and the verifier's workers.dev host, while `curl`, `python-requests`, `Go-http-client` and an empty agent pass. workers.dev hosts belong to no customer zone, so there is no zone setting or rule to change, and none was changed. The fix is client-side: `scripts/mcp_acceptance.py` sends `aift-mcp-acceptance/1.0 (+repo URL)`. A Worker-validated acceptance secret could not help, because the block happens before the Worker, so none was added.
- **Controlled diagnostics:** rejected registration, login or edge responses now end the run with `[FAIL] stopped: <step> failed — status=… body=<excerpt>`, tokens redacted, plus best-effort cleanup of any created test account. Malformed responses end with `stopped: unexpected response shape`. Neither produces a traceback (`tests/test_mcp_acceptance_diagnostics.py`).
- **Hosted Aetherion drafting:** the Workers AI binding `AI` (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`, `src/inference.mjs`) serves `develop <chapter>: <instructions>` and open questions.
  - Bearer auth is required, with 20 calls per author per hour in the author's Durable Object.
  - Drafts are staged with `propose_revision` and applied only on "accept the draft".
  - A chapter over 16,000 characters is refused rather than truncated.
  - Absent binding, exhausted budget, timeout or model error all fall back to the scripted path.
  - `/health` reports `app.aetherionHosted`. Live acceptance requires it (`--require-hosted-ai`).
- The `wrangler.toml` publication-scan pin is updated for the added `[ai]` binding (reviewed; holds no secrets).
- **Auto-deploy gate:** before a deploy (routine push or commissioning dispatch), `federation-mcp-deploy.yml` requires `validate`, `acceptance` and `Build and stage release` from GitHub Actions to have succeeded on the exact commit. It waits up to 40 minutes for checks still running and refuses on any failure, because a direct push to `main` can land before the ruleset checks run. `MCP_AUTO_DEPLOY=enabled` was set after commissioning run 48042421887 passed end to end.

### Not claimed

No custom domain or zone route. No image generation. Rate limiting is unit-tested, not exhausted live.

### Rollback

`git revert` of this commit (no force-push). The Worker rolls back automatically on failed verification, or manually with `wrangler rollback <version>`. Storage is additive.


## Entry 9 — Federation inbox acceptance runner (production IMAP + API/browser) and genuine local operational acceptance

| Field | Value |
| --- | --- |
| PR | www #105 branch `fix/fiam-main-acceptance-trigger` (draft, unmerged); this commit plus the earlier exact-main trigger repair. Exact SHA recorded on #82 / PR head. |
| Author | Hermes (Upstage), 2026-12-09 UTC |
| Local gateway under test | `a05db2d61dc819425bba001643b0991a64ca3e2e` (local `wrangler dev`, not production) |
| Acceptance run | `20261209T165651Z-92270df3`, evidence `/opt/data/aift/fiam-local-evidence-20261209T165651Z-92270df3/run.json` |

### What changed

- `scripts/real_inbox_adapter.py` — production IMAP reader (TLS, UID baseline, dedupe, bearer-token HTTP API, purge, no bodies/addresses/tokens in logs) plus an explicit ingest test seam. Production requires `--mode imap`; ingest requires `--allow-local` on loopback and is refused otherwise.
- `scripts/production_inbox_acceptance.py` — orchestrator: exact-commit preflight, API 86 checks + browser 63 checks, real-inbox/ingest modes, account isolation/cleanup, mail purge, sanitized evidence, non-zero exit on any failure or failed cleanup/purge. It does not deploy, commission infrastructure, or grant production authorization.
- `scripts/mcp_acceptance.py` — `--email-inbox`/real-inbox support for the API runner; production refuses `@example.test` and missing dedicated addresses; the existing `--email-capture` seam remains backward-compatible for local diagnostics.
- `.github/federation-mcp-candidate/e2e/http-inbox.mjs` and `e2e/web.e2e.mjs` — real-inbox browser path, single-use link extraction, both-account cleanup; the isolated local-capture path remains for CI.
- `tests/test_real_inbox_runner.py`, `tests/http-inbox.test.mjs` — adapter ingest round-trip/purge, sanitizer/count/cleanup unit tests, and the HTTP inbox link reader.

### Evidence (local workerd via `wrangler dev`, this head's code)

| Check | Result |
| --- | --- |
| API acceptance (two accounts, MCP protocol, author lifecycle, A/B isolation, logout/revocation/re-login, cleanup) | **86/86** |
| Browser acceptance (sign-up/verify, recovery key, email reset, exports, isolation, responsive layouts, cleanup) | **63/63** |
| Mail purge | **9 purged / 0 remaining** |
| Account cleanup | B and A deletion verified in both API and browser logs |
| Runner unit/integration tests | **5/5 Python + 1/1 Node** |
| Orchestrator exit / evidence | **0** — `PRODUCTION INBOX ACCEPTANCE PASSED` |

This is a genuine end-to-end run against the local gateway with actual received messages delivered through the adapter, single-use verification/recovery links, account isolation, cleanup, and a zero-remaining mail purge. It is **not** production delivery: the ingest seam is a test transport, and the production IMAP path was not exercised against a real mailbox in this run.

### Not claimed

- No production deployment, worker/gateway release, mail relay apply, or production authorization was performed. The obsolete `b70e23b` deployment was not rerun.
- PR #104 external inbound delivery was not executed; that remains the owner/Grok/operator lane (Cloudflare credentials + an external sender + receipt confirmation).
- Production IMAP acceptance remains outstanding: run `production_inbox_acceptance.py --mode real` with a dedicated verified mailbox and the owner's authorization; the exact command is in the handoff.

### Rollback

Additive runner/tests; revert this commit (no force-push). The default `--email-capture` seam and CI remain intact. No production state changed.
