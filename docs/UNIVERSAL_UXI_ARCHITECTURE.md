# Universal Federation UXI Architecture — The Living Home

- **Contract**: `aift.universal.uxi.v1`
- **Machine-Readable Specification**: `assets/living-spectrum/universal-uxi.v1.json`
- **Canonical Owner**: `AIFreedomTrustFederation/www.aifreedomtrust.com/assets/living-spectrum/`
- **Coordination**: Federation Ledger `#82`, Studio AI UXI `#125`, Visual QA Infrastructure PR `#127` (kept independent)

## 1. Unified Design System & Spectral Continuity

`aift.universal.uxi.v1` extends the existing canonical design system (`assets/living-spectrum/tokens.json` and `assets/living-spectrum/federation.json`) without creating a redundant repository or breaking existing generated outputs (`federation.css`, `federation.mjs`, `android/values/federation_colors.xml`).

- **Darkshift & Lightshift Persistence**: Stored locally via privacy-preserving `localStorage['aift.uxi.shift']` (zero external telemetry) and propagated across authorized Federation portals (`aifreedomtrust.com` ↔ `mysterion.aifreedomtrust.com`) via `?shift=dark|light`.
- **Transparent Editorial Surfaces**: Content surfaces remain transparent or lightly frosted so the Living Spectrum atmosphere and standing toroidal field remain visible while keeping typography at WCAG AA contrast (`>= 4.5:1`) in both Darkshift and Lightshift.
- **Spectral Philosophy**:
  - **Blackshift**: Ground of potential, rest, and Federation Identity Center entrance (`login.html`).
  - **Redshift**: Memory of roots, lineage, and verifiable source provenance.
  - **Greenshift**: Living present, regenerative circulation, and equilibrium.
  - **Blueshift**: Emergence of the future, discovery, and Mysterion Cortex living knowledge.
  - **Violet**: Transitional harmonic expression bridging discovery and luminous unity.
  - **Whiteshift**: Luminous integration and coherence of the whole.

## 2. Six-Act Homepage & Five-Destination Navigation

The public threshold (`index.html`) simplifies navigation from 9 crowded links to **5 primary destinations** (`Vision`, `The Tree`, `Library`, `Booksmith AI`, `Explore`) plus Darkshift/Lightshift and Federation Identity (`Sign in` with `?return=` origin continuity), and organizes the homepage into **6 deliberate acts**:

1. **Act I — The Living Threshold (`#living-threshold`)**: Interactive organic Tree of Emergence + standing toroidal field in the first viewport, opening statement (*The Internet of Living Relationships*), Founder’s Covenant, primary actions, honest installable web app / game entrances, and interactive spectral resonance strip.
2. **Act II — Three Doors into the Living Whole (`#three-doors`)**: Read (Discover), Explore (Experience), Create (Participate).
3. **Act III — The Heart of the Federation (`#umbrella`)**: Approved Vision excerpt, three operating principles (*Humanity Remains the Author*, *Sovereignty Serves Life*, *Build What Repairs*), and the Cycle of Creation invariant.
4. **Act IV — The Living Fruits (`#living-fruits`, `#fruit-atlas`, `#tree-explorer`)**: Four flagship expressions (Mysterion Cortex, Booksmith AI, Biozoe, Aetherion) joined directly to the interactive Convergence Atlas and live `AIFT-Genesis` Tree Explorer.
5. **Act V — The Living Word (`#living-word`)**: Foundational literature (*Aetherion: Second Genesis*, *Flight Paper*, *Founder’s Covenant*, *AetherCore Trust Paper*), actual Booksmith six-stage workflow (`Import → Develop → Illustrate → Design → Review → Publish`), adjustable text scale, contemplative pacing, and an in-page Source Provenance Drawer.
6. **Act VI — The Living Roots (`#living-roots`, `#downloads`)**: Compact root ledger for open repositories, governance documents, lineage explorers, and transparent application release availability.

## 3. Legacy Interactive Route Inventory & Non-Destructive Migration Map

No existing public URLs or deep links are deleted or redirected prior to full functional equivalence verification:

| Existing Route | Unique Capability Preserved | Unified Target Path | Migration Status |
| --- | --- | --- | --- |
| `index.html` | Living Threshold, Convergence Atlas, Live Tree Explorer | Canonical Six-Act Living Home | Implemented (this PR) |
| `tree/index.html` | Stage-by-stage Tree of Emergence walk | Linked directly from Act I & II | Preserved |
| `living-spectrum.html` | Full-canvas interactive Living Spectrum Tree | Linked from Hero Tree & Act IV | Preserved |
| `cinematic-world.html` | Guided seven-movement awakening pilgrimage | Linked from Act IV Tree Explorer band | Preserved |
| `atlas.html` | Full-screen Convergence Atlas of story fruits | Linked from Act IV Convergence Atlas toolbar | Preserved |
| `root-lineage.html` | Step-by-step verifiable provenance lineage | Linked from Act VI Living Roots | Preserved |
| `living-universe.html`, `living-universe-2.html`, `living-universe-3.html`, `living-universe-explorer.html`, `living-universe-expedition.html` | Iterative Living Universe & source-constellation prototypes | Accessible via Act VI (`living-universe.html`, `pages.html`) | Inventoried; redirects deferred until equivalence acceptance |
| `https://mysterion.aifreedomtrust.com/` | Full 3D DreamWeaver, Living Genome & Mysterion Cortex workspace | Linked with `?shift=` continuity from Acts I, II, IV, VI | Live external portal |

## 4. Native Visual Observatory & Governed Acceptance Boundaries

`scripts/visual-observatory.mjs` runs independently of GitHub Actions and Cloudflare using local Chromium (native Playwright or `playwright-cli`), generating content-addressed SHA-256 screenshot evidence, Darkshift/Lightshift persistence checks, keyboard & touch accessibility verification, WebGL capability detection, memory/DOM budgets, and deterministic before-and-after diffs in `validation/living-home-uxi/acceptance-receipt.json`.

### Honest Maturity State Separation
- **Implemented & Locally Tested**: Universal UXI v1 tokens/CSS/controller, Six-Act homepage, Native Visual Observatory runner, `tests/living-home-uxi.test.mjs`, and cross-portal shift continuity in `c-848263`.
- **Pending Independent Acceptance**: Hermes / ALIA / human steward review on the PR, hosted CI execution, merge to `main`, and Cloudflare Pages production deployment.
