# Federation MCP gateway — production commissioning (Booksmith AI + Aetherion)

Worker `aift-mcp-gateway` on account `3f55422f6f8c7dd8b74c8d938597dade`. Canonical
public address: **`https://booksmith.aifreedomtrust.com/`** — a Workers Custom
Domain (proxied `AAAA 100::`, Cloudflare-managed certificate) approved by the owner
on 2026-12-08 (#82). `https://aift-mcp-gateway.aifreedomtrust.workers.dev` stays
enabled for backward compatibility and is the host the deploy pipeline verifies.
No `aifreedomtrust.com` path routes exist. It hosts the public Booksmith AI web app (`/`), the
Aetherion conversation endpoint (`/aetherion/v1/message`), the MCP endpoint
(`/mcp/booksmith`) and the account API (`/accounts/v1/*`).

## The approved deployment SHA

The approved SHA is **the verified `main` HEAD at the moment of dispatch** — not
a branch commit and not a SHA written into this file (a file cannot name the
commit that contains it, and any later push to `main` moves HEAD). The
workflow enforces it with `inputs.sha == GITHUB_SHA` (the `main` HEAD the run
checked out), the "Protect main" checks on that exact commit, a fresh read of
`main` in the protected job and again immediately before `wrangler deploy`, and
pull-request provenance: the newest first-parent `main` commit that changed the gateway,
`commissioning.json` or the release scripts must have arrived through a merged
pull request into `main` (`scripts/mcp_reviewed_gateway.sh`). A direct push to any
of those files blocks every release until the change comes back through a pull
request. This proves the change went through a pull request and `main`'s required
checks; it is **not** proof of independent approval, because ruleset "Protect main"
requires status checks only (no review rule) and repository admins may bypass it.
Independent human approval comes from required reviewers on the
`federation-mcp-production` environment (step 2 below). No repository variable takes part in the approval (the former
`MCP_APPROVED_SHA`, `MCP_AUTO_DEPLOY`, `MCP_CONFIRMED_LIFECYCLE` and
`FIAM_INBOX_COMMISSIONED` variables are no longer read). The value approved for
the first commissioning is recorded on coordination issue #82 (Grok Engineering
ledger comment for the Booksmith integration) together with the checks that
passed on that exact commit.

Earlier instructions in `docs/integration-ledger.md` Entry 5 named the branch
evidence commit `53553c37a56d48820dee8df58ab48fdf65ea4e24`. That commit was never
on `main`, so a dispatch with it fails the exact-SHA gate; it is superseded.

The gateway source revision verified in Entry 6 (`b0c7fd5`) is superseded by
Entry 7, which changes `src/` and the deploy workflow. The current verified
gateway source revision is recorded in the latest `docs/integration-ledger.md`
entry and on #82. Approve the `main` head only if the last commit touching the
gateway is that revision; run this from this directory and compare:

```bash
git log -1 --format=%H -- src ui scripts wrangler.toml package.json ../workflows/federation-mcp-deploy.yml
```

Any other commit there needs a fresh review first.

Always re-derive the SHA immediately before dispatch:

```bash
SHA=$(git ls-remote https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com refs/heads/main | cut -f1)
gh api repos/AIFreedomTrustFederation/www.aifreedomtrust.com/commits/$SHA/check-runs \
  --jq '.check_runs[] | select(.name=="validate" or .name=="acceptance" or .name=="Build and stage release") | .name+" "+.conclusion'
```

## One-time owner setup (not done by the engineering agent)

1. **Cloudflare API token** (owner creates it; agents never mint credentials):
   Account › Workers Scripts › Edit on account `3f55422f6f8c7dd8b74c8d938597dade`
   (plus Account › Account Settings › Read, which Wrangler uses to resolve the
   account). Store it as the environment secret below.
2. **GitHub environment** `federation-mcp-production`: deployment branches
   limited to `main` (custom policy `main`). Required reviewers are the owner's
   choice: keep a reviewer for the first commissioning; routine releases are
   meant to run without manual approval once `MCP_AUTO_DEPLOY` is enabled.
