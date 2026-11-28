# What gets published

The site has no build step. Both hosts publish the repository root of `main`:

* **GitHub Pages** (legacy branch publishing from `main` `/`).
* **Cloudflare Pages** project `aifreedomtrust` (planned), with the output
  directory set to the repository root.

## Ignore files

Cloudflare Pages Git builds have no `.cfignore`/`.pagesignore` equivalent for a
static output directory, and `_redirects` cannot return 404. Without a build
step that copies an allowlist into a separate directory, every tracked file in
the output directory is uploaded. Cloudflare Pages does not upload the `.git`
directory. The repository is public on GitHub, so the published set adds no new
exposure beyond what GitHub already serves.

## Published non-page content (reviewed)

| Path | What it is | Sensitive? |
| --- | --- | --- |
| `docs/` | Public documentation (status, validation, security notes, maps) | No — public by design |
| `scripts/` | Validation and maintenance scripts | No secrets; `aift-pages-repair.sh` is documented as mutating and must not be run routinely |
| `tests/` | Unit and browser test sources | No secrets |
| `source/`, `release/`, `validation/`, `data/` | Living Universe source, release manifests, evidence data | No secrets |
| `.aift/`, `.github/` | Federation metadata and CI workflows (dot-directories) | No secrets; workflows reference secret *names* only |
| `AGENTS.md`, `FEDERATION*.md`, `aift.repo.json` | Governance and metadata | No |

## Enforcement

`scripts/check_published_site.py` (run in the Portal Validation CI job) fails if
any tracked file:

* has a credential-like name (`.env*`, `.dev.vars`, `.npmrc`, `.netrc`, private
  keys, `*.pem`/`*.key`/`*.p12`, `credentials`/`secrets` files, `wrangler.*`);
* contains a recognizable secret (private key block, GitHub/AWS/Slack/Google/Stripe
  tokens, or an assigned API token value).

Never commit secrets. If a future change needs non-public files in the repo,
introduce a build step that copies an explicit allowlist into a `public/`
directory and point the Pages output directory at it.
