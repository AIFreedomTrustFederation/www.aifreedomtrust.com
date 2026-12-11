# Termux commissioning tools

Canonical source location for the operator tooling developed on 2026-12-07. The updater and read-only Cloudflare audit are byte-identical to the scripts delivered to the operator. All historical commissioning scripts are preserved for engineering traceability in archive/. They are superseded and must not be used to deploy: they expect the obsolete tagged v1 migration and old main SHA. The canonical GitHub deployment workflow is the only production deployment route.

## Supported operator tools

- aift-termux-update.sh: existing Termux/PRoot updater. Does not reinstall the distro or intentionally remove models; run only when updates are needed.
- aift-cloud-audit.sh: read-only infrastructure inspection; supports --self-test and --token-file. Its report is diagnostic, not final acceptance. An exit of zero does not independently prove all infrastructure prerequisites.
- save-cloudflare-token.sh: initializes a local owner-private token file, preserves an existing file by default, and only replaces it with explicit --replace. Format validation is not authentication.

The shared credential location is ~/.config/aift/cloudflare-deploy.token (directory mode 700, file mode 600). The value stays on the operator device; do not commit it, copy it to Downloads, print it, or share it in chat. This is permission-protected local storage, not an independently encrypted vault. Use a restricted, unexposed token; revoke the particular token if exposed. Existing saved credentials do not need to be entered again.

## Update without downloading temporary chat attachments

Use the already-authenticated GitHub CLI and a reviewed, exact commit. Example from Termux:
    repo=AIFreedomTrustFederation/www.aifreedomtrust.com
    rev=$(gh api "repos/$repo/branches/main" --jq .commit.sha)
    # Review the revision and CI before executing downloaded code.
    gh api -H 'Accept: application/vnd.github.raw+json' "repos/$repo/contents/.github/federation-verifier-candidate/operator/termux/aift-cloud-audit.sh?ref=$rev" > "$HOME/aift-cloud-audit.sh"
    bash -n "$HOME/aift-cloud-audit.sh" && bash "$HOME/aift-cloud-audit.sh" --self-test

Run the read-only audit when needed using the existing private credential file. Production deployment, credential provisioning and operational acceptance require their own authorization and evidence. No local package state, shell history, token files, private keys, logs, screenshots, or device contents are published here. This source snapshot does not claim to synchronize unrelated local repositories or complete runtime App credentials.

## Historical source integrity

The original operator-delivered script Git blob IDs are recorded below. Archive files are intentionally non-executable and retained only for history.
- aift-termux-update.sh: 2af0f318efe2040735aa29fe152612aa337d0682
- aift-cloud-audit.sh: 0d5f4316a7d6bc8cb578637499c4d8b70ecb1fbe
- archive/aift-production-commission.sh: 029ec772f0b2266613a2e1d9cb9119300df8dee4
- archive/aift-production-automation.sh: a797ff5f5ab3a0876be42554be4507a87ed5fd3e
- archive/aift-production-automation-v2.sh: 3809133a05e6a16dac72c39736bf63ab23447e4a
- archive/aift-production-automation-v3.sh: d820b208137483cffabb9c83cbea41336e2dbc59
- archive/aift-production-automation-v4.sh: a0519d8caca8c77e389f21353179f9a3f845d822
- archive/aift-production-automation-v5.sh: f9ca89017d06a67bcd50a49abfb9225b377f7ee2
- archive/aift-production-automation-v6.sh: 9bc0f59ca8e2b5f1be5f0d0ae31e6c6cb28b102a

## Permanent Cloudflare DNS health verification

The canonical DNS verifier is [scripts/cloudflare_dns_health.py](../../../../scripts/cloudflare_dns_health.py).
It replaces the standalone DNS recovery guide for repeated use. It checks active token,
expected active zone, DNS list authorization, and the exact DNS-only Biozoe CNAME.
It performs only GET requests, never modifies DNS, and does not establish write permission.
The operator's successful Termux run on 2026-12-11 established DNS read access;
the hosted job must separately prove access for its own credential.

For a one-time local installation, review the exact main revision and its CI first,
then use the already authenticated GitHub CLI:

    repo=AIFreedomTrustFederation/www.aifreedomtrust.com
    rev=$(gh api "repos/$repo/branches/main" --jq .commit.sha)
    mkdir -p "$HOME/.local/bin"
    tmp=$(mktemp "$HOME/.local/bin/.cloudflare-dns.XXXXXX")
    if gh api -H 'Accept: application/vnd.github.raw+json' "repos/$repo/contents/scripts/cloudflare_dns_health.py?ref=$rev" > "$tmp" && python "$tmp" --self-test; then
      chmod 700 "$tmp"
      mv "$tmp" "$HOME/.local/bin/aift-cloudflare-dns.py"
    else
      rm -f "$tmp"
    fi

    python "$HOME/.local/bin/aift-cloudflare-dns.py"

The tool uses the existing CLOUDFLARE_API_TOKEN environment variable or reads the
owner-private ~/.config/aift/cloudflare.env assignment without executing that file.
This is separate from the deployment token documented above.

For unattended verification, the Cloudflare DNS health workflow runs hourly at
minute 37 UTC, on relevant main pushes and on manual dispatch. Configure the
repository Actions secret CLOUDFLARE_DNS_READ_TOKEN with a **separate** Cloudflare
token restricted to aifreedomtrust.com, Zone Read and DNS Read only.
Never use an administrator or deployment credential for this job. Missing or
unauthorized credentials fail the job; PRs run only offline fixtures and receive
no DNS token. The workflow does not have a DNS mutation operation.
