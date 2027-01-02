# Federation Native Mail & MCP Unified Commissioning (V20.2)

> **Plain-Language Summary:** The AI Freedom Trust Federation does **not** use Gmail or consumer email as its mail infrastructure. Core Booksmith and Aetherion MCP capabilities are backed by live runtime health probes and native recovery-key identity onboarding (`POST /accounts/v1/register-native`), while email-based registration (`POST /accounts/v1/register`), verification, password reset, and email-change flows remain strictly locked off (HTTP `503`) until the sovereign Federation mail host (`mail.aifreedomtrust.com`) is provisioned, DNS-verified, and independently accepted.

## 1. Reconciled Exact Heads & Evidence Boundaries

| Surface | Repository / Branch | Head / Reference | Verified Scope |
| :--- | :--- | :--- | :--- |
| Website & MCP Candidate | `AIFreedomTrustFederation/www.aifreedomtrust.com` (PR #129) | Branch `feat/federation-mail-mcp-unified-commissioning` (based on `main` `1d43a2ae9e981e39ed015b53fb1a88ed46bc3600`) | Tested in this PR: real `AccountStore` / `WorkspaceStore` health probes, native recovery-key onboarding without email, fail-closed `503` email routes, canonical 600s Ed25519 core-promotion verifier, live behavioral probe script, and read-only IMAP TLS `probe` |
| Federation Native Mail Candidate | `AIFreedomTrustFederation/VPS` (PR #81 stacked on draft PR #78) | Branch `feat/federation-mail-unified-commissioning` (base `343c1935e361d7520c89bb354603b9f73f36c2bf`) | Tracked separately in `VPS` repo (not yet merged): pinned-trust-root Ed25519 leases/receipts, durable fencing/replay/clock-rollback store, paginated Cloudflare DNS reconciliation with rollback and MTA-STS HTTPS policy verification, and local loopback Aetherion PDF/EPUB verification |
| Atomic Authority Candidate | `AIFreedomTrustFederation/AIFT-OS` (draft PR #252) | `e748ad1c5e0db94040f5d0e597c48e582208a1be` | Draft candidate only — NOT yet commissioned operational authority |
| Coordination Ledger | `AIFreedomTrustFederation/www.aifreedomtrust.com#82` | Directive `#issuecomment-7855360037` | Canonical coordination and independent acceptance record |

*Note on live Worker status:* Production Worker provenance must always be confirmed via live readback (`curl -fsS https://aift-mcp-gateway.aifreedomtrust.workers.dev/health`); static docs never substitute for live readback.

## 2. Core MCP vs. Optional Email Separation

1. **Runtime-Probed Core MCP (`capabilities.coreMcp`):** `GET /health` actively probes both `AccountStore` and `WorkspaceStore` Durable Objects, degrading to HTTP `503` when either backend is unavailable. `POST /accounts/v1/register-native` enables recovery-key-backed onboarding without email, while `POST /accounts/v1/register`, `resend-verification`, `forgot-password`, and `email-change` remain strictly fail-closed (`503`) until Federation Mail is commissioned.
2. **Configured Sender vs. Independently Commissioned Delivery (`capabilities.optionalEmail`):** Configuring `EMAIL_WEBHOOK_URL` alone reports `configured_unverified`; reporting `verified_commissioned` requires exact `EMAIL_COMMISSIONING_COMMIT === SOURCE_COMMIT`, an independent reviewer, and a fresh timestamp within TTL.
3. **Canonical Monolithic0de Core-Only Promotion Gate:** Routine `main` deployments always enforce full commissioned FIAM IMAP preflight and live acceptance. Manual `workflow_dispatch` with `deploy_profile: core_mcp_only` requires both `vars.MCP_CORE_ONLY_DEPLOY_ALLOWED == "enabled"` AND a pinned-key Ed25519 `<=600s` Monolithic0de authorization bundle (`scripts/verify-core-promotion.mjs`), followed by live behavioral verification (`scripts/verify-core-mcp-live.mjs`) and automatic rollback on failure.

## 3. Parallel Infrastructure Discovery & Remaining Founder Actions

Live read-only DNS/port checks confirm `mail.aifreedomtrust.com` has no DNS records or open mail ports yet and no authorized public mail host or DNS credentials exist in the unprivileged build environment. Founder/Steward actions required:
1. Authorize an eligible public mail host for `mail.aifreedomtrust.com` (static IP, inbound/outbound TCP `25`, submission `465/587`, IMAPS `993`, forward-confirmed PTR, persistent storage, backup, and provider SMTP policy confirmation).
2. Apply DNS via paginated dry-run + rollback-safe reconciliation (`VPS/ops/mail/dns/manifest.mjs`) and verify live HTTPS `/.well-known/mta-sts.txt`.
3. Provision the dedicated FIAM service inbox + 6 acceptance addresses, run `python3 scripts/fiam_inbox_ci.py probe`, configure protected GitHub environment & Cloudflare Worker secrets, and set `vars.FIAM_INBOX_COMMISSIONED=verified` only after live public readback passes.
4. Complete independent non-author public SMTP/IMAPS Aetherion PDF/EPUB readback acceptance and record steward policy approval on Issue `#82`.
