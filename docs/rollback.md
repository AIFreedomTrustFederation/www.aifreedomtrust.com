# Rollback and recovery

GitHub `main` is the source of truth. Cloudflare Pages (planned public host)
and GitHub Pages (fallback) both publish it.

## 1. Bad content merged to `main`

Preferred: revert the commit with a pull request (`git revert <sha>`), let the
Portal Validation check pass, and merge. Both hosts redeploy from `main`.

## 2. Fast rollback on Cloudflare Pages (no Git change)

Use when a production deployment is broken and a revert PR would be too slow.

Dashboard: **Workers & Pages → `aifreedomtrust` → Deployments**, open the last
known-good **Production** deployment, **⋯ → Rollback to this deployment**.

API (requires Pages Write):

```text
GET  /accounts/{account_id}/pages/projects/aifreedomtrust/deployments?env=production
POST /accounts/{account_id}/pages/projects/aifreedomtrust/deployments/{deployment_id}/rollback
```

A rollback only changes which existing deployment serves production. The next
push to `main` deploys again, so follow up with a revert PR.

To stop automatic deploys during an incident, disable the **Cloudflare Pages
deploy** workflow (Actions → workflow → ⋯ → Disable workflow) and re-enable it
afterwards. To redeploy a known-good commit, re-run that commit's workflow run.

## 3. Fall back to GitHub Pages

GitHub Pages stays enabled at
<https://aifreedomtrustfederation.github.io/www.aifreedomtrust.com/>.

* Before the custom domain is live: nothing to do; link to the GitHub Pages URL.
* After the custom domain is live, if Cloudflare Pages itself is unavailable:
  add a temporary Cloudflare **Redirect Rule** (302) from `aifreedomtrust.com/*`
  to the GitHub Pages URL. Do **not** repoint or delete the Pages CNAME records:
  moving a Pages custom domain's DNS away and back deactivates the domain and
  causes errors until it re-validates. Remove the redirect once Pages recovers.
  This is a live routing change and needs owner approval.

## 4. Verify after any rollback

* `/`, `/pages`, `/atlas`, `/constellations`, `/sitemap.xml`, `/robots.txt`
  return 200 on the serving host.
* Security headers from `_headers` are present on Cloudflare Pages.
* Record the incident, the deployment IDs involved and the revert commit.
