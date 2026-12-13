# Cloudflare verification receipts and gated production promotion

This document describes the Federation publication path implemented by
`.github/workflows/cloudflare-pages-deploy.yml`.

## Trust boundary

GitHub is the source, build, artifact, promotion and publication authority.
Cloudflare is the primary execution and mandatory verification layer. The
receipt is a GitHub-produced attestation bound to Cloudflare evidence. Cloudflare
does not sign the receipt; the Pages API returns deployment and live-site
evidence, GitHub verifies that evidence, binds the exact deployment ID, release
manifest and GitHub run, and consumes the receipt before promoting production.

This is an evidence verification receipt, not a Cloudflare-signed runtime
attestation. Independent execution evidence is collected where Cloudflare can
run it; the production post-publication check is an independent live-site check
from GitHub's runner.

## Pipeline

```text
main/PR
  -> gate: full test suite, static validation, sitemap, published-site check,
     staging, release manifest, artifact check
  -> deploy: Cloudflare preview deployment for the exact commit
  -> preview-verify: independent production verifier against the preview
     (URLs, cache policy, release commit, browser matrix)
  -> receipt: bind preview evidence + deployment ID + release manifest + GitHub run
  -> deploy-production: re-verify the preview receipt, record the previous
     production deployment, deploy production, resolve the new deployment ID
  -> verify: independent production + www + purge + browser verification
  -> final receipt: bind production evidence, production IDs and the accepted
     preview receipt
  -> #82 checkpoint
```

Any production-verification failure rolls back to the previous production
deployment. The previous deployment ID is captured before the production deploy
and the new deployment ID is resolved after Wrangler succeeds. If the production
deploy succeeds but the post-publication verification or receipt validation
fails, `scripts/production_rollback.py` restores the previous deployment. If the
run never deployed production, the rollback guard is a no-op.

The `production-watch` workflow watches this workflow by name. It will not
auto-redeploy a failed run; it reports the failure and requires the cause to be
corrected.

## Receipt

The receipt schema is `aift.cloudflare-verification-receipt/v1`. It binds:

- exact commit and ref;
- Cloudflare Pages project, deployment ID and deployment URL;
- SHA-256 of the verifier evidence and the staged `release.json`;
- URL, content, browser, release, www, redirect, purge-capability and
  discrepancy checks;
- GitHub repository, run ID, run URL, workflow, event, actor and head SHA;
- for production, the accepted preview receipt ID and the previous/current
  production deployment IDs.

The receipt ID is the SHA-256 of the canonical receipt body without the
`receipt_id` field. Verification recomputes that ID and checks every binding.
A changed commit, evidence, release manifest, deployment ID or run ID is
rejected.

`scripts/cloudflare_verification_receipt.py` has `generate` and `verify`
subcommands. The workflow uses them at both stages:

```bash
python3 scripts/cloudflare_verification_receipt.py generate \
  --mode preview --evidence evidence/production.json --site _site \
  --deployment-id "$PREVIEW_ID" --deployment-url "$PREVIEW_URL" \
  --out preview-receipt.json

python3 scripts/cloudflare_verification_receipt.py verify \
  --mode preview --receipt preview-receipt.json \
  --evidence evidence/production.json --site _site \
  --expected-commit "$COMMIT" --require-deployment-id
```

The production stage passes `--preview-receipt` and
`--production-ids` and verifies the chain before the final receipt is accepted.

## Deployment resolution and rollback

`scripts/cloudflare_pages_api.py` resolves the exact Pages deployment ID from
the Cloudflare API for a commit, with a short retry for API lag. Wrangler does
not expose a machine-readable deployment ID, so the receipt must not rely on the
URL alone. The production snapshot records the previous deployment before the
promotion and the current deployment after Wrangler succeeds. The rollback script
is fail-closed: it does nothing if the run did not deploy production, and it
refuses to roll back if the snapshot has no previous deployment ID.

Rollback uses a separate `CLOUDFLARE_PAGES_API_TOKEN` (the Pages-capable API
token) when available, so the purge token used for cache probes is not the only
credential that can restore production.

## Access governance

Only GitHub and the authorized Grok administrative integration have direct
Cloudflare access. Hermes and other engineering agents submit work through
GitHub. No Cloudflare credential is placed in a repository, public artifact,
log, prompt or this report. The workflow consumes repository/environment
secrets only.

## Running it manually

Dispatch `Cloudflare Pages release` on `main` to run the full gate, preview,
receipt, production promotion and post-publication verification. The workflow
also runs automatically on `push: main` and on pull requests (preview only).

## Release admission and retained evidence

The `Build and stage release` job runs for all pull requests. Fork and Dependabot pull requests are build-only: they do not enter a Cloudflare environment or request deployment credentials. A same-repository human-authored PR may deploy a preview. PR artifacts are checked out and stamped at the exact PR head; the production jobs require a push or manual dispatch on `main`. Missing approved deployment credentials cause an explicit failure before Wrangler. Production evidence and the final receipt must upload successfully before acceptance; a failure follows the existing rollback path. Never grant production credentials to Dependabot or switch to `pull_request_target` to run untrusted PR code.
