# Public Federation Gateway — design and plan (Directive Section XV)

Status: **plan only**. The current homepage (`index.html`) is unchanged by this
PR. Replacing it is a separate, owner-approved change.

## Purpose

The gateway is the invitation; AIFT-OS is the environment. It explains the
Federation to someone with no technical background and offers clear, honest
entry points. It never claims a capability that the registry does not mark
`available` or `preview`.

## Information architecture

1. **Hero** — one sentence of purpose, the Living Universe tree as the visual,
   and two actions: *Launch AIFT-OS* (`/os/`) and *Explore the Living Universe*.
2. **What you can do today** — generated from `os/data/registry.json`: only
   `available`/`preview` apps, each with its readiness label. (Phase 1: Living
   Universe, Covenant Library, Registry Health, Aetherion deterministic mode,
   BookSmith Studio, BioZone.)
3. **Meet Aetherion** — local-first intelligence; explains that the hosted site
   uses a local server when present and is truthful when not. No external AI.
4. **Read the Living White Paper** — links into the Covenant Library and the
   existing white paper tree.
5. **The thousand-year vision** — intergenerational mission, sovereignty,
   knowledge, economic *research* (clearly labelled: no issuance or custody).
6. **Participate** — contribution paths (repositories, `adding-an-app.md`),
   governance reading, and contact. No forms until a reviewed backend exists.
7. **Honesty strip** — Available / Experimental / Future, pulled from the registry.

## Design principles

Cinematic but calm: atmospheric depth from the Living Universe palette, Fibonacci
spacing scale (8/13/21/34/55 px), one accent per section, optional motion that
respects `prefers-reduced-motion`, WCAG AA contrast, works without JavaScript for
all reading content, under 200 KB before images on first load.

## Delivery plan

| Step | Change | Approval |
| --- | --- | --- |
| G1 | Draft at `/gateway/` (noindex), registry-driven "available today" section | PR review |
| G2 | Browser acceptance (desktop + Pixel 7), Lighthouse budget | CI |
| G3 | Copy review of mission text by the owner | Owner |
| G4 | Swap homepage → gateway, keep current homepage at `/classic` | Owner, production change |
| G5 | Optional `os.aifreedomtrust.com` → `/os/` | Owner, DNS change |
