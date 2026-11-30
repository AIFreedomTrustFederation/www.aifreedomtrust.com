# Aetherion local AI — device test checklist

Automated tests cover the browser side: CI runs the desktop against an
emulator of the gateway (`tests/mock-gateway.mjs`) and a gateway-only negative
run with decoys on 8794/8080 (`tests/legacy-port-decoy.mjs`); `tests/run-real-gateway-e2e.sh` ran the real
AIFT-Runtime gateway with a real model on the operator box (loopback page
origin, so no Local Network Access prompt). The steps below must be done on the
owner's real device, from an HTTPS page, before anyone says "local inference
works". Record results (date, device, browser version, gateway version,
preview URL, pass/fail per step) in `docs/integration-ledger.md`.

**Setup.** Install Aetherion with the AIFT-Runtime bootstrap
(`aetherion-bootstrap install …`, community edition) and run
`aetherion-bootstrap serve --allow-origin https://<exact-preview>.aifreedomtrust.pages.dev`
(production origins are built in). Do **not** enable the
`*.aifreedomtrust.pages.dev` pattern. The gateway listens on `127.0.0.1:8796`;
its model server is key-protected. Leave the existing 8794 companion / 8080
server running exactly as they are (they are preserved until their
replacements pass physical acceptance; do not stop or reconfigure them for this
test). No API keys anywhere.

1. [ ] Open `/os/` on the preview. DevTools → Network: **no request to
   127.0.0.1** before you press anything.
2. [ ] Open Aetherion: chip says *Not connected*; replies are labelled deterministic.
3. [ ] *Connect to Aetherion on this device…* → consent dialog. *Not now* sends nothing.
4. [ ] *Allow and connect* → Chrome shows the **Local Network Access** prompt.
   Choose *Block*: chip shows *Blocked by browser* (or *Offline*); no inference claimed.
5. [ ] Re-allow in site settings → *Check again* → *Not paired*, with the
   edition badge (Community) and the runtime state the gateway reports.
6. [ ] *Request code* → the 6-digit code appears **on the device** (gateway
   console/notification), never in the page. Wrong code → "Pairing failed";
   6th attempt → refused; after 2 minutes → expired; two requests within 2 s →
   "pairing is temporarily limited".
7. [ ] Correct code → *Ready* only when the gateway reports `ready`
   (health + acceptance). Stop llama-server: chip goes to *Offline · runtime
   not running* within 5 s and replies return to deterministic mode.
8. [ ] Ask a question → the reply **streams**; *Stop* ends it and the message
   says "Stopped". A reply cut off by the gateway says "Interrupted".
9. [ ] From a second preview origin that is **not** allowlisted, nothing
   connects (offline state) — the token from the first origin does not work there.
10. [ ] `curl -H 'Host: evil.example' http://127.0.0.1:8796/aetherion/v1/status` →
    `421 {"code":"host_not_allowed"}`; `curl -H 'Origin: https://evil.example' …` →
    `403 {"code":"origin_not_allowed"}` with no CORS headers.
11. [ ] `ss -ltnp` shows the gateway on `127.0.0.1:8796` only and llama-server on loopback only.
12. [ ] Restart the gateway → the page's token is rejected (`unauthorized`) and
    the pairing form returns.
13. [ ] *Disconnect & revoke* → `DELETE /aetherion/v1/pair` (204), token
    removed, grant removed (Settings shows none).
14. [ ] Research edition (only if the owner opts in): the badge shows
    "Research edition · non-commercial research/evaluation only".
15. [ ] **Gateway only:** with the 8796 gateway stopped (the existing 8794 / 8080
    services still running untouched), Aetherion stays in deterministic mode and
    DevTools → Network shows **no request to 127.0.0.1:8794 or :8080**. The
    desktop's direct fallbacks to them were removed (owner direction t44u).
16. [ ] Repeat 1–8 on Android Chrome (mobile layout); keyboard-only and
    reduced-motion: consent, pairing and Stop are usable without a mouse.
