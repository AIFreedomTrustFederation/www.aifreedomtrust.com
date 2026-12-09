# Cache policy and production verification

Visitors should never have to clear a cache to see the current site. This page
describes how aifreedomtrust.com achieves that, how it is checked after every
deploy and every hour, and what happens when something is wrong.

## Policy

Set in [`_headers`](../_headers) and enforced by `tests/test_cache_policy.py`.

| What | Cache-Control | Effect |
| --- | --- | --- |
| HTML pages, `sitemap.xml`, `robots.txt`, JSON manifests and registries (`data/`, `assets/**/*.json`), every non-versioned CSS/JS/MJS file | `public, max-age=0, must-revalidate` | Browsers and Cloudflare keep a copy but ask before reusing it (ETag, usually a fast `304`). A deploy is visible on the next page load. |
| Federation Identity entry (`/login`, `/login.html`) | `no-store` | No caching; no-referrer and script-free CSP. |
| `release.json` (deployed commit + file hashes) | `no-cache, no-store, must-revalidate` | Always fresh. |
| Non-versioned images and fonts (`*.png`, `*.jpg`, `*.webp`, `*.svg`, `*.woff2`) | `public, max-age=3600, stale-while-revalidate=86400` | Reused for an hour, then refreshed in the background. If an image changes meaning, give it a new file name. |
| Fingerprinted files in `assets/immutable/` (content hash in the name, e.g. `app.3f9a2c1b.js`) | `public, max-age=31536000, immutable` | Cached for a year. The test refuses files there without a hash in the name. |

Security headers (`X-Content-Type-Options`, `X-Frame-Options: SAMEORIGIN`,
`Referrer-Policy`, `Permissions-Policy`) apply to every path. HSTS (180 days,
include subdomains), Always Use HTTPS, TLS 1.2+, Brotli and HTTP/3 are set on the
Cloudflare zone and are unchanged.

Cloudflare zone setting **Browser Cache TTL = Respect Existing Headers**
(changed 2026-12-01 with the operator's approval; it was 4 hours, which
overrode `max-age=0` and let browsers show old pages for up to 4 hours).

There are no service workers on the site; `tests/test_cache_policy.py` keeps
it that way unless a reviewed one is added (a service worker can pin old pages
regardless of HTTP headers).

`_headers` rules apply in file order and values of the same header are joined;
a narrower rule must `! Cache-Control` before setting its own value, and must
come after the broader rule.

## Verification

`scripts/stamp_release.py` writes `release.json` into the staged site at deploy
time. `scripts/verify_production.py` then checks production:

1. `release.json` on the canonical URL names the deployed commit (waits up to 4 minutes).
2. Every canonical URL in `sitemap.xml`, key assets and the `www` host return 200 and
   exactly the staged bytes (SHA-256).
3. When a canonical copy differs, one cache-busted fetch tells *stale cache* (busted copy
   matches: purge that URL and re-check) from *edge transformation* (both copies identical,
   e.g. Cloudflare e-mail obfuscation: recorded, not a failure) from *wrong content* (failure).
4. Cache and security headers match the policy; `http://` redirects to `https://`.
5. Desktop Chromium (1280×800) and an emulated Android phone (Pixel 7) load the homepage,
   site map, Tree, Works, AIFT-OS, Library, Explore, Living Universe and Tree of Emergence:
   status 200, a visible `h1`, no script errors, no sideways scrolling. These run against the
   same production deployment on `aifreedomtrust.pages.dev`, because the zone's Bot Fight Mode
   answers headless Chrome from CI with a 403 challenge.

Cloudflare rewrites HTML at the edge on this zone (Bot Fight Mode JavaScript detections add a
per-request script; Web Analytics adds its beacon; e-mail obfuscation encodes addresses). The
verifier undoes these before comparing and lists them in the evidence; they are not staleness.

Evidence: JSON (`aift.deploy-evidence/1`) plus screenshots, uploaded as a workflow
artifact; a summary in the run page.

