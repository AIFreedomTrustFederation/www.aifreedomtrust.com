# Automated Chromium Visual QA — `aifreedomtrust.com`

This directory holds verified headless Chromium baseline screenshots and their SHA-256 manifest (`screenshots-manifest.json`) captured directly from `https://aifreedomtrust.com`, alongside the GitHub Actions workflow `.github/workflows/visual-qa-screenshots.yml` and portable runner `scripts/capture-visual-screenshots.mjs`.

Because `validation/` is outside `PUBLIC_DIRS` in `scripts/stage_public_site.py`, these verification screenshots stay out of the Cloudflare Pages production upload while remaining versioned and auditable in Git.

## Running Locally

Capture the staged Cloudflare Pages build locally:

```bash
python3 scripts/stage_public_site.py --out /tmp/aift-public-site
python3 -m http.server 4179 --bind 127.0.0.1 --directory /tmp/aift-public-site &
node scripts/capture-visual-screenshots.mjs \
  --url http://127.0.0.1:4179 \
  --out artifacts/visual-qa \
  --strict-console \
  --strict-overflow
```

Capture live `https://aifreedomtrust.com`:

```bash
node scripts/capture-visual-screenshots.mjs \
  --url https://aifreedomtrust.com \
  --out artifacts/visual-qa \
  --strict-console \
  --strict-overflow
```

## Running in GitHub Actions

- Runs automatically on every `pull_request` and `push` to `main` against the exact staged public site (`scripts/stage_public_site.py`), installing Playwright's pinned Chromium binary on `ubuntu-24.04`.
- Can be triggered manually via **Actions → Automated Chromium Visual QA Screenshots → Run workflow** targeting either `staged-build`, `live-production` (`https://aifreedomtrust.com`), or a custom Cloudflare Pages preview URL.
- Uploads all desktop (`1440×900`) and mobile (`390×844`) PNGs plus `screenshots-manifest.json` as a 14-day workflow artifact and writes a SHA-256 verification table to the job summary.
