# Public Portal Validation

This document is the local validation source of truth for `www.aifreedomtrust.com`.

## Canonical automated gate

Run the same dependency-free validation enforced by CI:

```sh
export PYTHONPYCACHEPREFIX="${TMPDIR:-/tmp}/aift-portal-pycache"
python -m py_compile scripts/validate_static_site.py tests/test_static_site_validator.py
python -m unittest discover -s tests -v
python scripts/validate_static_site.py
python scripts/generate_sitemap.py --check
python scripts/check_published_site.py
git diff --check
test -z "$(git status --porcelain)"
```

Keeping Python bytecode outside the checkout makes the final command a reliable
check that validation did not modify or add repository files. Run this gate from
a clean checkout; before committing work, use `git status --short` to confirm
that only the intended files are changed.

The validator rejects navigation links with executable or otherwise unsupported URL schemes (for example `javascript:` and `data:`), in addition to missing local targets, broken fragments, and forbidden remote resource loads. The tests use isolated local fixtures. The gate covers `index.html`, `pages.html`, `atlas.html`, `constellations.html`, and `docs/organization-map.html`, and requires each to exist; this gate does not verify external websites or browser-side JavaScript behavior.

`scripts/generate_sitemap.py` builds `sitemap.xml` from every public page listed by `scripts/public_pages.py` (all root `*.html` files plus `docs/organization-map.html`); run it without `--check` after adding or removing a page. `scripts/check_published_site.py` checks local `href`/`src`/`srcset` references on every public page, `url()`/`@import` references in the stylesheets those pages load, the `_headers` security headers, and that no tracked (therefore published) file looks like a credential store or contains a recognizable secret token.

## Manual preview

For documentation and static-site changes, run:

```powershell
python -m http.server 4178 --bind 127.0.0.1
```

Then verify these local URLs return `200`:

- `http://127.0.0.1:4178/`
- `http://127.0.0.1:4178/styles.css`
- `http://127.0.0.1:4178/assets/aift-federation-hero.png`
- `http://127.0.0.1:4178/docs/public-repo-inventory.md`
- `http://127.0.0.1:4178/docs/status.md`
- `http://127.0.0.1:4178/docs/security-and-privacy.md`

## Manual page review

After local preview starts:

1. Confirm the hero image loads.
2. Confirm public maturity labels remain visible.
3. Confirm repo links still point to public GitHub repositories.
4. Confirm research and review links point to `AI-Freedom-Trust`.
5. Confirm there are no unsupported claims of audit, production, revenue, external review, or custom-domain launch.

## Optional live check

When network access is available, check the live GitHub Pages URL from README. A live check should not replace local source review.

## Failure reporting

When validation fails, record:

- exact URL or command;
- HTTP status or first meaningful error;
- whether the failure is local source, generated asset, GitHub Pages, DNS, or external link related;
- safest next repair step.
