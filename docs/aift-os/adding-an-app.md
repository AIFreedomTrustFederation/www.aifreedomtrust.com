# Adding an application to AIFT-OS (`aift.app.json`)

Contributor notes for Federation repositories and automation engines.

## Where manifests live

There is **one** registry (`os/data/registry.json`), built by
`scripts/build_registry.py` from two inputs:

1. **Central manifests** in this repository:
   `federation/manifests/<id>.aift.app.json`.
2. **Repo-owned manifests**: an `aift.app.json` at the root of the app's own
   repository. `python scripts/build_registry.py --discover` downloads it from
   `raw.githubusercontent.com` **at the pinned commit only** (the central
   manifest's `source.commit`, or the 40-hex `commit` in
   `federation/sources.json` for repos without a central manifest), caps it at
   256 KiB and records its bytes and SHA-256 in `federation/repo-manifests/`
   (`lock.json`). Commit those files in a PR; the offline build and CI never
   touch the network.

When a valid repo-owned manifest exists it is preferred; otherwise the central
copy is used (`readiness.manifest` in the registry says which, and App info
shows it). A repo-owned manifest:

* must validate against `os/schema/aift.app.schema.json` and keep the same `id`;
* may only use `entry.kind` `external-url`, `local-service`, `native` or `none`
  (builtin modules and same-origin views need code reviewed in this repository);
* is data only — nothing from the repository is executed by the builder or the desktop.

To add a repository that has no central manifest, append
`{"repository": "Owner/Repo", "commit": "<40-hex>"}` to
`federation/sources.json` and run `--discover`.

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
   node --test tests/aift-os-core.test.mjs tests/aift-os-phase2.test.mjs
   # with a local server on the staged site (applies _headers, so the CSP is enforced):
   python scripts/stage_public_site.py --out _site && node tests/serve-with-headers.mjs _site 4179 &
   AIFT_OS_BASE=http://127.0.0.1:4179/ node tests/aift-os-desktop-browser.mjs
   AIFT_OS_BASE=http://127.0.0.1:4179/ node tests/aift-os-phase2-browser.mjs
   ```

9. **Open a PR** and add a row to `docs/integration-ledger.md`. Do not merge
   your own architecture or security changes.

## Hard rules

* The builder can only lower your declared status; do not hand-edit
  `os/data/registry.json`.
* No secrets, tokens, API keys or external AI providers in manifests or apps.
* Builtin apps must work under the `/os/*` CSP: no inline `<script>`, no inline
  `style=""` attributes, no `eval`/`new Function`, and only origins listed in
  both the manifest's `network.origins` and the CSP `connect-src`.
* Readiness ceilings (applied by the builder): no entry → planned; no health
  check, no passing evidence, stale evidence (> 45 days), latest evidence failed,
  privileged permission or content-hash mismatch → experimental; external URL →
  preview; local service → experimental; native → unavailable; unsupported
  `aiftAppApi` → unavailable; a hard dependency caps its dependents.
* `financial`, `admin`, `device.actuators` permissions require explicit owner
  approval and stay disabled in the hosted desktop.
* Private repositories: list only what the owner has approved to be public.
* Re-pinning canonical doctrine (`scripts/pin_library_content.py`) is a doctrinal
  content change and needs owner review.
