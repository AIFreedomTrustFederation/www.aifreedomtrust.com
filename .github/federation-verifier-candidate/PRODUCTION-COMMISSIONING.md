# Federation verifier production commissioning

Candidate source only, not authorization to deploy. The workflow runs only by manual dispatch from main, at the exact approved SHA. The existing integration branch must be reconciled into main using authorized repository protections. GitHub requires workflow_dispatch definitions on the default branch before dispatch. Configure the federation-verifier-production environment with required reviewers and main-only deployment restrictions before enabling deployment. Merely naming an environment does not establish protection.

Before authorizing the exact main SHA, Grok/operator must independently reconcile the current live version, 100% traffic allocation, declarative SQLite lifecycle (live audit reports a SQLite VerifierReceipt export with no legacy tag), namespace/class/bindings, D1 schema, schedules, routes and settings, historical data, required secret names, credential lifecycle and a tested recovery procedure. Confirm the candidate config is compatible; if the live export or namespace differs, stop and reconcile the candidate. The workflow variables below are operator attestations, not independent live verification.

Protected GitHub environment:
- VERIFIER_APPROVED_SHA: exact authorized main commit
- VERIFIER_CONFIRMED_LIFECYCLE: declarative-sqlite only after independent confirmation
- VERIFIER_RECOVERY_VERSION: actual previous deployable Cloudflare version UUID, not deployment ID
- Secret VERIFIER_CLOUDFLARE_DEPLOY_TOKEN: scoped deploy credential, never the Worker runtime token

Worker runtime bindings/secret names: EVIDENCE_READ_TOKEN, EVIDENCE_WRITE_TOKEN, OIDC_POLICY_JSON, GITHUB_READ_TOKEN (current implementation; renewable App integration still required), VERIFIER, DB. Preserve existing valid secrets. Do not put runtime secret values in TOML, GitHub output or chat. Do not copy the App private key unnecessarily. Policy must pin the actual authorized workload and explicitly opt in to metadata-only persistence if appropriate.

Manual deployment runs source syntax, full regression tests, and a Wrangler dry-run before the protected deployment job; the package has no install dependencies. Wrangler CLI pinned to 4.171.0; its package dependency resolution is not a lockfile. Runtime SOURCE_COMMIT is supplied with --var, not just runner env; keep-vars preserves existing dashboard variables. Health is a self-reported commit check, not independent deployment provenance or end-to-end acceptance. A failed deployment/health check stops the run; do not automatically roll back schema/storage changes. Use the reviewed recovery plan and exact prior compatible version only with authorization.

Grok independently checks deployment/version identity, source mapping, actual GitHub OIDC admission, workflow completion, canonical D1 metadata receipt, cron, replay, concurrency, expiry and persistence recovery. Artifact-required verification and renewable credential integration are separate unfinished requirements. No automatic publication of unverified claims.

The operator audit reported active recovery version 72042284-214e-47c3-9cba-384f33aae8c5 and existing SQLite namespace dd6d58547bbf457db61e987d792b05b2. Re-read these at commissioning; the recovery version may change. The protected job checks the live export, namespace, D1 database and unchanged active recovery version before deploying. No new class or legacy migration is declared. The audit reported DB binding, OIDC_POLICY_JSON and GITHUB_READ_TOKEN absent; the config adds the existing D1 binding, and runtime authentication must be provisioned separately before operational acceptance. The preflight does not establish rollback compatibility or runtime readiness.
