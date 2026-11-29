# Adding an application to AIFT-OS (`aift.app.json`)

Contributor notes for Federation repositories and automation engines.

## Where manifests live

For now all manifests are kept **centrally** in this repository at
`federation/manifests/<id>.aift.app.json`, so there is one registry and no
competing copies. A repository may also keep an `aift.app.json` at its root as
its own declaration; the central copy is what the registry builds from until a
discovery step that reads repo-root manifests is added (planned, see the ledger).

## Steps

1. **Check the inventory.** Read `docs/federation-inventory.md` for the repo's
   audited capabilities and readiness. Do not declare capabilities the audit or
   your own evidence does not support.
2. **Copy a similar manifest** from `federation/manifests/` and rename it to
   `<your-id>.aift.app.json` (e.g. `org.aift.my-app`).
3. **Fill every field** (schema: `os/schema/aift.app.schema.json`). Start with
   `"status": "planned"` or `"experimental"` unless you have passing evidence and
   a runnable entry point.
4. **Pin the source.** Set `source.commit` to `"PIN"` and run
   `python scripts/build_registry.py --pin` (resolves the branch head via
   `git ls-remote`), or paste an exact 40-hex SHA you tested.
5. **Make it runnable (optional).** For a browser app inside the desktop, add a
   builtin module `os/js/apps/<module>.mjs` exporting `mount(body, ctx)` (see
   `runtime-app-contracts.md`) or a same-origin page plus `entry.kind:
   "static-view"`. External sites use `external-url` and open in a new tab.
6. **Declare a health check** that the Registry Health service can measure.
7. **Record evidence** in `verification.evidence` (CI run, local tests, browser
   acceptance) with today's date.
8. **Build and test:**

   ```sh
   python scripts/build_registry.py          # regenerates os/data/registry.json
   python scripts/build_registry.py --check  # what CI runs
   python -m unittest tests.test_build_registry
   node --test tests/aift-os-core.test.mjs
   # with a local server on the staged site:
   python scripts/stage_public_site.py --out _site && python3 -m http.server 4179 --directory _site &
   AIFT_OS_BASE=http://127.0.0.1:4179/ node tests/aift-os-desktop-browser.mjs
   ```

9. **Open a PR** and add a row to `docs/integration-ledger.md`. Do not merge
   your own architecture or security changes.

## Hard rules

* The builder can only lower your declared status; do not hand-edit
  `os/data/registry.json`.
* No secrets, tokens, API keys or external AI providers in manifests or apps.
* `financial`, `admin`, `device.actuators` permissions require explicit owner
  approval and stay disabled in the hosted desktop.
* Private repositories: list only what the owner has approved to be public.
* Re-pinning canonical doctrine (`scripts/pin_library_content.py`) is a doctrinal
  content change and needs owner review.