| When | Workflow | On failure |
| --- | --- | --- |
| After every production deploy | `cloudflare-pages-deploy.yml` → `verify` job | Stale URLs purged (targeted); job fails; comment on #82 with the discrepancies. |
| Hourly (`:17`) | `production-watch.yml` | Same checks against the commit production serves, plus the Federation GitHub Pages sites (`scripts/check_federation_sites.py`, informational). If production is behind `main` for 30+ minutes with no deploy running or failed, it re-runs the deploy workflow on `main` once (the full gate runs first). Reports on #82 only when the state changes. Stands down (no verdict) while a deploy run of `main` started in the last 3 hours is in progress, since the served release can switch mid-check and that deploy's own `verify` job covers it. Pull-request runs (preview only) and runs stuck in the queue longer than that do not count. |

Purging needs a Cloudflare token with *Zone → Cache Purge* in `CLOUDFLARE_PURGE_TOKEN`
(falls back to `CLOUDFLARE_API_TOKEN`). Without that permission, stale URLs are reported
but not purged.

## Self-healing and maintenance (no manual steps)

| Workflow | When | Does |
| --- | --- | --- |
| `cloudflare-sync.yml` | daily 23:41 UTC, and on any change to `cloudflare/` or `scripts/cloudflare_admin.py` on main | Token status (warns on #82 30 days before either token expires); audit against `cloudflare/*.json`; on drift plans and applies the fix, re-audits and triggers the Production watch. **Change Cloudflare by editing `cloudflare/*.json`; dashboard edits to these settings are reverted.** |
| `dependabot-automerge.yml` | each Dependabot GitHub Actions PR | Minor/patch: waits for every check, then squash-merges. Major: comment, left for review. |

## Other Federation sites

The other public sites are GitHub Pages project sites (`aifreedomtrustfederation.github.io/<repo>/`).
GitHub Pages sends its own `Cache-Control: max-age=600` that cannot be changed, so those
sites can be up to ten minutes behind after a deploy. The hourly watch records, for each,
whether its latest Pages deployment matches its default branch and whether it answers 200.
Any site moved to Cloudflare Pages should copy this `_headers` policy and the two
scripts.

## Credentials

| Secret | Where | Scope | Used by |
| --- | --- | --- | --- |
| `CLOUDFLARE_PURGE_TOKEN` | repository secret | Zone → Cache Purge on aifreedomtrust.com, no expiry | deploy `verify` job and hourly watch (targeted purges, no approval) |
| `CLOUDFLARE_PURGE_TOKEN` holds **AIFT-FEDERATION-AUTOMATION** | | Cache Purge, Cache Settings write, Pages write, read-only zone/DNS/analytics/bot settings; all zones in the account | |
| `CLOUDFLARE_ADMIN_TOKEN` | **environment secret** in `cloudflare-admin` (branch `main` only; no per-run approval by operator decision 2026-12-01) | **AIFT-FEDERATION-ADMIN**: zone, settings, DNS, cache, rules, SSL, WAF, bot, Pages, Workers, KV, R2, D1 write; no API-token, billing or member rights; expires 2027-12-01 | `cloudflare-admin.yml` only (test-enforced); apply needs a prior plan; every run reported on #82 |

### Administrative operations (`cloudflare-admin.yml`)

Guardrails (no per-run approval, operator decision 2026-12-01): `mode=apply` only after a
successful `mode=plan` of the same operation on the same commit within 24 h; every run is
reported on #82; every apply triggers the Production watch.

Desired state lives in reviewed files: `cloudflare/zone-settings.json`, `cloudflare/redirects.json`
(includes the www → apex 301 with the `/.well-known` exception), `cloudflare/cache-rules.json`.
Run with `mode=plan` to see the change, then `mode=apply`.

| Operation | Does |
| --- | --- |
| `audit` | Read-only snapshot; drift against the files above |
| `apply-zone-settings` / `apply-redirects` / `apply-cache-rules` | Make the zone match the file |
| `purge-urls` / `purge-everything` | Cache purge (targeted / whole zone) |
| `pages-rollback` / `pages-retry-latest` | Roll production back to a deployment / re-run the latest |

Not automated, even with the admin token: DNS record changes, WAF/firewall, Bot Fight Mode,
API tokens. Rotate the admin token before 2027-12-01.

## Standing authorization (operator, 2026-12-01)

Routine, non-destructive cache maintenance, targeted invalidation, deployment
verification and cache-header corrections may be done without asking again when tests
pass and nothing conflicts. Unrelated high-impact infrastructure, credential, DNS,
governance or security changes still need the operator's approval.
