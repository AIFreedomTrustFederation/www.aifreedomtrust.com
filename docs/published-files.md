# What gets published

The site has no build step. Two hosts publish `main`:

* **GitHub Pages** (fallback): legacy branch publishing from `main` `/`, which
  serves every tracked file in the repository root.
* **Cloudflare Pages** project `aifreedomtrust`: deployed by
  `.github/workflows/cloudflare-pages-deploy.yml`, which uploads only the
  staging directory built by `scripts/stage_public_site.py`.

## Cloudflare Pages allowlist

`scripts/stage_public_site.py` copies into `_site/`:

| Included | Notes |
| --- | --- |
| Root `*.html`, `*.css`, `*.js`, `*.mjs` | Except `*.test.*` and `*-acceptance.*` harnesses |
| `robots.txt`, `sitemap.xml`, `_headers` | |
| `assets/`, `data/`, `docs/` | `docs/` is public documentation linked from the pages |
| `os/` | AIFT-OS desktop preview: shell, builtin apps, manifest schema, generated `registry.json`, hash-pinned Covenant Library content. Static only, no secrets. |
| `privacy/`, `terms/`, `support/`, `accessibility/` | Public legal and support pages; publication requires the [release gate](public-legal-release-gate.md). |
| `gateway/` | Gateway preview page (static, no scripts). |
| `booksmith/` | Public Booksmith AI landing page and styles; authoring is handled by the existing MCP gateway. |
| `infinitarian-press/` | Infinitarian Press (proposed imprint) publishing-house home and visual identity pages; shared design system in `assets/infinitarian/`. |
| `biozoe/` | Public Biozoe landing page (research stage) linking to the Biozoe app; styled with the Federation design system in `assets/living-spectrum/federation.css`. |
| `library/` | Generated Library pages (`node scripts/build-library-pages.mjs`) from `data/library/sources/` |
| `explorer/index.html`, `explorer/data/genesis.json`, `explorer/data/corrections.json` | Exact reviewed public evidence files only; no recursive explorer publication. |
| `tree/` | Generated Tree of Emergence pages (`node scripts/build-tree-pages.mjs`) from `data/tree-of-emergence/tree.manifest.json` |

Everything else stays out of the Cloudflare upload: `.git`, `.github`, `.aift`,
`scripts/`, `tests/`, `source/`, `release/`, `validation/`, root Markdown
(`README.md`, `AGENTS.md`, `FEDERATION*.md`) and `aift.repo.json`. The deploy
workflow re-runs `scripts/check_published_site.py --root _site` on the staged
directory and its smoke check probes that internal paths are not served.

Pages has no `.cfignore`; the staging step is how files are excluded. Without a
`404.html`, Cloudflare Pages answers unknown paths with `index.html` (HTTP 200),
so probes must check the response body, not only the status code.

## GitHub Pages (fallback)

The repository is public, so GitHub Pages serving the full tree adds no exposure
beyond GitHub itself. Reviewed non-page content:

| Path | What it is | Sensitive? |
| --- | --- | --- |
| `docs/` | Public documentation | No |
| `scripts/`, `tests/` | Validation scripts and test sources | No secrets |
| `source/`, `release/`, `validation/`, `data/` | Living Universe source, manifests, evidence data | No secrets |
| `.aift/`, `.github/` | Federation metadata and CI workflows | Secret *names* only |

## Enforcement

`scripts/check_published_site.py` (Portal Validation and the deploy gate) fails
if any published file has a credential-like name (`.env*`, `.dev.vars`,
`.npmrc`, `.netrc`, private keys, `*.pem`/`*.key`/`*.p12`, `credentials`/
`secrets` files, `wrangler.*`) or contains a recognizable secret (private key
block, GitHub/AWS/Slack/Google/Stripe tokens, or an assigned API token value).
To publish a new top-level directory, add it to `PUBLIC_DIRS` in
`scripts/stage_public_site.py` deliberately. For narrow data routes, prefer explicit entries in `PUBLIC_EXACT_FILES` rather than publishing an entire directory.
