# Federation inventory — AIFT-OS Phase 1 discovery

Generated 2026-11-28T23:08:40-08:00 from 22 non-archived repositories discovered dynamically with `gh repo list AIFreedomTrustFederation --no-archived`.

**Method.** Shallow clone at default-branch HEAD; file inventory; README/manifest/workflow/license review; check runs on the exact audited commit via GitHub API; local unittest runs for 5 Python repos. No full source-code review of every file.

**Readiness scale.** 0 = concept or undocumented; 1 = code exists; not verified for AIFT-OS integration or needs a runtime the hosted OS cannot provide; 2 = verified (tests/CI pass, live URL or adapter) with a clear integration path; not yet integrated; 3 = integrated in the AIFT-OS preview with browser acceptance evidence.

**Distribution.** 3: 2 · 2: 5 · 1: 14 · 0: 1. Dependabot check failures are dependency-update jobs, not product test failures.

**Not claimed.** A passing CI run proves that repository's own checks passed at that commit; it does not prove the capability works inside AIFT-OS. Only readiness 3 means integrated and browser-accepted.

## Readiness table

| Repository | Classification | Readiness | Evidence (CI at audited commit / local tests) | Proposed AIFT-OS role |
| --- | --- | :-: | --- | --- |
| [.github](https://github.com/AIFreedomTrustFederation/.github) `eb35d91` | infrastructure-provider, development-tool | 2 | success 5; local 27 tests OK | Shared catalog |
| [Aether_Coin_biozonecurrency](https://github.com/AIFreedomTrustFederation/Aether_Coin_biozonecurrency) `f7076b8` | economic-protocol, research, hosted-application | 1 | skipped 1, success 15, failure 2 | AetherCoin Research (education/simulation only) |
| [AetherianGovernance](https://github.com/AIFreedomTrustFederation/AetherianGovernance) `c0b7cf1` | governance-component, knowledge-provider | 1 | success 4 | Governance (knowledge) |
| [AI-Freedom-Trust](https://github.com/AIFreedomTrustFederation/AI-Freedom-Trust) `0a1d773` | knowledge-provider, governance-component, research | 3 | success 12; local 50 tests OK | Covenant Library (knowledge provider) |
| [aifreedomtrustfederation.github.io](https://github.com/AIFreedomTrustFederation/aifreedomtrustfederation.github.io) `039c790` | knowledge-provider, infrastructure-provider | 2 | success 8 | Federation routes (legacy) |
| [AIFT-Forge](https://github.com/AIFreedomTrustFederation/AIFT-Forge) `518fb50` | development-tool, shared-library, research | 1 | success 12, failure 5 | App Forge (developer studio) |
| [AIFT-Genesis](https://github.com/AIFreedomTrustFederation/AIFT-Genesis) `f2d79a6` | governance-component, knowledge-provider, development-tool | 2 | success 7; local 101 tests OK | Trust Genesis (identity concepts) |
| [AIFT-OS](https://github.com/AIFreedomTrustFederation/AIFT-OS) `4c423dc` | system-service, infrastructure-provider, native-application | 1 | skipped 41, success 59 | System control plane (local service) |
| [AIFT-Runtime](https://github.com/AIFreedomTrustFederation/AIFT-Runtime) `b065543` | intelligence-provider, system-service | 1 | success 7; local 135 tests OK | Aetherion local runtime (provider) |
| [biozone-harmony-boost](https://github.com/AIFreedomTrustFederation/biozone-harmony-boost) `d25f009` | hosted-application, research | 2 | success 8 | BioZone |
| [booksmith-ai](https://github.com/AIFreedomTrustFederation/booksmith-ai) `c78a098` | hosted-application, development-tool | 2 | success 9 | BookSmith Studio |
| [BookSmith-Federation-OS](https://github.com/AIFreedomTrustFederation/BookSmith-Federation-OS) `694e5bb` | hosted-application, shared-library | 1 | success 11 | BookSmith Library workspace |
| Private repository (name withheld) | hosted-application, knowledge-provider | 1 | success 1 | Mysterion Mind Map Cortex |
| [capital-city-provisions](https://github.com/AIFreedomTrustFederation/capital-city-provisions) `db7fcd0` | hosted-application | 1 | success 10, failure 1 | Commerce (separate business) |
| [chktex](https://github.com/AIFreedomTrustFederation/chktex) `ddc2666` | development-tool, shared-library | 1 | skipped 1, success 2 | Document validation utility |
| [mobox](https://github.com/AIFreedomTrustFederation/mobox) `e7efaa0` | native-application, hardware-integration | 1 | skipped 1, success 3 | MoBox Compatibility (native) |
| [OpenMontage](https://github.com/AIFreedomTrustFederation/OpenMontage) `62e7eac` | development-tool, research | 1 | success 14, skipped 1 | OpenMontage Studio (future, needs a render service) |
| Private repository (name withheld) | research | 0 | success 19, failure 2 | — |
| Private repository (name withheld) | hosted-application | 1 | success 98, failure 2 | Commerce (separate business) |
| [TheMindofAll](https://github.com/AIFreedomTrustFederation/TheMindofAll) `8a136c3` | intelligence-provider, knowledge-provider, research | 1 | success 5; local 32 tests OK | Aetherion model registry |
| [VPS](https://github.com/AIFreedomTrustFederation/VPS) `41bbc05` | infrastructure-provider, system-service | 1 | success 10, skipped 1 | Cloud App Foundry (operator-only) |
| [www.aifreedomtrust.com](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com) `6d3a67a` | hosted-application, knowledge-provider | 3 | success 11 | Living Universe app + AIFT-OS host |

## Findings needing owner attention

- **Custom-domain conflict:** `Aether_Coin_biozonecurrency` GitHub Pages settings claim the custom domain `aifreedomtrust.com` (build status null, HTTPS not enforced). The apex is served by Cloudflare Pages. Recommend removing that CNAME setting (needs owner approval; settings change).
- **Missing licenses:** 14 of 22 repositories have no license file (including AI-Freedom-Trust, AIFT-OS, AIFT-Forge and www.aifreedomtrust.com). AIFT-OS declares MIT only in package.json.
- **Copyleft forks:** OpenMontage (AGPL-3.0) and chktex (GPL-2.0+) carry source-offer obligations if modified and distributed or served; mobox bundles upstream binaries whose licenses must be confirmed.
- **Privileged repos:** VPS, AIFT-OS daemon and AIFT-Runtime are local/operator services and must not be exposed from the static public site.
- **Private repos:** 3 private repositories were audited; their names and details are kept out of the public copy (full detail is in the operator's local inventory.json).

## Per-repository detail

### .github

- **Purpose:** Community health files, org profile, federation repository catalog + validator.
- **Audited commit:** `eb35d912e6207d9d55672ec0c41c526d3daa94e9`
- **Readiness:** 2 — verified (tests/CI pass, live URL or adapter) with a clear integration path; not yet integrated
- **Runtime:** Python (CI).
- **License:** No license file found (default copyright; owner may republish, third parties have no redistribution grant)
- **Capability:** federation.repositories.json catalog + validator · evidence: `federation.repositories.json`, `scripts/`, `tests/test_catalog_validator.py` · verification: local: 27 tests OK; CI 5/5 green
- **Workflows:** catalog-integrity.yml, prime-directive-check.yml · test files: 6
- **Notes:** Catalog can seed registry discovery in Phase 2.

### Aether_Coin_biozonecurrency

- **Purpose:** AetherCoin / Biozoe economic research: protocol reference, simulation, wallet prototypes, API gateway.
- **Audited commit:** `f7076b842a7326ae5da381bcb10967eafde355f8`
- **Readiness:** 1 — code exists; not verified for AIFT-OS integration or needs a runtime the hosted OS cannot provide
- **Runtime:** Node; servers for wallet/API. No financial authority.
- **License:** No license file found (default copyright; owner may republish, third parties have no redistribution grant)
- **Capability:** Biozoe protocol reference tests + simulation · evidence: `protocol/reference/*.test.mjs`, `protocol/simulation/biozoe-sim.mjs`, `scripts/verify-biozoe-protocol.mjs` · verification: CI 15 success, 2 Dependabot failures at HEAD; not run locally
- **Workflows:** auto-sync.yml, deploy-traditional.yml, deploy.txt, deploy.yml, frontend-preview.yml, frontend-sync.yml, protocol-qa.yml, qa.yml, sync-and-deploy.yml · test files: 13
- **Notes:** Experimental. No issuance, transactions or custody may be enabled. Its GitHub Pages config claims the custom domain aifreedomtrust.com (status null, HTTPS not enforced) — conflicts with the Cloudflare apex; needs owner review.

### AetherianGovernance

- **Purpose:** Governance, delegated authority, consent and decision-record documentation.
- **Audited commit:** `c0b7cf121b080d9286f9a1b9fbdf18daa5261389`
- **Readiness:** 1 — code exists; not verified for AIFT-OS integration or needs a runtime the hosted OS cannot provide
- **Runtime:** None (documents).
- **License:** No license file found (default copyright; owner may republish, third parties have no redistribution grant)
- **Capability:** Governance documents · evidence: `docs/`, `attached_assets/` · verification: federation-integrity CI 4/4 green; no tests, no executable code
- **Workflows:** federation-integrity.yml · test files: 0
- **Notes:** Content could join the Library after doctrinal review.

### AI-Freedom-Trust

- **Purpose:** Doctrine and covenant: constitutional philosophy, trust research, white papers, One Eternal Scroll of ALO'ha.
- **Audited commit:** `0a1d7738ebd0989222bed4121099d0f3ee112968`
- **Readiness:** 3 — integrated in the AIFT-OS preview with browser acceptance evidence
- **Runtime:** Static content; Python 3.13 only for validation.
- **License:** No license file found (default copyright; owner may republish, third parties have no redistribution grant)
- **Obligations:** No LICENSE file. Republishing on aifreedomtrust.com is by the same owner; add an explicit license before third parties redistribute.
- **Live URL:** https://aifreedomtrustfederation.github.io/AI-Freedom-Trust/
- **Capability:** Canonical doctrine Markdown + doctrine validator · evidence: `README.md`, `GOVERNANCE.md`, `IDENTITY.md`, `scripts/validate_doctrine.py`, `tests/` · verification: local: 50 unit tests OK, validate_doctrine.py OK; CI 12/12 green at HEAD
- **Capability:** GitHub Pages site · evidence: `index.html` · verification: HTTP 200 at https://aifreedomtrustfederation.github.io/AI-Freedom-Trust/
- **Workflows:** bookforge-scroll.yml, doctrine-integrity.yml · test files: 3
- **Notes:** Feeds the Covenant Library app with hash-pinned content (this PR).

### aifreedomtrustfederation.github.io

- **Purpose:** Root GitHub Pages landing map and router.
- **Audited commit:** `039c7901c903bc1e39e4f494fa435bae1c47f833`
- **Readiness:** 2 — verified (tests/CI pass, live URL or adapter) with a clear integration path; not yet integrated
- **Runtime:** Static.
- **License:** No license file found (default copyright; owner may republish, third parties have no redistribution grant)
- **Live URL:** https://aifreedomtrustfederation.github.io/
- **Capability:** Static route map + route checks · evidence: `index.html`, `.github/workflows/federation-routes.yml` · verification: HTTP 200; CI 8/8 green
- **Workflows:** federation-routes.yml · test files: 1
- **Notes:** Legacy portal; keep as fallback router.

### AIFT-Forge

- **Purpose:** Technical coordination: package/repo generators, provider registry, forge API, product web, desktop/android shells, Embodied Frontier E1 simulation.
- **Audited commit:** `518fb500e923f086379ac0cc2d0695f3e61985e7`
- **Readiness:** 1 — code exists; not verified for AIFT-OS integration or needs a runtime the hosted OS cannot provide
- **Runtime:** Node 20+/npm; Forge API needs a server process.
- **License:** No license file found (default copyright; owner may republish, third parties have no redistribution grant)
- **Live URL:** https://aifreedomtrustfederation.github.io/AIFT-Forge/
- **Capability:** Provider registry and CI commit-binding checks · evidence: `tests/provider-registry.check.mjs`, `tests/ci-commit-binding.check.mjs`, `package.json scripts.test` · verification: CI QA green at HEAD (5 Dependabot runs failed: dependency update jobs, not product tests)
- **Capability:** Embodied Frontier E1 simulation (software only) · evidence: `experiments/embodied-frontier/e1/test_sim.py`, `.github/workflows/embodied-frontier-e1.yml` · verification: CI green; simulation only, no hardware
- **Workflows:** embodied-frontier-e1.yml, qa.yml · test files: 16
- **Notes:** Pages site responds 200; not yet integrated.

### AIFT-Genesis

- **Purpose:** Federation genome: trust identity, Trust Seed CLI, schemas, templates, civilization genome.
- **Audited commit:** `f2d79a618bca4413367290ff0fc8861dc5ee95d6`
- **Readiness:** 2 — verified (tests/CI pass, live URL or adapter) with a clear integration path; not yet integrated
- **Runtime:** Python CLI (local); static schemas.
- **License:** Unlicense (LICENSE)
- **Obligations:** Unlicense (public domain).
- **Capability:** Trust Seed creation CLI + schemas · evidence: `bin/`, `schemas/`, `tests/test_cli_install.py` · verification: local: 101 tests OK; CI 7/7 green at HEAD
- **Capability:** Existing portal adapter · evidence: `www: genesis-adapter.mjs`, `www: genesis-bridge.js` · verification: www CI green
- **Workflows:** genesis-integrity.yml · test files: 9
- **Notes:** Technical identity only; must stay distinct from legally established trusts.

### AIFT-OS

- **Purpose:** Federation control plane: Go CLI/daemon (cmd/aift, cmd/aiftd), pnpm workspace (landing, api-server, API spec/client libs), evidence and automation workflows.
- **Audited commit:** `4c423dc03d191d7b2743406d59667593f89ed65a`
- **Readiness:** 1 — code exists; not verified for AIFT-OS integration or needs a runtime the hosted OS cannot provide
- **Runtime:** Go toolchain, Node + pnpm; local host (mobox-active, 127.0.0.1:8794). Not runnable on Cloudflare Pages.
- **License:** No LICENSE file; root package.json declares "MIT"
- **Obligations:** No LICENSE file although package.json says MIT; add LICENSE to make the grant effective.
- **Capability:** aiftd local daemon with OpenAI-compatible model URL (default http://127.0.0.1:8080/v1) · evidence: `cmd/aiftd/main.go`, `cmd/aiftd/main_test.go` · verification: CI: 59 success / 41 skipped / 0 failed check runs at HEAD; not run locally in this cycle
- **Workflows:** aift-aetherion-readiness.yml, aift-cloud-dev-controller.yml, aift-pr-evidence-audit.yml, aift-pull-doc-publisher.yml, aift-secure-cloud-worker.yml, ci.yml, cloudflare-pages-release.yml, durable-inference-integration.yml, embodied-e1-simulation.yml, evidence-bootstrap-tests.yml, federation-automation-worker-tests.yml, federation-evidence-collector.yml, federation-rulesets.yml, living-universe-2.yml, living-universe-skill-atlas.yml, pr103-final-integration.yml, producer-consumer-integration.yml · test files: 165
- **Notes:** Its control-plane role overlaps the hosted desktop; keep the daemon local and expose only through a future governed API gateway.

### AIFT-Runtime

- **Purpose:** Local intelligence and execution: repository awareness, health, AI status HTTP, governed synchronization.
- **Audited commit:** `b0655433fa6d1aa0ea218c8aa4918dd895a7a358`
- **Readiness:** 1 — code exists; not verified for AIFT-OS integration or needs a runtime the hosted OS cannot provide
- **Runtime:** Python 3 + shell on a local device; model server on 127.0.0.1:8080.
- **License:** MIT (LICENSE)
- **Obligations:** MIT: keep copyright notice when redistributing code.
- **Capability:** AI status/readiness checks against local llama.cpp-style server (/health, /v1/models, /v1/chat/completions) · evidence: `runtime/ai/status.sh`, `runtime/ai/chat.sh`, `health.sh`, `tests/test_ai_status_http.py` · verification: local: 135 tests OK (11 skipped); CI 7/7 green at HEAD
- **Workflows:** qa.yml · test files: 22
- **Notes:** The Aetherion panel probes the same endpoints this repo defines; no hosted runtime exists.

### biozone-harmony-boost

- **Purpose:** Ecology, wellness and Circleunchain interface research (Vite/React).
- **Audited commit:** `d25f009f3865ed2ff7865f318a90af8736d27ad9`
- **Readiness:** 2 — verified (tests/CI pass, live URL or adapter) with a clear integration path; not yet integrated
- **Runtime:** Static (GitHub Pages).
- **License:** No license file found (default copyright; owner may republish, third parties have no redistribution grant)
- **Live URL:** https://aifreedomtrustfederation.github.io/biozone-harmony-boost/
- **Capability:** Published web app · evidence: `src/`, `.github/workflows/deploy-pages.yml`, `tests/` · verification: HTTP 200 at https://aifreedomtrustfederation.github.io/biozone-harmony-boost/; CI 8/8 green
- **Workflows:** deploy-pages.yml, qa.yml · test files: 4
- **Notes:** External hosted app; health-probed, opens in new tab.

### booksmith-ai

- **Purpose:** Author-first manuscript and publishing studio (Next.js) plus LaTeX book sources.
- **Audited commit:** `c78a098bf34e90abda08dc5dc3dc7f25b24210f0`
- **Readiness:** 2 — verified (tests/CI pass, live URL or adapter) with a clear integration path; not yet integrated
- **Runtime:** Static export on GitHub Pages; AI features need providers.
- **License:** No license file found (default copyright; owner may republish, third parties have no redistribution grant)
- **Live URL:** https://aifreedomtrustfederation.github.io/booksmith-ai/
- **Capability:** Published studio site · evidence: `src/`, `.github/workflows/pages.yml` · verification: HTTP 200 at https://aifreedomtrustfederation.github.io/booksmith-ai/; CI 9/9 green
- **Workflows:** ci.yml, fhqcm-pdf-proof.yml, pages.yml, unified-reality-booksmith-production.yml · test files: 2
- **Notes:** Listed as an external hosted app (opens in a new tab); not embedded.

### BookSmith-Federation-OS

- **Purpose:** Local-first book OS: web-os app, federation/marketplace/storage core packages.
- **Audited commit:** `694e5bb798b41795055d328d45e6245b66df445b`
- **Readiness:** 1 — code exists; not verified for AIFT-OS integration or needs a runtime the hosted OS cannot provide
- **Runtime:** Node + pnpm build; static output possible.
- **License:** Unlicense (LICENSE)
- **Obligations:** Unlicense.
- **Capability:** pnpm workspace with web-os app · evidence: `apps/web-os/package.json`, `packages/*` · verification: CI 11/11 green at HEAD; only 1 test file
- **Workflows:** deploy-pages.yml, verify.yml · test files: 1
- **Notes:** Pages deploy workflow exists but no Pages site is configured.

### capital-city-provisions

- **Purpose:** Applied business: premium provisions company and customer operations (Next.js).
- **Audited commit:** `db7fcd0acb3d9ab4caabe76a3c97732993982b49`
- **Readiness:** 1 — code exists; not verified for AIFT-OS integration or needs a runtime the hosted OS cannot provide
- **Runtime:** Node/Next.js server runtime; business data.
- **License:** Proprietary, all rights reserved (LICENSE.md)
- **Obligations:** Proprietary (all rights reserved).
- **Live URL:** https://aifreedomtrustfederation.github.io/capital-city-provisions/
- **Capability:** Next.js storefront/operations app · evidence: `app/`, `components/`, `.github/workflows/build-test.yml` · verification: CI 10 success / 1 Dependabot failure
- **Workflows:** build-test.yml, ci.yml, sync-preflight-to-main.yml · test files: 3
- **Notes:** Separate business identity and data boundary; no customer data in AIFT-OS.

### chktex

- **Purpose:** Upstream ChkTeX LaTeX linter (C).
- **Audited commit:** `ddc266672baf701dbb183ef0cf0911c8eef6d591`
- **Readiness:** 1 — code exists; not verified for AIFT-OS integration or needs a runtime the hosted OS cannot provide
- **Runtime:** C toolchain (autotools); native CLI.
- **License:** GPL-2.0-or-later (COPYING; upstream fork)
- **Obligations:** GPL-2.0-or-later: distributing binaries requires offering source.
- **Capability:** LaTeX linting CLI · evidence: `ChkTeX.c`, `configure.ac`, `Test.tex` · verification: no workflows in repo; not built in this cycle
- **Workflows:** none · test files: 1
- **Notes:** Could validate booksmith-ai/AI-Freedom-Trust LaTeX in CI.

### mobox

- **Purpose:** Upstream-derived Windows-on-Android compatibility runtime (Box64/Wine packaging, patches).
- **Audited commit:** `e7efaa053d2e5ee0353fcb6b4a6c71909511eaae`
- **Readiness:** 1 — code exists; not verified for AIFT-OS integration or needs a runtime the hosted OS cannot provide
- **Runtime:** Android + Termux on supported devices. Cannot run in a browser.
- **License:** No license file found (default copyright; owner may republish, third parties have no redistribution grant)
- **Obligations:** No license file; upstream mobox and bundled Wine/Box64 components carry their own licenses (LGPL/MIT etc.) that must be confirmed before redistribution.
- **Capability:** Install scripts and packaged components · evidence: `install/`, `components/ (.deb/.apk binaries)`, `patches/` · verification: verify CI green; 0 tests; no device acceptance in this cycle
- **Workflows:** verify.yml · test files: 0
- **Notes:** Native only; browser AIFT-OS must not claim to run Windows apps.

### OpenMontage

- **Purpose:** Upstream-derived agentic video production pipeline (Python + Remotion).
- **Audited commit:** `62e7eac8eb9125737a55c27e181764132d666440`
- **Readiness:** 1 — code exists; not verified for AIFT-OS integration or needs a runtime the hosted OS cannot provide
- **Runtime:** Python, Node/Remotion, external media providers and GPU for rendering.
- **License:** AGPL-3.0 (LICENSE; upstream fork)
- **Obligations:** AGPL-3.0: if modified and offered over a network, the corresponding source must be offered to users.
- **Capability:** Pipeline contracts · evidence: `pipeline_defs/`, `.github/workflows/contracts.yml`, `tests/` · verification: CI 14 success / 1 skipped
- **Workflows:** contracts.yml · test files: 37
- **Notes:** Fork; heavy runtime; not browser-executable.

### TheMindofAll

- **Purpose:** Consciousness research, model manifest and reproducible memory runs.
- **Audited commit:** `8a136c39959c8dfb484de838407df55f4eef051b`
- **Readiness:** 1 — code exists; not verified for AIFT-OS integration or needs a runtime the hosted OS cannot provide
- **Runtime:** Python; model files are not in git.
- **License:** BSD-3-Clause (LICENSE)
- **Obligations:** BSD-3-Clause: keep notice; no endorsement use.
- **Capability:** Model manifest + integrity checks · evidence: `models/manifest.json`, `.github/workflows/model-integrity.yml`, `tests/` · verification: local: 32 tests OK; CI 5/5 green at HEAD
- **Workflows:** model-integrity.yml · test files: 7
- **Notes:** Candidate source for Aetherion provider/model discovery.

### VPS

- **Purpose:** Cloud App Foundry: nodes, deployment, relay, dashboards, Android runtime APK builds, node-agent installer.
- **Audited commit:** `41bbc057f6264e3183cccdbadcb35000572206e3`
- **Readiness:** 1 — code exists; not verified for AIFT-OS integration or needs a runtime the hosted OS cannot provide
- **Runtime:** VPS hosts, Node, Android build tooling. Privileged.
- **License:** Unlicense (LICENSE)
- **Obligations:** Unlicense; repo also vendors many third-party files with their own LICENSE files (404 found).
- **Live URL:** https://aifreedomtrustfederation.github.io/VPS/
- **Capability:** Dashboard build + security preflight, Aetherion contract tests · evidence: `.github/workflows/dashboard-security-preflight.yml`, `.github/workflows/aift-aetherion-contract.yml`, `tests/` · verification: CI 10 success / 1 skipped at HEAD
- **Workflows:** aift-aetherion-contract.yml, aift-android-runtime-apk.yml, aift-android-runtime-release.yml, aift-auto-pipeline.yml, aift-dashboard-build.yml, aift-local-qa.yml, android-build-regression.yml, dashboard-security-preflight.yml, deploy-aift-dashboard.yml, federation-evidence.yml, node-agent-installer-secrets.yml · test files: 689
- **Notes:** Administrative; must stay behind authentication and outside the public static site.

### www.aifreedomtrust.com

- **Purpose:** Public portal and the Living Universe: cinematic Tree of Emergence, atlases, constellations, living white paper, evidence explorers.
- **Audited commit:** `6d3a67a09501c5a438b27a5d4ac2821da5d23288`
- **Readiness:** 3 — integrated in the AIFT-OS preview with browser acceptance evidence
- **Runtime:** Static files only (Cloudflare Pages / GitHub Pages).
- **License:** No license file found (default copyright; owner may republish, third parties have no redistribution grant)
- **Live URL:** https://aifreedomtrust.com/ (Cloudflare Pages primary; GitHub Pages fallback https://aifreedomtrustfederation.github.io/www.aifreedomtrust.com/)
- **Capability:** Living Universe static experiences (19 public pages) · evidence: `cinematic-world.html`, `living-universe-explorer.html`, `atlas.html`, `constellations.html`, `living-mathematics.html`, `tests/ (~120 test files)` · verification: CI 11/11 check runs green at HEAD; production Playwright acceptance (desktop + Pixel 7) passed on 2026-11-28
- **Capability:** Cloudflare Pages deploy with allowlisted staging + smoke check · evidence: `.github/workflows/cloudflare-pages-deploy.yml`, `scripts/stage_public_site.py` · verification: main deploy run green
- **Workflows:** atlas-integrity.yml, cloudflare-pages-deploy.yml, evidence-journey-board-browser.yml, evidence-odyssey.yml, federation-flightdeck.yml, living-universe-2.yml, living-universe-browser.yml, living-universe-cinematic-browser.yml, living-universe-constellation.yml, living-universe-contracts.yml, living-universe-isolated-preview.yml, living-universe-lineage.yml, living-universe-preservation.yml, living-universe-skill-atlas.yml, living-universe-source-import.yml, portable-evidence-theatre.yml, portal-mobox-acceptance.yml, validate.yml, world-evidence-atlas.yml, world-projection.yml · test files: 120
- **Notes:** Hosts the AIFT-OS desktop slice (this PR). Readiness 3 applies to the Living Universe app once the PR acceptance in this cycle passes.
