# Federation Native Mail & MCP Unified Commissioning

> **Plain-Language Summary:** The AI Freedom Trust Federation does **not** rely on Gmail or third-party consumer email as its mail infrastructure. Instead, the Federation runs its own sovereign mail service (`mail.aifreedomtrust.com`), paired with its native Booksmith and Aetherion MCP gateway (`aift-mcp-gateway`). Core writing, reading, and publishing tools work cleanly even while email setup is still being finalized, while all account-email actions stay safely locked off until the dedicated Federation inbox is live and independently verified.

## 1. Reconciled System Baseline

| Surface | Repository / Branch | Reconciled Commit | Status |
| :--- | :--- | :--- | :--- |
| Federation Website & MCP Gateway | `AIFreedomTrustFederation/www.aifreedomtrust.com` (`main`) | `1d43a2ae9e981e39ed015b53fb1a88ed46bc3600` | Production site live; live Worker currently reports older commit `9bf35b2d3b8b0a4fbc6468aea6b68ef95487367c` pending commissioning deploy |
| Federation Native Mail (V15–V18) | `AIFreedomTrustFederation/VPS` (`feat/federation-mail-s01-private-imap`, PR `#78`) | `343c1935e361d7520c89bb354603b9f73f36c2bf` | Attachment service, FIAM principal binding, audit-chain anchor, RFC 5322 MIME transport, and isolated Mox IMAPS round-trip verified locally |
| Unified Commissioning Extensions | `AIFreedomTrustFederation/VPS` (`feat/federation-mail-unified-commissioning`) | Stacked on `343c1935e361d7520c89bb354603b9f73f36c2bf` | RFC 7489 `_dmarc` + RFC 8461 `_mta-sts` + RFC 8460 `_smtp._tls` + unproxied Cloudflare DNS payloads, mandatory 600s Monolithic0de lease gate, Ed25519 signed receipts, and Aetherion PDF/EPUB local SMTP/MIME verification |
| Coordination Ledger | `AIFreedomTrustFederation/www.aifreedomtrust.com#82` | Canonical | Tracks end-to-end commissioning and independent acceptance |

## 2. Core MCP vs. Optional Email Separation

The MCP gateway (`/health` and deployment pipeline) separates capabilities cleanly:

1. **Core MCP Capabilities (`capabilities.coreMcp`)** — always active and independent of email commissioning:
   - Streamable HTTP MCP endpoint (`/mcp/booksmith`, 20 tools)
   - Author workspace isolation (`WorkspaceStore` per-author Durable Object)
   - Aetherion hosted drafting (`/aetherion/v1/message`)
   - Native document exports (`markdown`, `epub`, `docx`, `pdf`)
2. **Optional Email Capabilities (`capabilities.optionalEmail`)** — strictly **fail-closed**:
   - Account verification, password reset, and email-change flows require an authenticated HTTPS webhook (`EMAIL_WEBHOOK_URL` + `EMAIL_WEBHOOK_SECRET` or `EMAIL_WEBHOOK_TOKEN`).
   - When uncommissioned or misconfigured, `/health` reports `capabilities.optionalEmail.status` as `"uncommissioned"` or `"misconfigured"` with `failClosed: true`, and all email-sending routes reject with HTTP `503` instead of silently accepting requests.
   - Routine `main` deployments continue to enforce the full commissioned FIAM IMAP inbox preflight and live acceptance suite. An explicit manual `workflow_dispatch` option (`deploy_profile: core_mcp_only`) is permitted only when `vars.MCP_CORE_ONLY_DEPLOY_ALLOWED == "enabled"` and verifies on `/health` that `coreMcp.status === "active"` and `optionalEmail.failClosed === true`.

## 3. Security, Leases, and Signed Receipts