3. **Environment secret** `MCP_CLOUDFLARE_DEPLOY_TOKEN` = the token from step 1.
4. **FIAM-03 email sender (owner; not configured by this branch)** — see
   “FIAM-03 email prerequisite” below. Do not set a test double in production.
5. **Committed commissioning state** (`commissioning.json`, changed only by pull request):
   - `autoDeploy`: `enabled` releases every qualifying `main` push; `disabled` leaves
     only manual dispatch;
   - `fiamInbox`: `verified` once the dedicated acceptance mailbox exists and its
     five environment secrets are stored; `pending` until then, which stops every
     deployment at the inbox preflight;
   - the storage lifecycle is not a setting: `scripts/mcp_commissioning.py` derives
     `declarative-sqlite` from `wrangler.toml` (only the SQLite Durable Object
     classes `AccountStore` and `WorkspaceStore`, no legacy migrations) and refuses
     anything else.
6. **Environment secrets for the live mailbox test** (still secrets; someone must hold them):
   `FIAM_INBOX_IMAP_HOST`, `FIAM_INBOX_IMAP_USER`, `FIAM_INBOX_IMAP_PASSWORD`,
   `FIAM_INBOX_IMAP_PORT` (optional, default 993) and `FIAM_ACCEPTANCE_ADDRESSES`
   (at least six dedicated addresses).

Before the first deploy confirm there is no existing worker named
`aift-mcp-gateway` that would be replaced (there was none on 2026-12-08).

## Commissioning run

```bash
gh workflow run federation-mcp-deploy.yml --ref main -f sha="$SHA" -f confirm=DEPLOY
```

The run: regression tests + Wrangler dry-run → (environment protection) → records the currently deployed version as the recovery version → deploys with `SOURCE_COMMIT=$SHA` → requires `/health` to report exactly `$SHA` → runs the live two-account acceptance (`scripts/mcp_acceptance.py`, including the FIAM-03 verification/recovery checks when the email sender is configured and links can be observed) → runs the Playwright browser end-to-end of the public web app (sign-up, book, chapter, edit/save, illustration upload, Aetherion, PDF/DOCX/EPUB/Markdown downloads, persistence, second-author isolation) → uploads the evidence artifact.

## FIAM-03 email prerequisite (exact; not satisfied by this branch)

The gateway can send only through a configured sender; with no sender it fails closed with `email_sender_unavailable` (or `email_base_url_missing` if the public origin is unset) rather than pretending delivery happened. To support live verification/recovery, the owner must provide and record:

1. **Provider** (for example Postmark, Resend, SES or Mailgun) with a verified sending domain and a verified sender address, plus bounce/complaint handling and delivery monitoring. The provider owns the inbox; the gateway does not.
2. **HTTPS webhook URL** the gateway can POST to (`EMAIL_WEBHOOK_URL`), using the provider's email/webhook API. Plain HTTP is rejected by the sender unless the explicit local-only `EMAIL_WEBHOOK_ALLOW_HTTP=1` is set; do not use that in production.
3. **Credential**: a shared signing secret stored as a Worker secret (`EMAIL_WEBHOOK_SECRET`, HMAC-SHA256 in `X-AIFT-Signature`) or a bearer token (`EMAIL_WEBHOOK_TOKEN`). Use `wrangler secret put EMAIL_WEBHOOK_SECRET`; never commit it. A webhook URL without either credential is misconfigured and fails closed.
4. **Public link origin**: `EMAIL_PUBLIC_BASE_URL` set to the canonical public origin (for example `https://booksmith.aifreedomtrust.com`) so `#verify-email=`, `#reset-password=` and `#confirm-email=` links are absolute. `EMAIL_FROM` must be a sender the domain has verified.
5. **Owner/acceptance**: the named provider account owner, the secret-handling owner, and a live acceptance run against the deployed SHA that captures or observes one verification and one reset link, proves single-use/expiry/replay behavior, and records the exact SHA. Until that run exists, no production email delivery or verified-email availability is claimed.

