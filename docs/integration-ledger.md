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
