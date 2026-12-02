# Library sources

`sources/` holds unmodified copies of public writings from
[AI-Freedom-Trust](https://github.com/AIFreedomTrustFederation/AI-Freedom-Trust/tree/dc2acf6)
at commit `dc2acf6`, keeping their original paths. `images/` holds the four
illustrations the overview references. One exception: `docs/founders-covenant/AIFT-FC-001.md` (the Founder's
Covenant reading excerpt) comes from commit `e879e14` on the
`docs/founders-covenant-001` branch; its page links to that commit.
AI-Freedom-Trust remains the canonical record; these copies only feed the public pages under `/library/`.

To refresh: copy newer files here, update the commit above and
`SOURCE_COMMIT` in `scripts/build-library-pages.mjs`, then run
`node scripts/build-library-pages.mjs`. CI fails if the pages are stale or if
any writing's prose does not reach its page.
