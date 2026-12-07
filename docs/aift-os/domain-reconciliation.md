# Aether_Coin_biozonecurrency — custom-domain removal plan (PREPARED, NOT APPLIED)

Read 2026-11-29 ~12:15 AM PT with `gh api repos/AIFreedomTrustFederation/Aether_Coin_biozonecurrency/pages`.
Rollback snapshot: the JSON block below.

## Current state (evidence)
- Pages settings: `cname: "aifreedomtrust.com"`, `build_type: workflow`, `source: main /`, `status: null`, `https_enforced: false`, `protected_domain_state: null`.
- No `CNAME` file anywhere in `main` (contents API 404; recursive tree has no CNAME path).
- No workflow deploys to GitHub Pages (no `deploy-pages`/`upload-pages-artifact`/`gh-pages`/`cname` in `.github/workflows/`); the repo has **no `github-pages` deployments** and no latest Pages build (404).
- `https://aifreedomtrustfederation.github.io/Aether_Coin_biozonecurrency/` currently answers **301 → http://aifreedomtrust.com/** (GitHub redirects the project URL to the claimed domain).
- Public DNS (Cloudflare DoH): `aifreedomtrust.com` A 104.21.23.229, 172.67.214.31; AAAA 2606:4700:3032::6815:17e5, 2606:4700:3031::ac43:d61f — Cloudflare proxy addresses, not GitHub Pages (185.199.108–111.153). `www` likewise. Response header `server: cloudflare`.

## Impact assessment
- **Cloudflare production: no impact.** DNS for the apex and www points to Cloudflare (Pages project `aifreedomtrust`); GitHub never serves aifreedomtrust.com. The GitHub-side claim is inert for traffic but is a domain-takeover/confusion risk and blocks another repo from claiming the domain on GitHub.
- **Default GitHub URL after removal:** `https://aifreedomtrustfederation.github.io/Aether_Coin_biozonecurrency/`. It will stop redirecting to aifreedomtrust.com. Because no Pages deployment exists, it will most likely return **GitHub's 404** until a Pages workflow deploys something. (That is today's effective state too, apart from the redirect.)
- www.aifreedomtrust.com GitHub Pages fallback (the www repo's project site) is unaffected.

## Exact change (needs explicit owner approval)
```sh
gh api -X PUT repos/AIFreedomTrustFederation/Aether_Coin_biozonecurrency/pages \
  --input - <<<'{"cname": null}'
```
Verify:
```sh
gh api repos/AIFreedomTrustFederation/Aether_Coin_biozonecurrency/pages -q '.cname'   # expect null
curl -sI https://aifreedomtrustfederation.github.io/Aether_Coin_biozonecurrency/ | head -3   # expect no redirect to aifreedomtrust.com
curl -sI https://aifreedomtrust.com/ | grep -i '^server'   # expect cloudflare (unchanged)
```

## Rollback
```sh
gh api -X PUT repos/AIFreedomTrustFederation/Aether_Coin_biozonecurrency/pages \
  --input - <<<'{"cname": "aifreedomtrust.com"}'
```
(`https_enforced` was false before; leave it unset.) Optional alternative to removal: disable Pages entirely for this repo (`gh api -X DELETE .../pages`) since nothing deploys — more invasive, not recommended without a reason.

## Rollback snapshot (pre-change settings)
```json
{
    "url": "https://api.github.com/repos/AIFreedomTrustFederation/Aether_Coin_biozonecurrency/pages",
    "status": null,
    "cname": "aifreedomtrust.com",
    "custom_404": false,
    "html_url": "http://aifreedomtrust.com/",
    "build_type": "workflow",
    "source": {
        "branch": "main",
        "path": "/"
    },
    "public": true,
    "protected_domain_state": null,
    "pending_domain_unverified_at": null,
    "https_enforced": false
}
```