- **Mandatory 600-Second Monolithic0de Leases:** Commissioning mutations and receipts enforce `1 <= ttlSeconds <= 600`, exact 40-character lowercase Git commit SHA binding, monotonic fencing tokens, single-use nonces, and mid-flight revocation checks (`VPS/ops/mail/commissioning/lease-receipt.mjs`).
- **Real Ed25519 Signed Receipts:** Receipts distinguish `contentDigest` (`sha256`, `isDigitalSignature: false`) from `digitalSignature` (`ed25519`, `isDigitalSignature: true`, explicit `keyCustody` and public key fingerprint).
- **Acceptance Boundary Enforcement:** Receipts explicitly declare `LOCAL_ISOLATED_PRIVATE_COMMISSIONING_ONLY` vs. `PUBLIC_PRODUCTION_READBACK_VERIFIED`. Transitioning the state machine to `COMMISSIONED` fails closed unless public MX, forward-confirmed PTR, TLS, IMAP readback, and an independent non-author reviewer are verified.
- **Native Attachment Controls:** PDF (`%PDF-` + `%%EOF`), EPUB (`PK` ZIP with stored-first `mimetype: application/epub+zip`), OOXML, and UTF-8 Markdown/text attachments enforce magic-byte verification, SHA-256 content addressing, FIAM principal binding, recipient allowlists, tamper-evident audit chains, and fail-closed malware scanning.
- **Strict TLS Verification:** Both `scripts/fiam_inbox_ci.py probe` (read-only precommissioning check) and `preflight`/`run` enforce `ssl.CERT_REQUIRED` and `check_hostname = True` (with optional controlled CA bundle `FIAM_INBOX_CA_FILE`). TLS verification is never disabled.

## 4. Remaining Operational Blockers Requiring Founder Action

Live DNS and network verification confirmed these infrastructure prerequisites are not yet provisioned and cannot be completed from an unprivileged build sandbox:

1. **Authorized Public Mail Host & Reverse DNS (PTR):** Provision or authorize a public mail host for `mail.aifreedomtrust.com` with outbound/inbound TCP ports `25`, `465`, `587`, and `993` open and forward-confirmed reverse DNS (`PTR -> mail.aifreedomtrust.com`). (Standard DigitalOcean Droplets block outbound SMTP by default.)
2. **Cloudflare DNS Cutover (`mail.aifreedomtrust.com`):** Apply the validated RFC-compliant DNS manifest from `VPS/ops/mail/dns/manifest.mjs` using `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ZONE_ID`, ensuring:
   - `A` / `AAAA` for `mail.aifreedomtrust.com` with **`proxied: false`** (DNS-only)
   - `MX` pointing to `mail.aifreedomtrust.com` with numeric priority `10`
   - Single `SPF` TXT record, live Mox `DKIM` TXT record (`default._domainkey.mail.aifreedomtrust.com`), RFC 7489 `_dmarc.mail.aifreedomtrust.com`, `_mta-sts.mail.aifreedomtrust.com`, and `_smtp._tls.mail.aifreedomtrust.com`
3. **Dedicated FIAM Service Inbox & Protected Environment Secrets:**
   - Provision the dedicated FIAM acceptance mailbox and 6 distinct acceptance addresses on `mail.aifreedomtrust.com`.
   - Run read-only precommissioning diagnostics: `python3 scripts/fiam_inbox_ci.py probe`
   - Populate protected GitHub environment `federation-mcp-production` secrets (`FIAM_INBOX_IMAP_HOST`, `FIAM_INBOX_IMAP_PORT`, `FIAM_INBOX_IMAP_USER`, `FIAM_INBOX_IMAP_PASSWORD`, `FIAM_ACCEPTANCE_ADDRESSES`, `MCP_CLOUDFLARE_DEPLOY_TOKEN`) and Cloudflare Worker secrets (`EMAIL_WEBHOOK_URL`, `EMAIL_WEBHOOK_SECRET`, `EMAIL_FROM`).
   - Set `vars.FIAM_INBOX_COMMISSIONED=verified` **only after** real public SMTP/IMAPS delivery readback succeeds.
4. **Independent Non-Author Acceptance & Merge Approval:** Complete independent review of the `VPS` and `www.aifreedomtrust.com` PRs, run hosted CI and live public readback for Aetherion PDF/EPUB delivery, and record the verified production receipt in Issue `#82`.
