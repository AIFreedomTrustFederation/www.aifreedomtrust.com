# Federation licensing inventory and proposals

**Status: proposal only. No LICENSE file has been added and nothing has been relicensed.** Every change below needs explicit owner approval, and authorship must be confirmed first (you can only license what you own).

Framework (owner direction, t37u): MIT for original OS and application software · Apache-2.0 for interoperability contracts and SDKs · CC BY-SA 4.0 for eligible original doctrine and educational documentation · upstream licenses preserved for forks and third-party code · models and datasets reviewed individually · trademarks/branding under a separate policy · private information excluded.

A public repository with no license grants viewing (GitHub ToS) but **no** reuse or redistribution rights.

Method: read-only scan of every tracked file at each repo's default-branch HEAD on 2026-11-29 (`/workspace/aift-os/licensing/inventory.py`): root/nested LICENSE/COPYING/NOTICE files with SPDX detection, package.json/pyproject/setup.py license fields, vendored directories, committed binaries, model weights/LFS pointers and dataset files, and fork parents via the GitHub API.

| Repository | Category | Current state (evidence) | Proposed | Notes / required actions |
| --- | --- | --- | --- | --- |
| .github `eb35d91` | Community health | No LICENSE file | MIT for scripts; CC BY-SA 4.0 for policy text (or CC0 for templates so others can reuse them) | — |
| Aether_Coin_biozonecurrency `f7076b8` | Original app + protocol | No LICENSE file; 2 package.json MIT, 2 unset; committed `.vite/deps` build cache (2 files) | MIT for app code; Apache-2.0 for `protocol/` reference + specs (patent grant suits protocols); remove committed `.vite/deps` (third-party build output) | Financial/legal review is separate from licensing; no license grants any monetary authority. |
| AetherianGovernance `c0b7cf1` | Governance doctrine | No LICENSE file; documents + attached assets | CC BY-SA 4.0 for original documents; scripts MIT | Review `attached_assets/` provenance before licensing. |
| AI-Freedom-Trust `0a1d773` | Canonical doctrine | No LICENSE file; LaTeX, PDFs, images, research scripts, CSV data | CC BY-SA 4.0 for original doctrine/white papers/images; MIT for `scripts/` and `research/` code; data under CC BY 4.0 or as sourced | Confirm authorship of every PDF/image and any quoted third-party material (fair use excerpts cannot be relicensed). |
| aifreedomtrustfederation.github.io `039c790` | Site | No LICENSE file | MIT for code, CC BY-SA 4.0 for text | — |
| AIFT-Forge `518fb50` | Original OS software / SDK | No LICENSE file; 17 package.json without license | MIT for apps; Apache-2.0 for `packages/forge-core`, `packages/forge-agent-runtime` and provider-registry contracts | Add SPDX fields per package. |
| AIFT-Genesis `f2d79a6` | Schemas + tools | Unlicense (public domain) at root | Keep Unlicense, or move schemas to Apache-2.0 for patent grant — owner choice. Doctrine prose (CONSTITUTION.md, CHARTER.md, MANIFESTO.md) could be CC BY-SA 4.0 if the owner prefers attribution over public domain | Changing away from Unlicense narrows rights already granted for past commits; only future versions change. |
| AIFT-OS `4c423dc` | Original OS software | No LICENSE file; 3 package.json say MIT, 2 say UNLICENSED, 22 unset; Go modules | MIT (root LICENSE) — matches existing package declarations; contracts/SDK packages (`lib/api-spec`, `lib/api-zod`, `lib/api-client-react`) Apache-2.0 | Owner confirms all code is original or contributed under compatible terms; align the 2 UNLICENSED packages (private by intent?); add SPDX to each package.json. |
| AIFT-Runtime `b065543` | Original OS software | MIT (LICENSE). Model `runtime/ai/models/aetherion.gguf` is a 2.1 GB Git LFS object (sha256 626b4a66…) with no recorded base model or license | Keep MIT for code. Model: separate MODEL_LICENSE/model card after provenance review; do not redistribute weights until the base model license is known | Record base model, quantization, upstream license and any use restrictions in a model card. |
| biozone-harmony-boost `d25f009` | Original app | No LICENSE file; package.json unset (Lovable/Vite scaffold) | MIT | Confirm scaffold template terms (Lovable-generated code is owned by the user per its terms — verify). |
| booksmith-ai `c78a098` | Original app + book content | No LICENSE file; `books/fhqcm/publishing/copyright-page.tex` asserts all-rights-reserved for book content | MIT for application code; books remain all rights reserved unless the owner chooses CC BY-SA 4.0 per title | Keep code and manuscript licensing separate (path mapping). |
| BookSmith-Federation-OS `694e5bb` | Original app + libraries | Unlicense at root; 5 package.json unset | Keep Unlicense or move to MIT (owner choice); Apache-2.0 for `packages/federation-core` if it becomes a shared contract | — |
| Private repository 1 | App (private) | No LICENSE file; private | Decide at publication time (MIT suggested if it becomes public) | — |
| capital-city-provisions `db7fcd0` | Business | Proprietary (LICENSE.md, all rights reserved); package.json UNLICENSED | Keep proprietary | Separate business identity. |
| chktex `ddc2666` | Fork | GPL-2.0-or-later (COPYING; upstream overleaf/chktex) | Preserve GPL-2.0-or-later | Binary distribution requires corresponding source. |
| mobox `e7efaa0` | Fork | No license file; GitHub detects none upstream (olegos2/mobox); 6 bundled binaries (.deb/.apk: termux-x11, inputbridge, liblzma, xz-utils) | Do not relicense. Ask upstream for a license; document each bundled binary's license (termux-x11 GPL-3.0, xz/liblzma 0BSD/public domain — verify per version) and source location | Until upstream licenses, redistribution rights are unclear. |
| OpenMontage `62e7eac` | Fork | AGPL-3.0 (upstream OpenMontageInc/OpenMontage); some nested MIT files | Preserve AGPL-3.0. Any network service built from modified code must offer source to users | Do not relicense. |
| Private repository 2 | Scaffold (private) | No LICENSE file; private | Keep private; archive or license when purpose is set | — |
| Private repository 3 | Business (private) | No LICENSE file; private | Keep private/proprietary | — |
| TheMindofAll `8a136c3` | Research + models | BSD-3-Clause (LICENSE). Bundled `all-minilm-l6-v2-quantized` ONNX model declared apache-2.0 in models/manifest.json | Keep BSD-3-Clause for code; keep Apache-2.0 for the MiniLM model with its NOTICE/attribution; add per-model license files | Ensure the upstream model attribution (sentence-transformers / Microsoft MiniLM) is shipped with the weights. |
| VPS `41bbc05` | Infrastructure | Unlicense at root, but 20,637 committed `node_modules` files with their own licenses (≈383 MIT, 26 Apache-2.0, 26 ISC, 9 BSD-2, 4 BSD-3, 2 LGPL-2.1, 1 MPL-2.0, 1 CC-BY-4.0, 1 CC0, 1 proprietary-marked, 2 unknown); committed `.next` build output and `.gradle` caches | Keep Unlicense/MIT for original code only; **remove committed node_modules/build caches** (they are third-party and their licenses are not covered by the root Unlicense); LGPL/MPL components must keep their licenses and source availability | Highest licensing risk in the Federation. Removal is a repo change needing approval. |
| www.aifreedomtrust.com `6d3a67a` | Original app + site content | No LICENSE file | MIT for code (`*.js`, `*.mjs`, `scripts/`, `os/js/`); CC BY-SA 4.0 for original site text and imagery; `os/schema/` + `docs/aift-os/runtime-app-contracts.md` Apache-2.0; `os/content/ai-freedom-trust/` inherits the AI-Freedom-Trust license | Use a LICENSES/ folder + REUSE-style per-path mapping. |

