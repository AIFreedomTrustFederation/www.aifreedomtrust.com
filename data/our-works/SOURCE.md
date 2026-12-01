# "Our works" sources

Each folder holds unmodified copies of one public Federation repository's own
description files — its README, `aift.repo.json` and top-level license file,
where each exists — taken from the git object store at the commit below.
Those repositories remain the source of truth; these copies only feed the
public pages under `/works/`.

Each folder's `source.json` is the evidence record: repository name and URL,
visibility, default branch, full commit SHA, the git blob id of every copied
file, and which of README / `aift.repo.json` / license the repository does not
have. Nothing is invented for a missing file.

| Repository | Commit | Branch | Copied | Missing |
| --- | --- | --- | --- | --- |
| [.github](https://github.com/AIFreedomTrustFederation/.github/tree/399a5b6f888141bb847a1a622390529abccc9bc6) | `399a5b6` | `main` | README.md | aift.repo.json, license |
| [Aether_Coin_biozonecurrency](https://github.com/AIFreedomTrustFederation/Aether_Coin_biozonecurrency/tree/f7076b842a7326ae5da381bcb10967eafde355f8) | `f7076b8` | `main` | README.md, aift.repo.json | license |
| [AetherianGovernance](https://github.com/AIFreedomTrustFederation/AetherianGovernance/tree/1ff415c07db4a50775668fbc8f1d4128ea5d14a4) | `1ff415c` | `main` | README.md, aift.repo.json | license |
| [AI-Freedom-Trust](https://github.com/AIFreedomTrustFederation/AI-Freedom-Trust/tree/dc2acf6b1bee2eb082bf63b592afaf65bded44bc) | `dc2acf6` | `main` | README.md, aift.repo.json | license |
| [aifreedomtrustfederation.github.io](https://github.com/AIFreedomTrustFederation/aifreedomtrustfederation.github.io/tree/039c7901c903bc1e39e4f494fa435bae1c47f833) | `039c790` | `main` | README.md, aift.repo.json | license |
| [AIFT-Forge](https://github.com/AIFreedomTrustFederation/AIFT-Forge/tree/94037fa833aee58e68bf66d51bfeaaec08aa3a1b) | `94037fa` | `main` | README.md, aift.repo.json | license |
| [AIFT-Genesis](https://github.com/AIFreedomTrustFederation/AIFT-Genesis/tree/78f36a238a454138821a847b80c14011d6cd110a) | `78f36a2` | `main` | README.md, aift.repo.json, LICENSE | — |
| [AIFT-OS](https://github.com/AIFreedomTrustFederation/AIFT-OS/tree/419c2e439eb04e26caefa85f354f9dde44bd526f) | `419c2e4` | `main` | README.md, aift.repo.json | license |
| [AIFT-Runtime](https://github.com/AIFreedomTrustFederation/AIFT-Runtime/tree/bc42fa220db4a4dfce798dccea6b09f6ac2a1177) | `bc42fa2` | `main` | README.md, aift.repo.json, LICENSE | — |
| [biozone-harmony-boost](https://github.com/AIFreedomTrustFederation/biozone-harmony-boost/tree/d25f009f3865ed2ff7865f318a90af8736d27ad9) | `d25f009` | `main` | README.md, aift.repo.json | license |
| [booksmith-ai](https://github.com/AIFreedomTrustFederation/booksmith-ai/tree/196079244d980a811d75729b21318aab4d44da9e) | `1960792` | `main` | README.md, aift.repo.json | license |
| [BookSmith-Federation-OS](https://github.com/AIFreedomTrustFederation/BookSmith-Federation-OS/tree/5f9297bb782a629f98b13f20996ee5cd9be7b0a4) | `5f9297b` | `main` | README.md, aift.repo.json, LICENSE | — |
| [capital-city-provisions](https://github.com/AIFreedomTrustFederation/capital-city-provisions/tree/c1449a8151d9c4f0399cf5f7f0e2b5af0be3b32c) | `c1449a8` | `main` | README.md, aift.repo.json, LICENSE.md | — |
| [chktex](https://github.com/AIFreedomTrustFederation/chktex/tree/ddc266672baf701dbb183ef0cf0911c8eef6d591) | `ddc2666` | `master` | README, aift.repo.json, COPYING | — |
| [mobox](https://github.com/AIFreedomTrustFederation/mobox/tree/e7efaa053d2e5ee0353fcb6b4a6c71909511eaae) | `e7efaa0` | `main` | README.md, aift.repo.json | license |
| [OpenMontage](https://github.com/AIFreedomTrustFederation/OpenMontage/tree/fd5aefd93829402a9fa45e1b856d7b94c91e4925) | `fd5aefd` | `main` | README.md, aift.repo.json, LICENSE | — |
| [TheMindofAll](https://github.com/AIFreedomTrustFederation/TheMindofAll/tree/227eb9fb68de266304ce8f0c29cf5c655adc98f6) | `227eb9f` | `main` | README.md, aift.repo.json, LICENSE | — |
| [VPS](https://github.com/AIFreedomTrustFederation/VPS/tree/ebc2ff6654a8c9c662bb40aafb264bc622b12ff2) | `ebc2ff6` | `main` | README.md, aift.repo.json, LICENSE | — |
| [www.aifreedomtrust.com](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/tree/97cd28108108b8e8e0ebce189fdab4eb291dc4d9) | `97cd281` | `main` | README.md, aift.repo.json | license |

## Public only

Every repository here was read anonymously over HTTPS with no credentials;
private Federation repositories refuse such reads. Private repositories
(tastycutz, repo-brainstorm-backend-forge, c-848263) are never vendored or
published, and both scripts below refuse them.

## Checking these copies

    node scripts/verify-works-evidence.mjs            # every file matches its recorded blob id
    node scripts/verify-works-evidence.mjs --remote   # also: is each commit still the branch tip?

To check one record independently against GitHub:

    git clone --depth 1 <url> repo && git -C repo fetch --depth 1 origin <commit>
    git -C repo ls-tree <commit> README.md     # blob id must equal source.json

## Adding or refreshing a repository

    git clone --depth 1 https://github.com/AIFreedomTrustFederation/<Repository> /tmp/<Repository>
    node scripts/vendor-our-works.mjs --repo <Repository> --clone /tmp/<Repository>

Then list it in `WORKS` in `scripts/build-works-pages.mjs` (new repositories
only), update the table above, and run `node scripts/build-works-pages.mjs`
and `node scripts/build-atlas-pages.mjs`. CI fails if the pages are stale or a
copy no longer matches its record.
