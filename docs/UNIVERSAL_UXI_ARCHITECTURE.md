# Universal Federation UXI Architecture (`aift.universal.uxi.v1`)

Canonical owner: `AIFreedomTrustFederation/www.aifreedomtrust.com/assets/living-spectrum/`

## 1. Foundational Philosophy & Surface Invariant

> **The Internet of Living Relationships**  
> *Where intelligence extends our reach, life remains sovereign, and humanity remains the author.*  
> *The whole exists in every part as structure, not as surveillance.*

### Genuine Transparency Invariant
Homepage editorial text surfaces (`main > section`, `.founder-ribbon`, `.cards a`, `.principles article`, `.status-card`, `.project-card`, `.structure-list > div`, `.roadmap li`, `.status-badge`, `.tree-source-strip span`, `.paper-button`, `#fruit-atlas` panels, `footer.site`, and Six-Dimension/Three-Door editorial frames) remain genuinely transparent (`background: transparent; backdrop-filter: none; opacity: 1`) so the continuous Living Spectrum flows unobstructed behind fully opaque, high-contrast typography in both **Darkshift** and **Lightshift**. Only the primary action (`.home-actions .begin`), sticky header overlay, and slide-over provenance drawer carry distinct elevation fills.

## 2. Shared Versioned Contracts

1. **`assets/living-spectrum/universal-uxi.v1.json`** — Shared visual, typographic, contrast, Darkshift/Lightshift, Three Universal Modes (`Contemplate`, `Explore`, `Create`), and Six Dimensions tokens extending `assets/living-spectrum/tokens.json` and `assets/living-spectrum/federation.json`.
2. **`assets/living-spectrum/living-genome-scene-graph.v1.json`** — Versioned canonical scene-graph contract (`aift.living-genome.scene-graph.v1`) mapping verified public Federation repositories and published routes across organic Tree anatomy (`roots`, `trunk`, `branches`, `leaves`, `blossoms`, `fruits`, `seeds`) with explicit release status (`live`, `preview`, `planned`) and zero fabricated operational connections.
3. **`assets/living-spectrum/universal-uxi.css` & `assets/living-spectrum/universal-uxi.mjs`** — Local-first, zero-network-fetch runtime governing Darkshift/Lightshift continuity (`aift.uxi.shift`), Three Universal Modes (`aift.uxi.mode`), Six Dimensions spectral resonance (`blackshift`, `redshift`, `greenshift`, `blueshift`, `violet`, `whiteshift` — reusing canonical `tokens.json` phase IDs verbatim), accessible reading controls, Source Provenance Drawer, and CodeQL-clean static portal URL routing (`STATIC_PORTAL_TARGETS`).

## 3. Six-Act Architecture & Preservation Integrity

The homepage integrates the Six-Act Living Home narrative while strictly preserving every canonical heading, anchor deep link, and acceptance contract (`scripts/check-atlas-integrity.cjs`, `tests/living-spectrum-browser.mjs`, `tests/production-acceptance.mjs`, `tests/cinematic-entry.test.mjs`, `tests/biozoe-portal.test.mjs`, `tests/infinitarian-press.test.mjs`, `tests/vision-homepage.test.mjs`):

1. **Act I — The Living Threshold**: Founder's Covenant ribbon, `AI Freedom Trust Federation` + *The Internet of Living Relationships* framing, Three Universal Modes (`Contemplate` / `Explore` / `Create`), honest App/Game availability (`Mysterion Cortex` installable web app & `DreamWeaver` 3D web world; native desktop/Android binaries honestly marked in development), and the Living Tree of Emergence with continuous toroidal field and static fallback.
2. **Act II — Three Doors & Six Dimensions of the Living Whole**: Three clear entrances (*Read · Discover*, *Explore · Experience*, *Create · Participate*) and the interactive **Six Dimensions of Orientation** (*Blackshift — Genesis*, *Redshift — Memory*, *Greenshift — Presence*, *Blueshift — Emergence*, *Violet — Transformation*, *Whiteshift — Integration*).
3. **Act III — The Heart of the Federation (`#umbrella`)**: *Why AI Freedom Trust Exists*, three transparent operating principles, and the Cycle of Creation invariant.
4. **Act IV — The Living Fruits & Interactive Tree (`#living-fruits`, `#fruit-atlas`, `#tree-explorer`)**: Four flagship expressions (`Mysterion Cortex`, `Booksmith AI`, `Biozoe`, `Aetherion`), the interactive 7-fruit Convergence Atlas, and the live `AIFT-Genesis` Tree Explorer.
5. **Act V — The Living Word (`#living-word`, `#docs-title`)**: *Follow every idea back to its source.*, Booksmith AI six-stage workflow (`Import → Develop → Illustrate → Design → Review → Publish`) with honest hosted preview boundary, reading comfort controls, and the accessible Source Provenance Slide-Over Drawer.
6. **Act VI — The Living Roots (`#living-roots`, `#projects`, `#structure`, `#roadmap`, `#downloads`)**: Preserved canonical headings (*Different branches. Shared roots. One unfolding purpose.*, *The Federation is organized so that vision can move without losing accountability.*, *The next chapter is convergence.*) and honest Application & Release Availability ledger.

## 4. Visual Observatory & Cryptographic Proof Honesty

`scripts/visual-observatory.mjs` runs standalone against local Chromium (independent of GitHub Actions and Cloudflare) and produces `validation/living-home-uxi/acceptance-receipt.json` (`aift.native-visual-observatory.receipt.v2`):
- **`contentDigest` (SHA-256)** is explicitly labeled `isDigitalSignature: false` — it is a content-addressed integrity hash only, not a digital signature.
- **`digitalSignature` (Ed25519)** cryptographically signs the canonical JSON receipt payload and is verified locally against its public key via `verifyObservatoryReceipt()`, with explicit `keyCustody` disclosure (`configured-custodian-key` vs `ephemeral-session-key`).
- Audits all 15 homepage transparency selectors at 390px and 1280px, constrained 360px offline/reduced-motion rendering, Darkshift/Lightshift persistence, Three Universal Modes, Six Dimensions, and keyboard Escape handling.

## 5. Honest Maturity & Portal Adoption

- **Implemented & locally verified candidate**: `www.aifreedomtrust.com` (`feat/living-home-unified-uxi`) and shared contract mirror in `c-848263` (`src/contracts/universalUxiDesignSystem.ts`).
- **Not yet asserted**: Hosted GitHub Actions green on the updated head, independent non-author acceptance, human steward merge approval, Cloudflare production promotion, or commissioning.
