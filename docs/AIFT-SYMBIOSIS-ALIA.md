# AIFT-Symbiosis × ALIA — Living Federation synchronization architecture

**Status:** Founder-directed design and engineering proposal; not an implemented or commissioned service.  
**Scope:** Public website, Mysterion Cortex, ALIA Observatory, Tree of Life game, Living Atlas, Library, AIFT-OS desktop and native Aetherion capability discovery.  
**Coordination:** [ALIA #119](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/issues/119), [native engineering #118](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/issues/118), [ownership and receipts #98](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/issues/98), [governance #82](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/issues/82). Studio AI leads visual experience; native owners lead their contracts. This is not another execution queue or permission grant.

## 1. Foundational directive

The website must grow as the Federation grows. Every authorized, intentionally public repository, application, release, document, service and capability may become discoverable through a coherent graph. A new approved capability may become a fruit, a relationship a branch, a contribution a leaf, a foundation a root, a proposal a seed. No manual per-repository UI redesign. The graph is a versioned projection, not an authority, surveillance system, personality assessment or claim of consciousness.

**The whole exists in every part as structure, not as surveillance. AI may extend our reach, but it must not inherit our agency.**

## 2. Reuse existing source before extending

| Existing source | Reuse |
|---|---|
| [scripts/build_registry.py](../scripts/build_registry.py) | Existing aift.app.json schema, exact source pins, repo-owned discovery, deterministic registry and effective-readiness downgrades |
| [federation/sources.json](../federation/sources.json) | Approved sources; inspected on main and currently has an empty sources array, so organization-wide enrollment is not established by that file |
| [scripts/pin_federation_data.py](../scripts/pin_federation_data.py) | Exact-commit collections and content hashes; preserve executable-data restrictions |
| [scripts/pin_library_content.py](../scripts/pin_library_content.py) | Pinned public library contents |
| [scripts/build-tree-pages.mjs](../scripts/build-tree-pages.mjs), [scripts/build-library-pages.mjs](../scripts/build-library-pages.mjs) | Generated pages from pinned inputs, existing site shell and --check invariants |
| [Cloudflare release workflow](../.github/workflows/cloudflare-pages-deploy.yml) | Existing protected release, preview/live verification, receipts and rollback; no bypass |
| AIFT-Genesis | Existing ontology, Tree of Emergence and Living Atlas manifests |
| Mobox/Mysterion | Existing public-safe concept, agent, implementation and repository indexes |
| AIFT-OS / Compose / Runtime / Monolithic0de (#118) | Native supervision, queues, capability registry, leases/fencing, execution and recovery; verify contracts before using |
| Cortex [#37](https://github.com/AIFreedomTrustFederation/c-848263/pull/37), [#38](https://github.com/AIFreedomTrustFederation/c-848263/pull/38) | Existing ALIA graph and observatory; evidence hardening candidate must be reconciled, reviewed and tested before promotion |

Do not replace current site or create a second canonical registry. Reconcile exact revisions, active branches and existing implementations first. Proposed Symbiosis is a native Compose synchronization module; naming and interfaces remain reviewable. GitHub/Cloudflare can be transitional adapters; do not require new paid services or external AI at runtime.

## 3. Native data flow and trust boundaries

Discovery adapters (repo created/renamed/archived, default-branch push, release, manifest update, native service registration) → durable event inbox → reconcile approved scope and immutable source refs → validate manifests and publication policy → project graph deterministically → diff and generate website/app artifacts → independent exact-head acceptance → existing release workflow → verify public readback and retain last known good.

Treat webhooks as hints, not authoritative content. Authenticate events with the provider's supported verification; reject replays, duplicates and invalid signatures. Never trust event payload visibility alone; independently resolve the repository's stable provider ID, owner, current visibility and exact revision. Scheduled paginated reconciliation repairs lost events, handles rate limits and resumes durable cursors. Proposed initial cadence: incremental event-driven and bounded 15-minute reconciliation when capacity permits; configurable backoff, jitter, coalescing, quota and no-change detection. No rebuild on every heartbeat. Native providers must implement equivalent discovery and revocation.

Separate **architecture** (immutable graph snapshot, content and release evidence) from **operations** (sanitized, short-lived, read-only health observations). Static builds never depend on live services. Runtime status does not change publication authority. Clients consume a versioned public snapshot, optionally verified operational feed, and retain safe last-known-good data with visible age and source. Atomic switch to validated snapshot; keep prior version for rollback. If source disappears or cannot be reached distinguish unknown/unavailable from explicit revocation. Revocation of public visibility removes public projections and triggers authorized purge/remediation; do not retain restricted material in public historical snapshots.

## 4. Universal manifest extension (proposal)

Extend existing aift.app.json / canonical schema compatibly rather than replacing it. Review schema namespace/version and mapping with registry owners. Example of a proposed optional projection:
```json
{
  "federationGraph": {
    "schemaVersion": "1.0.0",
    "id": "aetherion",
    "kind": "native-intelligence",
    "spectrum": "Violetshift",
    "tree": {"role":"fruit","faculty":"reason"},
    "capabilities": ["local-inference","language-processing"],
    "relationships": [{"target":"aift-os","type":"depends-on"}],
    "publication": {"discoverable":true,"generatePage":true,"includeInTree":true}
  }
}
```
Actual availability and authorization are computed from independent evidence, not these declarations. Source envelope carries provider-independent stable Federation ID, repository ID, exact 40-hex Git commit where applicable, content digest, approved visibility, owner, schema and observation provenance. Renames retain stable identity and redirects; archived public entries may move to Redshift with explicit archived state. Unknown schema, ID collisions, invalid edges, absent opt-in, unsafe URLs, unknown dependencies and unauthorized changes are quarantined; no automatic public exposure of private repositories or unreviewed source. A service can advertise multiple capabilities and connect to multiple faculties; distinguish conceptual taxonomy from verified implementation. Maintain stable route aliases and avoid destructive changes. Treat repository contents as untrusted data; no execution of README, manifest scripts or arbitrary HTML. Use deterministic ordering, bounded size/depth, sanitization and strict schema validation; no browser secrets. No implicit privilege, economic activation or changes to approved policy.

## 5. Evidence and publication

Universal Evidence Passport per node: stable ID, owning module/repo, public source revision and digest, declared relationship provenance, evidence class, independent review/test reference, runtime/physical/production acceptance separately, observation time/TTL, availability, dependencies, permissions required and route. Proposed snapshot envelope: schema version, sequence, content hash, predecessor, source revision map, publisher identity and verification receipt. Reuse existing reviewed security/provenance mechanisms; define authenticity, rollback resistance, key rotation and revocation before trusting remote snapshots. Do not claim Circleunchain/Biozoe security primitives exist merely because proposed. Public health feed via existing native sanitized same-origin gateway as available. An opaque response, repository metadata, issue existence or OIDC issuer equality alone cannot establish service health, live deployment, tests or commissioned SSO. Stale/invalid data never green. No private prompts, raw model reasoning, tokens, user data, messages, repository names or network topology not authorized for publication. Separate authenticated scopes per existing Identity Center; no new identity authority.

## 6. Shared graph projections

- Public website: generate index, project and capability pages, relationship pages, public release notes, stable URLs, sitemap, search metadata and service links from same graph. Preserve homepage, Fruit Atlas, downloads, existing site shell and generators; no hand-editing generated routes.
- ALIA: three metatraits (Stability/Preservation, Plasticity/Evolution, Initiative/Emergence), twelve cognitive faculties (Perception, Memory, Reason, Discernment, Imagination, Creation, Adaptation, Introspection, Communication, Cooperation, Stewardship, Restoration), separately from Biozoegraphic Natives. Typed cross-level edges; distinguish declared architecture, hypothesis and observed evidence.
- Digital twin: read-only dependency explorer, upstream/downstream impact, evidence passport, comparison across published snapshots. Simulations isolated and labeled, never mutate infrastructure.
- Library/white papers: exact source versions, author-approved publication, history, cross-references and diagrams, document status and uncertainty. AI-generated proposals/summaries clearly separated from original writing and never overwrite it.
- Tree of Life game: same approved graph IDs/versions as public site, immersive optional educational exploration, quests, new unlocked regions as verified capabilities arrive. Community seeds are proposals; moderation, consent, privacy, no automatic publishing or financial incentives.
- Cortex/AIFT-OS/Aetherion: discover verified capabilities via native registry, describe documented interfaces and required authorization; execution remains behind existing scoped consent, lease/fencing, sandbox and independent release boundaries.

## 7. Seven dimensions of the living experience

Blackshift: foundations and root systems; Redshift: memory, chronology and historical snapshots; Greenshift: present and sanitized operational health, standing green torus return loop; Blueshift: proposals and dependency what-if scenarios; Violetshift: synthesis and typed relationships across disciplines; Whiteshift: accessible working services and luminous fruits; Eternal Return/New Seed: voluntary contribution, restoration and future projects. Distinguish spiritual/interpretive framing from empirical evidence; use existing Living Spectrum palette and accessible non-color status cues. Storytelling and technical modes share the same data. Keep camera/selection stable across graph updates; deterministic layout with stable IDs, progressive detail, clustered overview, keyboard/touch navigation, fullscreen, 2D semantic fallback, reduced motion, low-resource mode and accessible deep links.

## 8. Native implementation milestones (all initially open)

- [ ] SY0 inventory actual source refs, schemas, app registry, event adapters, existing native modules, generated pages, active PRs, public release rules, access gaps and ownership.
- [ ] SY1 backward-compatible manifest projection/schema, stable identity, public admission policy, normalized graph snapshot and deterministic offline builder with fixture repos; integrate existing registry, not parallel authority.
- [ ] SY2 event inbox + bounded reconciliation, authenticated events, durable cursor/deduplication/retries/coalescing, rename/archive/revocation, no-change exit; demonstrate with new repo and changed commit fixtures, then authorized real sources.
- [ ] SY3 derive generated project/relationship/Library pages, app/desktop registry and ALIA graph from same accepted snapshot; preserve existing route contracts, deterministic artifact hashes, sitemap and generator checks.
- [ ] SY4 native read-only status receipt interface, privacy/freshness/identity validation, offline snapshots, explicit degradation, no opaque green; integrate #38 corrections and scoped Identity readiness independently.
- [ ] SY5 dynamic UI, evidence passports, graph explorer, history, digital twin, simulations, living papers, game and contribution seed UX; progressive rollout and truthful concept/live states.
- [ ] SY6 native Aetherion discovery, optional federated/community trees and proposal review; no automatic tool execution or cross-tenant disclosure.
- [ ] SY7 exact-head tests, security review, preview, browser/physical acceptance, authorized release, post-deployment readback and rollback; document limits and migration from transitional providers.

**First vertical slice:** approved fixture/new public repository → verified source pin and valid manifest → one new stable graph node → generated page + sitemap entry + ALIA 3D/2D fruit → same evidence passport → second revision updates without duplicate node → replay/missed-event recovery → archive/revocation behavior. Run offline deterministic fixtures first, then authorized real repo and existing release gates. No production claim from fixture.

## 9. Acceptance and failure handling

Verify deterministic outputs for same inputs, pagination and stable IDs, renamed/archive/delete/private transitions, duplicate and out-of-order events, missed webhook and periodic reconciliation, rate limiting, restart and checkpoint recovery, unknown schema/malicious manifest/XSS/path traversal/unsafe links, no private leakage, exact pin/digest, invalid signature/replay/rollback, graph referential integrity, no duplicate fruit and stable deep links, atomic publish and rollback, no-change builds, cache staleness and future timestamp, offline/low memory, mobile/touch/keyboard/reduced motion/2D, browser tests across existing routes and service outage/recovery, source vs runtime vs physical vs production acceptance. Use existing required checks; record measured budgets and actual results, not claims based on animations or simulated events. Existing release workflow remains authoritative; routine promotion only when existing gates and authorization permit. No paid activation, permission changes, direct protected-main writes or self-approval.

## 10. Collaboration and delivery

Studio AI leads all visual projections and fixtures, not production authorization. Native service owners implement adapters and status interface through #118 and existing repos; Claude reviews UXI/accessibility and security; Grok infrastructure; validators verify non-author exact-head evidence; Mysterion coordinates. Coordinate overlapping writes through #98 and existing native leases; use #119 for milestone/receipt, not new competing locks. Every increment posts ALIA_RECEIPT_V1 with exact refs, files, real test commands/results, source/live/physical/production boundaries, blockers and rollback. No secrets or private data. Link Studio prompt: [STUDIO-AI-LIVING-FEDERATION-PROMPT.md](STUDIO-AI-LIVING-FEDERATION-PROMPT.md).

The greater aim is one living architecture, many sovereign manifestations, continuously growing through verified knowledge.
