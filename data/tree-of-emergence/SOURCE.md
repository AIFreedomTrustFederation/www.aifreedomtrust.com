# Tree of Emergence source

`tree.manifest.json` is an unmodified copy of
[`AIFT-Genesis/manifests/tree.manifest.json`](https://github.com/AIFreedomTrustFederation/AIFT-Genesis/blob/78f36a2/manifests/tree.manifest.json)
at commit `78f36a2`. AIFT-Genesis remains the canonical source; this copy only
feeds the public pages under `/tree/`.

To refresh: copy the newer manifest here, update the commit above and in
`scripts/build-tree-pages.mjs` (`SOURCE_COMMIT`), then run
`node scripts/build-tree-pages.mjs`. CI fails if the generated pages are stale.
