# Aetherion local AI — device test checklist

Automated tests cover the browser side against a mock companion from a loopback
page origin. The steps below must be done on a real device with the real
daemon before anyone says "local inference works". Record results (date,
device, browser version, daemon version, preview URL, pass/fail per step) in
`docs/integration-ledger.md`.

**Setup.** Install the AIFT companion (AIFT-Runtime/AIFT-OS bootstrap) so it
listens on `127.0.0.1:8794` with this preview origin in its allowlist; model
server on `127.0.0.1:8080`. No API keys anywhere.

1. [ ] Open `/os/` on the preview. DevTools → Network: **no request to
   127.0.0.1** before you press anything.
2. [ ] Open Aetherion: chip says *Not connected*; replies are labelled deterministic.
3. [ ] *Connect local AI…* → consent dialog appears. *Not now* sends nothing.
4. [ ] *Allow and connect* → Chrome shows the **Local Network Access** prompt
   for this site. Choose *Block*: chip shows *Blocked by browser* (or
   *Offline*), no inference claimed.
5. [ ] Re-allow in site settings → *Probe*: *Companion found · not paired*.
6. [ ] *Request code* → the code appears **on the device**, not in the page.
   Wrong code → error; 6th attempt → refused; after 2 minutes → expired.
7. [ ] Correct code → chip follows the daemon: *Not installed* /
   *Installing N%* / *Initializing* / *Ready*. *Ready* only after the model
   hash is verified and a test completion succeeded.
8. [ ] Ask a question → the answer comes via the companion (daemon log shows
   the request); the reply is labelled as from the local model.
9. [ ] Stop the model server → chip leaves *Ready* within one probe; the next
   reply is deterministic and says so.
10. [ ] Stop the daemon → *Offline*; restart → *Probe* reconnects with the saved token.
11. [ ] From another origin (e.g. a different preview not in the allowlist),
    requests are refused (403) and nothing is shown as connected.
12. [ ] `curl -H 'Host: evil.example' http://127.0.0.1:8794/aift/v1/companion` → 421.
13. [ ] `ss -ltnp` shows the daemon bound to `127.0.0.1` only.
14. [ ] *Disconnect & revoke* → token rejected by the daemon afterwards; grant
    removed (Settings shows none).
15. [ ] Repeat 1–8 on Android Chrome (mobile layout) and note any browser that
    blocks `http://127.0.0.1` from an `https` page (expected *Offline*).
16. [ ] Reduced-motion and keyboard-only: the consent and pairing forms are
    reachable and usable without a mouse.
