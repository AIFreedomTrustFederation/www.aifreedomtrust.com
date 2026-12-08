# Federation MCP gateway production commissioning

Candidate source only, not authorization to deploy. The workflow
`federation-mcp-deploy.yml` runs only by manual dispatch from `main` at an exact
approved SHA, with the typed `DEPLOY` confirmation. GitHub requires
`workflow_dispatch` definitions on the default branch before dispatch. This is a
**new** worker (`aift-mcp-gateway`); there is no existing namespace or recovery
version to preserve — the first deploy creates the worker and its SQLite DO
namespaces, and later deploys use the previous successful version as recovery.

**Verified `main` revision.** The gateway source was integrated and verified on
`main` at `b0c7fd50ea5abbc011bb412357bdc37c795aaeb9` (docs/integration-ledger.md
Entry 6). Feature-branch SHAs such as `53553c3` are not on `main` and cannot be
deployed. Approve the `main` head at dispatch time, and only if
`git diff --stat b0c7fd50ea5abbc011bb412357bdc37c795aaeb9 <head> -- src wrangler.toml package.json ../workflows/federation-mcp-deploy.yml`
(run from this directory) prints nothing; any change there needs a fresh review.

Configure the protected environment `federation-mcp-production` with required
reviewers and main-only deployment restrictions **before** enabling deployment.
Naming an environment does not establish protection. The workflow requires:

- `MCP_APPROVED_SHA` == the approved main commit (`GITHUB_SHA`)
- `MCP_CONFIRMED_LIFECYCLE` == `declarative-sqlite` (the worker declares SQLite
  DOs only; no legacy migration or lifecycle operation)
- Secret `MCP_CLOUDFLARE_DEPLOY_TOKEN` scoped to this Worker, never the Worker
  runtime token

Before authorizing the exact main SHA, the owner/Grok/operator must independently
reconcile: the intended worker name and account, the two DO classes
(`AccountStore`, `WorkspaceStore`) and their SQLite storage, the migrations tag
(first deploy only), bindings/variables (`SOURCE_COMMIT`, `SOURCE_REPOSITORY`,
`keep_vars`), observability settings, and the absence of any existing production
worker under that name that would be replaced. If the live state differs, stop
and reconcile the candidate. The workflow variables are operator attestations,
not independent live verification.

The deploy job verifies the approved SHA and lifecycle variables, deploys with
`wrangler@4.171.0 deploy --var SOURCE_COMMIT:<sha> --keep-vars`, then polls
`https://aift-mcp-gateway.aifreedomtrust.workers.dev/health` until it reports
`service: aift-mcp-gateway` and the exact `sourceCommit`. A failed deploy or
health check stops the run; do not automatically roll back. Health is a
self-reported commit check, not independent deployment provenance or
end-to-end acceptance.

After a green deploy, the owner runs the live acceptance (this is the
independent step the workflow does not do):

```bash
python3 scripts/mcp_acceptance.py \
  --base https://aift-mcp-gateway.aifreedomtrust.workers.dev \
  --expect-commit <approved-sha>
```

then dispatch `federation-mcp-acceptance.yml` with the same base and expected
commit for a hosted record. Only then consider routing `/mcp/*` on the zone — a
zone change is a separate owner act, and the workers.dev URL is not the
production route.

Recovery: after the first successful deploy, record its Cloudflare version UUID
as the recovery version; use only the previous compatible version with
authorization. The candidate performs no automatic rollback, and a
deploy/health failure means stop and reconcile. No schema/storage migration is
declared, so a bad deploy is a redeploy of the previous revision, not a data
migration — but that is a plan, not a tested rollback until a second deploy
exists.

Not claimed by this document: independent verification of the deployed worker,
runtime acceptance beyond the scripts above, rollback compatibility, or that
the gateway is operationally ready for authors. Grok/operator must confirm
those separately before any public use.
