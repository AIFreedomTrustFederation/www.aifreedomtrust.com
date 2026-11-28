# Public Portal Status

This is the canonical status record for `www.aifreedomtrust.com`. It separates the public website's implemented behavior from federation roadmap and project claims.

## Current implementation status

| Area | Status | Evidence |
| --- | --- | --- |
| Repository role | Active public portal | README, AGENTS, static site, and docs exist. |
| Deployment model | GitHub Pages static site (live); Cloudflare Pages planned, not live | README lists GitHub Pages deployment from `main` root. Cloudflare Pages plan: `docs/custom-domain-setup.md`. |
| Build step | None required | Site is plain `index.html`, `styles.css`, and assets. |
| Public project inventory | Active | `docs/public-repo-inventory.md` lists visible public repos. |
| Public maturity labels | Active | Site separates empirical, production-facing revenue-unverified, and doctrinal/conceptual claims. |
| Custom domain | Planned, not live | Canonical target is the apex `https://aifreedomtrust.com/` via Cloudflare Pages; no custom domain or DNS record is configured yet. No GitHub `CNAME` file is used. |
| Production claims | Limited | Public claims must defer to canonical repo evidence. |
| Security audit | Not audited | No formal security audit is claimed. |

## Current verification evidence

Last local stewardship update: 2026-06-20.

Checks appropriate for this static portal:

- `git diff --check`
- `python -m unittest discover -s tests -v` and `python scripts/validate_static_site.py` for local HTML targets, fragments, unsafe URL schemes, and prohibited remote HTML resources across the five published HTML pages
- `python scripts/generate_sitemap.py --check` and `python scripts/check_published_site.py` for sitemap freshness, links/assets on every public page, `_headers`, and published-file secret checks
- local HTTP preview with `python -m http.server`
- HTTP checks for `/`, `/styles.css`, `/assets/aift-federation-hero.png`, and key docs

## Public claim boundaries

- Do not claim custom-domain launch until the Cloudflare Pages custom domain is active, DNS resolves to it, and HTTPS responses are verified.
- Do not claim AetherCore external review until AI-Freedom-Trust records reviewer evidence.
- Do not claim Capital City Provisions revenue verification until operating metrics are published.
- Do not claim AIFT-Forge stable release until release artifacts, hashes, and approvals exist.
- Do not claim audited security status for any repo without an audit artifact.

## Known blockers

- The automated static validator does not verify external navigation destinations, browser-executed Tree modules or remote manifests, or live Pages responses.
- Custom domain is still a roadmap item.
- Public inventory needs a recurring update rhythm as repo statuses change.

## Next best repair

Add browser-level verification of the Living Tree's remote module and manifest integration, with separate checks for external links and live Pages responses. Do not treat these portal checks as proof that linked repositories are operational.