## Summary

- With a root license today: 8 of 22 (Unlicense ×3, MIT ×1, BSD-3-Clause ×1, AGPL-3.0 fork, GPL-2.0+ fork, proprietary ×1). No license: 14.
- Highest risk: **VPS** commits ~20.6k third-party `node_modules` files (including LGPL-2.1 and MPL-2.0) under a root Unlicense that cannot cover them; **mobox** redistributes binaries with no upstream license; **aetherion.gguf** (2.1 GB) has no recorded base-model license.
- Doctrine (AI-Freedom-Trust, AetherianGovernance, Genesis prose) is eligible for CC BY-SA 4.0 once authorship of every image/PDF/quote is confirmed.
- Contracts/SDKs proposed for Apache-2.0: `os/schema/aift.app.schema.json` + runtime contracts doc (www), AIFT-OS `lib/api-*`, AIFT-Forge core packages, AetherCoin `protocol/`.

## Proposed rollout (each step needs approval)

1. Owner confirms authorship/contributors per repo (git shortlog) and any third-party inclusions.
2. Add LICENSE (+ LICENSES/ and per-path mapping where mixed) in one small PR per repo; add SPDX fields to manifests (`package.json` `license`, `aift.app.json` `license.spdx`).
3. VPS: remove committed `node_modules`/`.next`/`.gradle` in a dedicated PR (no history rewrite).
4. Models: add model cards with base model, license and use restrictions before any redistribution.
5. Trademark/branding policy as a separate document.

Rollback: each license PR is a single-file addition revertible with `git revert`; rights already granted for published versions cannot be withdrawn, so approve deliberately.

## Millennium Covenant licensing direction (proposal, no relicensing)

See [sovereign stewardship architecture](../millennium-sovereign-stewardship.md). Evaluate AGPL-3.0 for new network services where compatible; keep existing MIT, Apache-2.0, CC BY-SA, upstream and other grants intact. Existing inventory and owner choices remain controlling until separately reviewed. Separate licensed software from trademarks, official affiliation, private service access, credentials, trust property and individual manuscripts. No terms of service may narrow an existing open-source license or impose field-of-use restrictions on licensed code. Verify ownership, SPDX, compatibility, notices and source-offer obligations before release.
