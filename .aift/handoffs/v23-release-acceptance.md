# V23 release acceptance

Production remains held pending explicit founder authorization and independent acceptance. The new public-release-acceptance workflow stages the actual public upload, verifies the exact candidate and pinned Vision/Covenant blobs, rebuilds the last validated main artifact without deploying it, measures representative browser layouts and axe accessibility findings, and captures mobile/desktop Lighthouse scores. Its evidence is not a claim of WCAG certification, field INP, or physical Android testing.

## PR #80 reconciliation
The older five-file patch was reviewed against main and the current Vision branch. Its categorized searchable publications, project routes, local-only search, shared spectral palette, and interactive Tree are superseded by the existing library generator, world search, project directory, shared Tree styles and Living Spectrum engine. Do not restore the outdated homepage structure or duplicate its CSS/search. Preserve the old PR as review history until independent UXI reconciliation confirms no unique desired behavior remains; do not merge it blindly.

## Release checklist
- Verify current main, exact PR head and merge candidate, all CI and independent review; repeat if either ref changes.
- Preserve the approved Vision and Covenant, six Fruit Atlas destinations and the original Tree.
- Review representative desktop/mobile screenshots, test keyboard/focus, contrast, 200%/400% zoom and actual Android/iOS devices. Record deficiencies, fix and re-run.
- Require no unresolved critical security findings; review CSP inventory (existing policy intentionally deferred), no new external runtime dependencies or credentials.
- Review lab scores against performance 90, accessibility/best practices/SEO 95, LCP 2500ms, CLS 0.1; field INP 200ms requires production field data.
- Verify production last-known-good Cloudflare deployment ID and operator access before publication. Offline artifact rehearsal does not prove live rollback.
- Following explicit authorization, merge only verified source, watch the existing Cloudflare production deploy, verify release.json and canonical URLs, cache, headers and browser evidence. On failure follow docs/rollback.md. Never bypass checks or alter production settings just to publish.
