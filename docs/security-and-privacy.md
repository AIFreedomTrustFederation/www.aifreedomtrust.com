# Public Portal Security And Privacy

This document records security, privacy, and public-claims boundaries for `www.aifreedomtrust.com`.

## Security status

| Area | Status |
| --- | --- |
| Formal security audit | Not audited |
| Runtime model | Static site on GitHub Pages (live); Cloudflare Pages planned, not live |
| Server-side code | None in this repo |
| Secrets required | None |
| Custom domain | Planned, not live (apex `aifreedomtrust.com` via Cloudflare Pages) |
| Public data | Repository links, docs, public project descriptions, generated hero image |

## Response headers

`_headers` sets `X-Content-Type-Options`, `X-Frame-Options: SAMEORIGIN` (the homepage embeds same-origin iframes), `Referrer-Policy` and `Permissions-Policy` on Cloudflare Pages. GitHub Pages ignores `_headers`. HSTS is set at the Cloudflare zone, not in this file. A Content-Security-Policy is deferred until remote modules and runtime fetches are inventoried. What gets published is documented in [`published-files.md`](published-files.md).

## No secrets in public source

Do not commit:

- credentials;
- analytics secrets;
- private contact lists;
- private reviewer notes;
- unpublished business metrics;
- private repository links unless approved for publication;
- wallet keys, signing keys, tokens, or deployment secrets.

## Public claim boundaries

The portal may describe:

- public mission and project map;
- public repositories;
- maturity labels;
- links to canonical research and repo-health docs;
- roadmap items clearly labeled as roadmap.

The portal must not claim without evidence:

- legal status;
- financial value;
- verified revenue;
- production readiness;
- audited security;
- external review;
- partnerships;
- custom-domain launch;
- decentralization guarantees.

## Data minimization

The site should remain public-information only. Avoid adding forms, trackers, private data capture, or third-party scripts unless there is a documented privacy reason, explicit owner approval, and a no-secret implementation plan.

## Incident response

If unsupported claims, private data, or secrets appear on the portal:

1. Remove or correct the public page.
2. Record which claim or data was exposed.
3. Rotate any exposed credential outside the repository.
4. Link back to the canonical source of truth.
5. Add a validation checklist item when practical.

## Sovereign stewardship policy direction (proposed)

The [Millennium Covenant legal architecture](millennium-sovereign-stewardship.md) and [public release gate](public-legal-release-gate.md) extend the existing portal boundaries with zero-trust authorization, minimum disclosure, no sale or behavioral advertising, no private-content training without separate opt-in, segregated legal entities and tenant data, and verified deletion. These commitments are candidate requirements, not proof of implemented capabilities. Preserve this document's earlier status table as historical until reconciled with current deployment evidence. The four public policies must be adopted against verified operator identity and actual service behavior.
