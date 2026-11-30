# Shared Cloudflare infrastructure acceptance

This candidate adds an hourly and manually dispatchable read-only audit. Claude, GPT/Codex and operators can use the same GitHub source and Actions run summaries; it does not establish a Cloudflare MCP connection for either agent.

## Activation gates

1. Review and test the candidate in isolation. Existing Cloudflare Pages workflow can deploy on same-repository pull requests and main pushes. Do not open a PR or merge until the operator has approved that side effect or the deploy gate is safely separated. This audit itself never deploys.
2. Reuse the existing repository Actions secret `CLOUDFLARE_API_TOKEN` under the operator-approved credential consolidation. Main-branch run [46359048850](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/actions/runs/46359048850) verified active user-token authentication, Zone read and Pages project-list read. Single Redirect Read and individual Pages custom-domain reads remain unverified. The audit uses GET only; this does not reduce the actual privileges of the credential, and a dedicated least-privilege credential remains preferable if one is already available. Do not broaden token permissions or create new tokens automatically.
3. Never paste credentials into an AI conversation or commit them. GitHub does not return secret values. A missing, malformed, or insufficiently scoped credential makes authenticated acceptance fail explicitly while public checks still run.
4. Once approved and on the default branch, run the Cloudflare shared readiness workflow once; inspect its job summary and exact commit. Scheduled runs occur hourly at minute 43 UTC, subject to GitHub scheduling delays.
5. For actual Cloudflare dashboard access, each agent needs independently authorized OAuth access to https://mcp.cloudflare.com/mcp (subject to plan support). The shared audit is not a substitute for account edit permissions.

## Confirmed baseline (operator Termux, November 29, 2026 Pacific)

- Apex HTTPS 200; ordinary HTTP and WWW redirects 301, preserving paths and query.
- HTTPS HSTS max-age=15552000; includeSubDomains.
- HTTP and HTTPS WWW ACME and PKI probe URLs redirect to the apex (known exception defect).
- Dummy apex validation paths returned HTML 200; this does not establish a valid CA challenge.
- DNS and detailed TLS inspection were not completed because Termux tools were missing.

## Authorized one-time repair

The audit is GET-only. An authenticated operator or separately authorized agent must inspect the actual redirect implementation, capture the complete original rule for rollback, and edit only the confirmed canonical redirect expression to exclude /.well-known and paths beginning /.well-known/. Preserve the existing target, query-string behavior, status, rule order and unrelated rules. For a Single Redirect, a possible matching expression is:

    (http.host eq "www.aifreedomtrust.com" and not starts_with(http.request.uri.path, "/.well-known/") and http.request.uri.path ne "/.well-known")

Do not guess rule IDs, use the shared audit credential for mutations, modify DNS, deploy, weaken security controls or assume a 200 HTML dummy response proves validation. Re-run the public checks and confirm both Pages custom domains and certificate issuance. Restore the original rule if normal routes regress. Read-only audit does not perform this mutation or establish rollback.

References: https://developers.cloudflare.com/ssl/edge-certificates/changing-dcv-method/troubleshooting/ and https://developers.cloudflare.com/pages/configuration/debugging-pages/