`/health` reports `email.delivery` as `configured` only when a sender with a credential is present; it is `not_configured` otherwise. The `TestEmailSender` is selected only by `EMAIL_SENDER=test` plus `EMAIL_TEST_DOUBLES=1` and must never be set in a production environment.

### Mail v1 on Cloudflare (free plan): the chosen provider path

Provider for items 1-3 above: Cloudflare Email Service via the `aift-mail` Worker (VPS repo,
`cloudflare/mail-worker/`, design `docs/federation-mail-cloudflare.md`). Deployed 2026-12-08 with its
**kill switch on**; not yet wired to this gateway. On the Workers Free plan Cloudflare delivers only to
**verified destination addresses**, so the gateway gates every send on that status
(`src/email-destinations.mjs`, enabled by `EMAIL_DESTINATION_GATE=cloudflare`):

- Sign-up, resend, reset and email change keep their existing code paths and generic responses. If the
  address is not yet a verified Cloudflare destination, the gateway registers it (Cloudflare emails the
  member a one-time confirmation) and sends nothing; after confirming, the member chooses
  "Resend verification email" and receives the gateway's own single-use link. Cloudflare's confirmation
  is never treated as proof of account ownership.
- Abuse limits: the existing per-address and per-client caps run first, with per-client keys on the IPv4
  address or IPv6 /64 (`clientKey`, ported verbatim from 276a9fec on PR #95). New destinations are refused
  when 25 are pending or the account holds 190 of Cloudflare's 200; unconfirmed destinations older than
  24 hours are pruned. Turnstile is not on this branch and is not added here.
- Account deletion and a confirmed email change remove the retired address from Cloudflare (best effort).
- Logs carry reason codes only: no address, token, link or body.

Gateway configuration at go-live (none of it is set yet):

| Name | Kind | Value |
|---|---|---|
| `EMAIL_WEBHOOK_URL` | var | `https://aift-mail.aifreedomtrust.workers.dev/v1/send` |
| `EMAIL_WEBHOOK_SECRET` | secret | the same HMAC secret as the `aift-mail` Worker's `MAIL_RELAY_HMAC_SECRET` |
| `EMAIL_FROM` | var | `Booksmith AI <no-reply@mail.aifreedomtrust.com>` |
| `EMAIL_PUBLIC_BASE_URL` | var | `https://booksmith.aifreedomtrust.com` |
| `EMAIL_DESTINATION_GATE` | var | `cloudflare` |
| `CF_EMAIL_ACCOUNT_ID` | var or secret | the Cloudflare account id (not committed) |
| `CF_EMAIL_DESTINATIONS_TOKEN` | secret | founder-created API token: **Account > Email Routing Addresses > Edit**, this account only, nothing else |

## Routine releases (no manual intervention)

With `autoDeploy` set to `enabled` in `commissioning.json`, every push to `main` that touches
`.github/federation-mcp-candidate/**`, `scripts/mcp_acceptance.py` or the deploy
workflow runs the same pipeline automatically. `main` itself only accepts
commits whose `validate`, `acceptance` and `Build and stage release` checks
passed (ruleset 27999774).

## Rollback

After commissioning, every deployment requires a verified recovery baseline before
publishing: a single Worker version receiving 100% of traffic, a healthy gateway,
and a full source commit. Failure to query or validate that baseline stops the
release; it is not treated as a first deployment. A new, uncommissioned Worker
requires a separate reviewed commissioning procedure.

If the deploy command or subsequent operational checks fail, rollback targets the
captured version. The pipeline checks both the actual Cloudflare deployment
version and the exact prior source commit, and includes recovery receipts in the
release artifact. A failed evidence upload is not a reason to revert an otherwise
healthy deployment. Rollback preserves Durable Object data; it does not restore
data or undo AI requests. Additive schemas still require compatibility review;
destructive or irreversible migrations require a separate recovery plan.

Live rollback has not yet been demonstrated. Before a controlled drill, verify
the currently active version, previous version, storage compatibility, authorized
synthetic test accounts, manuscript preservation checks, the abort procedure and
the restoration target. Run under the existing production deployment concurrency
lock, then verify exact version and commit, account isolation, manuscript
persistence and exports before reporting success. Do not intentionally fail a
routine production deployment merely to exercise rollback.

Manual recovery is an operator action: inspect `npx wrangler@4.171.0 deployments status`,
select the approved version, confirm storage compatibility, execute
`npx wrangler@4.171.0 rollback <version-id> -m "<reason>"`, and repeat exact-version,
health and operational acceptance verification.

## Independent verification

`federation-mcp-acceptance.yml` (manual dispatch: base URL + expected SHA)
re-runs the acceptance and the browser end-to-end against the live URL at any
time, independent of the deploy run. Health is self-reported provenance; the
acceptance and browser runs are the operational evidence.

## Not claimed

- No custom-domain route (`/mcp/*` on aifreedomtrust.com) — a separate owner act.
- No email provider, verified sending domain, webhook credential or production email delivery is commissioned by this source change; the FIAM-03 sender is a candidate seam and `/health` reports `not_configured` until the owner configures it.
- Hosted Aetherion drafting uses only the Worker's Workers AI binding
  (`[ai] binding = "AI"`, no key or secret); commands stay deterministic. Live
  acceptance runs with `--require-hosted-ai`.
- Acceptance clients must send a real User-Agent: Cloudflare's edge Browser
  Integrity Check answers the default `Python-urllib/*` agent with
  `403 error code: 1010` before the Worker runs (run 48039342568).
- Illustrations are author-supplied images; no hosted image generation.
- The PDF is a portable reading PDF; LaTeX typesetting remains the canonical
  Booksmith Runtime pipeline.

## Browser acceptance on the custom domain — the one CSP exception

The proxied custom domain receives Cloudflare edge injections that the app's
strict CSP (`script-src 'self'`) blocks. The owner authorized exactly one
exception (t89u, #82): the JavaScript Detections (bot detection) inline script
(`__CF$cv$params`, `/cdn-cgi/challenge-platform/`) on `booksmith.aifreedomtrust.com`.
`e2e/csp-exception.mjs` matches it by host, the exact `script-src 'self'` inline
refusal, and the sha256 of an inline script in the served HTML carrying both
signatures; it is printed as `[EXPECTED-WARN]` and counted in the summary. Every
other CSP violation or console/page error still fails. The Cloudflare Web
Analytics beacon (`static.cloudflareinsights.com/beacon.min.js`, injected for
browser user agents) is **not** covered and fails the browser test on the custom
domain until the owner either authorizes it or turns off Web Analytics snippet
injection for the hostname. `Cache-Control: no-transform` is deliberately not
used: it would also stop JavaScript Detections. The CSP is not relaxed.


## Federation sender transition (candidate; not deployed)

The gateway default is `AI Freedom Trust Federation <no-reply@mail.aifreedomtrust.com>`. Coordinate the explicit `EMAIL_FROM` and relay `MAIL_FROM` in one controlled commissioning window; the current relay requires exact equality and will reject a mismatch. Preserve the existing authenticated envelope address, provider allowlist, signing, limits and kill switches. The historic commissioning values above describe the prior configuration. Do not switch the public identity-link origin until the canonical Federation homepage login route actually processes verification and reset fragments; keep the functional origin until real inbox acceptance proves the replacement. App-specific senders require separately authorized workload-bound identities, not arbitrary From overrides.


### Shared email destination safety and real-inbox acceptance

The Cloudflare destination account may include existing operator and other service addresses. FIAM account deletion/email change must not remove those provider entries, and automatic stale-entry pruning is disabled until exclusive ownership and safe cleanup are implemented. All pending destinations count toward the capacity cap. Operator review must reconcile stale entries and privacy retention using the authorized provider path; no blind deletes. Pre-verified dedicated canary destinations must remain separate from operator and member addresses. The actual inbox-based production acceptance runner must be commissioned before FIAM-03 production integration; never point a production gateway at test capture or skip the release gate.
