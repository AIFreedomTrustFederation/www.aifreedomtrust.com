# Living Atlas source

`living-atlas.manifest.json` is an unmodified copy of
[`AIFT-Genesis/manifests/living-atlas.manifest.json`](https://github.com/AIFreedomTrustFederation/AIFT-Genesis/blob/78f36a2/manifests/living-atlas.manifest.json)
at commit `78f36a2` (the same Genesis commit as `../tree-of-emergence/`).
AIFT-Genesis remains the canonical source; this copy only feeds the public
pages under `/living-atlas/` and the "In the Living Atlas" lists on `/tree/`
stage pages.

To refresh: copy the newer manifest here, update the commit above and in
`scripts/build-atlas-pages.mjs` (`SOURCE_COMMIT`), then run
`node scripts/build-atlas-pages.mjs` and `node scripts/build-tree-pages.mjs`.
CI fails if the generated pages are stale.
