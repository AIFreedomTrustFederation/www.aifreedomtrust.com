# "Our works" sources

Each folder holds an unmodified copy of one public Federation repository's own
`README.md` and `aift.repo.json`, taken at the commit below. Those repositories
remain the source of truth; these copies only feed the public pages under
`/works/`.

| Repository | Commit |
| --- | --- |
| [AI-Freedom-Trust](https://github.com/AIFreedomTrustFederation/AI-Freedom-Trust/tree/dc2acf6) | `dc2acf6` |
| [AIFT-Genesis](https://github.com/AIFreedomTrustFederation/AIFT-Genesis/tree/78f36a2) | `78f36a2` |
| [AIFT-Runtime](https://github.com/AIFreedomTrustFederation/AIFT-Runtime/tree/bc42fa2) | `bc42fa2` |
| [www.aifreedomtrust.com](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/tree/97cd281) | `97cd281` |

Only public repositories belong here. Private repositories (tastycutz,
repo-brainstorm-backend-forge, c-848263) are never vendored or published.

To add or refresh a repository: copy its `README.md` and `aift.repo.json` into
`data/our-works/<Repository>/`, set its commit in `WORKS` in
`scripts/build-works-pages.mjs` and in the table above, then run
`node scripts/build-works-pages.mjs`. CI fails if the generated pages are stale.
