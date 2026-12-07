# AI Freedom Trust Federation Public Portal

**The mission-facing public portal of the AI Freedom Trust Federation: a static GitHub Pages surface that introduces the covenant, names the active project layers, and directs readers to the repositories that actually own doctrine, infrastructure, publishing, governance, models, ecology, economic systems, and applied business operations.**

| Federation metadata | Value |
| --- | --- |
| Layer | `portal` |
| Role | public portal and mission-facing federation surface |
| Workspace | `AIFT/www.aifreedomtrust.com` |
| Deployment | GitHub Pages (live); Cloudflare Pages planned, not live — see [`docs/custom-domain-setup.md`](docs/custom-domain-setup.md) |
| Build model | static HTML/CSS; no dependency installation required |
| Verification | local static preview, asset/link checks, and live Pages response |
| Operating standards | local-first, inspectable, sovereign by default, AI behind governed provider interfaces |

This repository is the public doorway, not the central brain of the Federation. Its job is to make the whole system legible to someone arriving from outside: what the Federation believes, which projects exist, what each project actually owns, which claims are conceptual or empirical, where applied systems prove the model in ordinary work, and where a reader or collaborator should go next.

The deeper covenant is carried in the [One Eternal Scroll of ALO'ha](https://aifreedomtrustfederation.github.io/AI-Freedom-Trust/docs/pdf/one-eternal-scroll-of-aloha.pdf), while the shared operating procedure is [SOP-ALOHA-001](https://github.com/AIFreedomTrustFederation/AI-Freedom-Trust/blob/main/SOP-ALOHA-001.md).

---

## Book I — The Doorway Must Tell the Truth

A public portal creates the first relationship between the Federation and a reader. That relationship should begin with clarity rather than spectacle. The site may express the larger vision in beautiful language, but it must not collapse distinctions that the repositories themselves preserve.

A doctrine paper is not a deployed service. A reproducible research package is not universal proof of every Federation claim. A prototype is not a production network. A public interface is not audited custody. A business storefront remains a business storefront even when Federation infrastructure works behind it. A project may carry sacred, philosophical, symbolic, or visionary language while its engineering and operational claims remain tied to code, tests, deployments, records, and evidence.

### Illuminated passage — one federation, many centers

![Governance Constellation](https://raw.githubusercontent.com/AIFreedomTrustFederation/AI-Freedom-Trust/main/docs/images/aetherion/governance-constellation.png)

The public map should resemble this constellation: readers can see the relations among projects without being told that every repository does everything.

---

## Book II — The Project Map

The portal points outward to project-specific sources of truth:

- **AI-Freedom-Trust — `doctrine`:** trust research, alignment papers, constitutional philosophy, ALO'ha Scrolls, Aetherion doctrine, and public reading editions.
- **AIFT-Genesis — `genesis`:** trust identity, constitution, schemas, templates, the Tree of Life, the canonical Tree of Emergence graph, the Tree Explorer roadmap, and the civilization genome inherited by local trust seeds.
- **AIFT-Forge — `forge`:** technical coordination, repository/build/package patterns, reusable application foundations, and agent orchestration.
- **AIFT-OS — `operating-system`:** federation control plane, discovery, registry, runtime intelligence, dashboards, scheduling, evidence, and orchestration.
- **AIFT-Runtime — `runtime`:** local repository awareness, health, graph, governed synchronization, intelligence, and execution services.
- **VPS — `infrastructure`:** nodes, deployment, relay, servers, app foundry, routing, naming, and provider infrastructure.
- **Aether_Coin_biozonecurrency — `economy`:** DynastyLink, AetherCoin, Biozoe/Biozone currency systems, wallet intelligence, and regenerative value.
- **AetherianGovernance — `governance`:** delegated authority, consent, policy, decision records, and constitutional governance interfaces.
- **booksmith-ai — `publishing`:** author-first manuscript intelligence, editing, citations, LaTeX production, proofing, publishing packets, and launch preparation.
- **BookSmith-Federation-OS — `publishing`:** sovereign publishing workspace, federation sync, identity, marketplace, storage, and library operating-system surfaces.
- **TheMindofAll — `consciousness`:** consciousness, metaphysics, unified-theory inquiry, and the local model/reproducibility substrate supporting that work.
- **biozone-harmony-boost — `biozone`:** wellness, harmony, ecology, stewardship, and Circleunchain/Biozoe interface research.
- **capital-city-provisions — `applied-business`:** real-world premium provisions business, customer concierge, route-aware lead capture, delivery coordination, and accountable customer operations.
- **tastycutz — `applied-business`:** stocked-home commerce storefront, ZIP-aware customer journey, promotions, wholesale, and gated driver/owner operations.
- **aifreedomtrustfederation.github.io — `portal-index`:** the GitHub Pages landing map that routes visitors among public project surfaces.

Upstream-derived, vendor, scratch, or experimental repositories can still participate in Federation tooling without being rewritten as canonical doctrine. Their original purpose, license, and documentation contract remain part of truthful integration.

---

## Book III — SOP-ALOHA-001 at the Public Boundary

The shared loop becomes a publishing and navigation discipline:

```text
Receive → Inspect → Name → Propose → Consent → Act → Verify → Record → Return
```

**Receive** begins with a public statement, project link, new repository, release, research result, deployment, business surface, or mission-facing change. **Inspect** checks the actual repository metadata, code, document, URL, and evidence before the portal describes it. **Name** assigns the correct layer and project role rather than using generic language. **Propose** may improve public explanation without changing a project's underlying authority. **Consent** applies to public claims, publication of sensitive information, or representations that materially affect identity, rights, finance, safety, customer trust, or reputation. **Act** updates the static public surface. **Verify** confirms that HTML, CSS, assets, links, and live Pages routes work. **Record** preserves the public change in Git. **Return** gives the reader a reliable path to the actual project source.

No dependency installation is required. A local preview can be started with:

```bash
python -m http.server 4178 --bind 127.0.0.1
```

Then open:

```text
http://127.0.0.1:4178/
```

The dependency-free local gate is `python -m unittest discover -s tests -v && python scripts/validate_static_site.py && python scripts/generate_sitemap.py --check && python scripts/check_published_site.py`. The last two keep `sitemap.xml` generated from every public page and check every public page's local links and assets (including stylesheet `url()`/`@import` references), the `_headers` security headers, and that no tracked file looks like a credential or contains a recognizable secret. It checks local files, fragments, unsafe navigation URL schemes, and remote HTML resources across all five public HTML pages (index, pages, atlas, constellations, and the organization map). Responsive image candidates in `img`/`source` `srcset` and image-preload `link` `imagesrcset` are checked individually for remote, unsafe, and missing local URLs; a local `src` fallback alone is not sufficient. This static gate does not inspect CSS `url()`/`@import`, resources dynamically added by JavaScript, external navigation destinations, or the live Pages deployment. Verification should also confirm that `index.html`, `styles.css`, `assets/aift-federation-hero.png`, documentation links, and the live GitHub Pages route resolve as expected. Project status and security boundaries live in `docs/status.md`, `docs/validation.md`, and `docs/security-and-privacy.md`.

### Atlas and constellation verification boundaries

The [Living Federation Atlas](atlas.html) maps six fruit destinations back to the corresponding published homepage sections. Its reader loads `index.html` in an iframe rather than maintaining a second copy of the original prose. The [Constellations directory](constellations.html) uses a curated repository list and role descriptions embedded in that page; its domain connections indicate shared categorization, **not verified runtime integrations**. For the Tree of Emergence view, the directory attempts to fetch the [AIFT-Genesis Tree manifest](https://github.com/AIFreedomTrustFederation/AIFT-Genesis/blob/main/manifests/tree.manifest.json) at runtime. That optional remote fetch may fail or change independently of this site's deployment; neither the curated catalog nor a successful fetch proves repository readiness.

**Constellation edge-rendering boundary.** Although the Constellations page says Tree of Emergence edges use explicit Genesis relation types, its current SVG renderer draws radial spokes between a central AIFT marker and curated repository nodes. The optional Genesis Tree fetch supplies node and edge counts only; the page does not draw manifest `edges` or their `relation` values. The visible lines therefore show curated grouping, **not** canonical Genesis graph relationships. Inspect the Genesis manifest or the separate homepage Tree Explorer for the underlying graph; neither the Python nor the Atlas integrity gate verifies canonical edge rendering.

The [machine-readable constellation index](data/federation-constellations.json) is a separately maintained snapshot: `constellations.html` embeds its own fruit catalog and repository descriptions rather than loading that JSON file. The current Python and Atlas gates do not compare the two catalogs, validate repository roles against commit-pinned source READMEs, or verify outbound GitHub destinations. When fruit membership changes, keep the JSON and embedded catalog aligned and treat their role labels as curated descriptions, not independently attested provenance.

Two complementary local gates cover different boundaries:

```bash
python -m unittest discover -s tests -v
python scripts/validate_static_site.py
node scripts/check-atlas-integrity.cjs
```

The [Portal Validation workflow](.github/workflows/validate.yml) runs the Python checks on pushes to `main` and pull requests, including local HTML files, fragments, unsafe URL schemes, and prohibited remote HTML resources. The separate [Atlas integrity workflow](.github/workflows/atlas-integrity.yml) runs the Node check for selected Atlas-related file changes and on manual dispatch; it checks six fruit mappings, retained homepage language, source-reader controls, and required local assets. These are **static/source-level checks**: they do not exercise browser interactions, verify external GitHub destinations, test the remote Genesis fetch, or establish that the live GitHub Pages deployment is healthy. Preview the Atlas and Constellations pages in a browser and inspect the relevant Pages deployment result before reporting those outcomes as verified.

**Federation manifest verification boundary.** The `verify` command in [`aift.repo.json`](aift.repo.json) is `git status --short`, which only lists working-tree changes; it does not run the Python or Atlas validation gates and can exit successfully even with modified files. The separate [capability snapshot](.aift/capabilities.json) still marks `verify` and `test` as `planned`, although the [Portal Validation workflow](.github/workflows/validate.yml) executes Python tests and the static validator. Treat manifest declarations, CI test results, and deployed-site health as separate evidence; a successful manifest `verify` command does not establish portal validation.


### Living Tree: remote executable module and manifest boundary

The homepage [Tree Explorer loader](index.html) runs in the visitor's browser. It first attempts a commit-pinned [AIFT-Forge Tree Explorer module](https://github.com/AIFreedomTrustFederation/AIFT-Forge/blob/483426cdf67ae3ed7e2c31f93f5ac6780089644d/packages/tree-explorer/src/tree-explorer.mjs) from jsDelivr, then falls back to a **mutable** Forge `main` CDN URL and a GitHub Pages module URL if imports fail. A pinned *first choice* does **not** pin the complete execution path: fallback code can change independently of this portal's commit. Unlike an ordinary outbound repository link, a successful module import executes JavaScript in the portal page.

The loader passes two separately mutable [AIFT-Genesis Tree](https://github.com/AIFreedomTrustFederation/AIFT-Genesis/blob/main/manifests/tree.manifest.json) and [Living Atlas](https://github.com/AIFreedomTrustFederation/AIFT-Genesis/blob/main/manifests/living-atlas.manifest.json) manifest URLs on `main`. These are cross-repository, browser-network dependencies, not locally bundled or release-locked artifacts. A module import, network request, manifest-schema change, or cross-origin access failure can leave the interactive Tree unavailable; the homepage displays an error message rather than silently proving readiness.

The Python static-site gate checks HTML references but **does not evaluate inline JavaScript, dynamic `import()`, runtime `fetch()`, module integrity, cross-origin behavior, or the compatibility of the two Genesis manifests**. Before declaring the Living Tree verified, preview the homepage in a real browser, open its Tree Explorer, inspect which module URL actually loaded and whether both manifests succeeded, exercise navigation and source links, and record the exact Forge and Genesis revisions used. For a reproducible release, pin or vendor the executable module and its manifests together and validate that locked combination in browser-level tests; those release guarantees are **not** provided by the current portal gate.

---

## Book IV — A Portal That Returns the Reader to the Source

The portal should never become a second, stale copy of every repository. Its task is orientation. It speaks in the same Federation voice, explains the same covenant, and gives enough context for the reader to understand how the parts fit together. Then it returns the reader to the project that owns the next level of detail.

The live portal is published through GitHub Pages at <https://aifreedomtrustfederation.github.io/www.aifreedomtrust.com/>.

**Cloudflare Pages migration — planned, not live.** GitHub remains the source of truth. A Cloudflare Pages project (`aifreedomtrust`, production branch `main`), deployed from GitHub Actions by `.github/workflows/cloudflare-pages-deploy.yml` after the validation gate and uploading only the allowlisted public files, is planned to become the public host for the canonical apex `https://aifreedomtrust.com/`, with `www.aifreedomtrust.com` redirecting to the apex. Until custom domains and DNS are separately approved and verified, the custom domain is **not** live, and GitHub Pages stays enabled as the fallback. See [`docs/custom-domain-setup.md`](docs/custom-domain-setup.md), [`docs/published-files.md`](docs/published-files.md) and [`docs/rollback.md`](docs/rollback.md).

**Canonical URL metadata boundary.** The homepage `index.html` currently declares `https://aifreedomtrust.com/` in both its canonical-link and Open Graph URL metadata, while this checkout has no `CNAME` file and documents the GitHub Pages project URL above as its publication address. Those metadata values alone do not establish that a custom domain is configured, resolves, or serves this revision. Verify domain ownership, DNS, Pages settings, and the live response separately before claiming custom-domain publication; changing public-domain or publishing settings remains subject to the repository's approval requirements.

### The Return of the Word

At the public boundary, the Word returns as direction. A reader encounters the mission, understands the architecture, sees the difference between doctrine, implementation, and applied service, and arrives at the repository where the real work can be inspected. The portal succeeds when it does not trap the reader in branding, but leads them toward truth.


## Related AIFT-OS operating-system research (not a public-site capability)

The separate [universal OS experience integration guide](docs/aift-universal-os-alignment.md) records how the Living Universe could inform a native/hosted desktop and pre-boot aesthetic. This does **not** make the current public portal a bootable or privileged operating system. The engineering architecture remains under review in [AIFT-OS PR #92](https://github.com/AIFreedomTrustFederation/AIFT-OS/pull/92).

## Federation-wide continuity and development policy

The [Federation Prime Directive](FEDERATION-PRIME-DIRECTIVE.md) prioritizes perpetual continuity, integrity, sovereignty, and recoverability. Current architecture, workflows, capabilities, and deployment descriptions are provisional development-stage decisions, not permanent limitations. Do not claim unverified capabilities are operational.

Prefer direct commits to the configured default branch for reversible, low-risk work when protections permit. Where PRs are required, merge only after exact-head checks, required reviews, mergeability, and recovery gates pass. Eligible low-risk PRs may auto-merge. A default-branch commit is not authorization for production deployment or destructive changes. Use the existing AIFT Federation Automation GitHub App as the preferred shared automation identity.
