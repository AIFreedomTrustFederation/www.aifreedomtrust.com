// Aetherion panel: local inference only after you grant loopback access.
// Order: 1) the AIFT-Runtime Aetherion gateway on 127.0.0.1:8796
// (aetherion-gateway/1: device-confirmed pairing code → origin-bound bearer
// token, ready/live/offline, edition, streaming with Stop) — primary;
// 2) LEGACY compat, tried only when 8796 does not answer and kept until the
// gateway passes physical acceptance: the AIFT companion on 127.0.0.1:8794
// (aift-companion/0.1) and a direct llama.cpp-compatible server on 127.0.0.1:8080.
// Otherwise a clearly labelled deterministic mode. No external AI provider,
// no keys, nothing on page load. The gateway's own key-protected model server
// (port 18080) is never called.
import { deterministicReply, loopbackPermission, probe, chat, LEGACY_DIRECT_BASE } from '../aetherion-core.mjs';
import { createGateway, validToken, GATEWAY_BASE } from '../gateway.mjs';
import { createCompanion, validToken as validCompanionToken, COMPANION_BASE } from '../companion.mjs';
import { evaluateDevice } from '../webgpu-eval.mjs';
import { escapeHtml } from '../markdown.mjs';
import { preloadAll, searchLoaded } from './library.mjs';

const PERM = 'network.loopback-ai';
const TOKEN_KEY = 'gatewayToken';
const LEGACY_TOKEN_KEY = 'companionToken';
const EDITION_TEXT = {
  community: 'Community edition',
  research: 'Research edition · non-commercial research/evaluation only',
  genesis: 'Genesis edition',
};

export async function mount(body, ctx) {
  const { os, app } = ctx;
  body.classList.add('ae');
  body.innerHTML = `
    <div class="ae-status" aria-live="polite"><span class="dot"></span><span class="ae-text"></span>
      <span class="ae-actions"><button type="button" class="ae-connect primary" hidden>Connect to Aetherion on this device…</button><button type="button" class="ae-probe" hidden>Check again</button><button type="button" class="ae-revoke" hidden>Disconnect &amp; revoke</button></span></div>
    <div class="ae-consent" hidden role="dialog" aria-label="Allow loopback connection">
      <p><strong>Allow this page to talk to Aetherion on your own device?</strong></p>
      <ul><li>Only your own device (loopback): the Aetherion gateway <code>${GATEWAY_BASE}</code>; if it does not answer, the older local setups <code>${COMPANION_BASE}</code> (AIFT companion) and <code>${LEGACY_DIRECT_BASE}</code> (model server). Nothing leaves your computer.</li><li>Checks the gateway's status; sends a prompt only when you press Send.</li><li>No API keys, no cloud AI. You can revoke this any time here or in Settings.</li><li>Your browser may also ask for <em>local network / loopback</em> permission — allow it for this site.</li></ul>
      <button type="button" class="ae-allow primary">Allow and connect</button> <button type="button" class="ae-cancel">Not now</button></div>
    <div class="ae-runtime" aria-live="polite"><span class="ae-chip" data-state="not-connected">Not connected</span><span class="ae-edition" hidden></span><span class="ae-rt-detail small muted"></span></div>
    <form class="ae-pair" hidden><p class="small">Aetherion is running on this device but this browser is not paired. Press <strong>Request code</strong>; the gateway shows a 6-digit code on your device (its terminal or notification). Type it here — only if you started this pairing yourself.</p>
      <button type="button" class="ae-pair-start">Request code</button>
      <label>Code <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,8}" maxlength="8" size="9"></label>
      <button type="submit" class="primary">Pair</button>
      <details class="ae-legacy-token" hidden><summary>Legacy companion: paste a token instead</summary><label class="sr-only" for="ae-tok-${ctx.winId}">Companion token</label><input id="ae-tok-${ctx.winId}" name="token" type="password" autocomplete="off" size="30"> <button type="button" class="ae-token-save">Use token</button></details></form>
    <details class="ae-eval"><summary>In-browser inference check (WebGPU / WASM) — evaluation only</summary><p class="small muted">Detects what this device supports. No model is downloaded or run. See the plan in docs/aift-os/in-browser-inference.md.</p><button type="button" class="ae-eval-run">Check this device</button><pre class="ae-eval-out small"></pre></details>
    <ol class="ae-log" aria-label="Conversation" aria-live="polite"></ol>
    <div class="ae-attach small" hidden></div>
    <form class="ae-form"><label class="sr-only" for="ae-in-${ctx.winId}">Message</label><input id="ae-in-${ctx.winId}" class="ae-in" autocomplete="off" placeholder="Type “help”"><button type="submit" class="primary ae-send">Send</button><button type="button" class="ae-stop" hidden>Stop</button></form>`;
  const $ = (s) => body.querySelector(s);
  const log = $('.ae-log');
  const text = $('.ae-text');
  const statusEl = $('.ae-status');
  let conn = { state: 'not-granted' };
  let attached = null; // {path, text}
  const history = [];
  const say = (who, msg, meta = '') => {
    const li = document.createElement('li'); li.className = `ae-${who}`;
    li.innerHTML = `<div class="ae-msg">${escapeHtml(msg).replace(/\n/g, '<br>')}</div>${meta ? `<small>${escapeHtml(meta)}</small>` : ''}`;
    log.append(li); log.scrollTop = log.scrollHeight; return li;
  };
  const granted = () => os.broker.hasGrant(app.id, PERM);
  function show(state, msg) {
    conn.state = state;
    text.textContent = msg;
    statusEl.classList.toggle('ok', state === 'reachable');
    statusEl.classList.toggle('bad', state === 'unreachable' || state === 'blocked');
    $('.ae-connect').hidden = granted();
    $('.ae-probe').hidden = !granted();
    $('.ae-revoke').hidden = !granted();
    body.dataset.mode = state === 'reachable' ? 'local-inference' : 'deterministic';
    body.dataset.conn = state;
  }
  // ---- runtime status (truthful: only what the gateway reports, validated)
  const gateway = createGateway((u, i) => ctx.fetch(u, i));
  const store = () => ctx.storage; // namespaced localStorage via the broker
  const companion = createCompanion((u, i) => ctx.fetch(u, i)); // legacy 8794
  const rt = { state: 'not-connected', edition: null, model: null, via: null };
  let pairing = null; let poll = null; let streaming = null;
  const LABEL = { 'not-connected': 'Not connected', blocked: 'Blocked by browser', unreachable: 'Offline · nothing answered', offline: 'Offline · runtime not running',
    'not-paired': 'Not paired', live: 'Live · not accepted', ready: 'Ready', error: 'Error',
    // legacy companion states (aift-companion/0.1)
    unauthorized: 'Token rejected', 'not-installed': 'Not installed', installing: 'Installing', initializing: 'Initializing', stopped: 'Stopped' };
  const VIA = { gateway: 'gateway 8796', companion: 'legacy companion 8794', direct: 'legacy server 8080' };
  function showRuntime(state, detail = '', edition = null) {
    rt.state = state; rt.edition = edition;
    const chip = $('.ae-chip'); chip.dataset.state = state; chip.dataset.via = rt.via || '';
    chip.textContent = (LABEL[state] || state) + (rt.via && rt.via !== 'gateway' && !['not-connected', 'blocked', 'unreachable'].includes(state) ? ` · ${VIA[rt.via]}` : '');
    const ed = $('.ae-edition'); ed.hidden = !edition; ed.dataset.edition = edition || ''; ed.textContent = edition ? EDITION_TEXT[edition] : '';
    $('.ae-rt-detail').textContent = detail;
    $('.ae-pair').hidden = state !== 'not-paired';
    $('.ae-legacy-token').hidden = !(state === 'not-paired' && rt.via === 'companion'); // never for the gateway (no owner token in web pages)
    body.dataset.runtime = state;
    os.setState({ aetherion: state === 'ready' ? 'reachable' : state, aetherionDetail: detail });
    clearTimeout(poll);
    // While the gateway answers but the runtime is not ready, re-check every 5 s (only while open).
    if (['offline', 'live', 'installing', 'initializing'].includes(state) && body.isConnected && granted()) poll = setTimeout(doProbe, state === 'installing' || state === 'initializing' ? 3000 : 5000);
  }
  async function doProbe() {
    if (!body.isConnected) return;
    if (!granted()) { show('not-granted', 'Deterministic mode — not connected. Local inference needs your permission first (nothing has been sent to your device).'); showRuntime('not-connected', 'permission not granted'); return; }
    // A browser denial is reported as the cause only if nothing answers
    // (a loopback page origin is not restricted, for example).
    const browserPerm = await loopbackPermission();
    text.textContent = `Looking for the Aetherion gateway at ${GATEWAY_BASE}…`;
    const token = store().get(TOKEN_KEY);
    const s = await gateway.status(validToken(token) ? token : null);
    if (s.state === 'unreachable' || s.state === 'not-permitted') {
      if (s.state === 'unreachable' && await probeLegacy(s.reason)) return;
      rt.via = null;
      if (browserPerm === 'denied') {
        show('blocked', 'Deterministic mode — your browser blocks this site from reaching loopback. Re-enable “Local network / Loopback” for this site in the browser\'s site settings, then press Check again.');
        showRuntime('blocked', 'browser loopback permission denied');
      } else {
        show('unreachable', `Deterministic mode — nothing answered on this device (gateway ${GATEWAY_BASE}: ${s.reason}; no legacy companion or model server either). No AI inference is running; replies come only from the registry, system state and the pinned library.`);
        showRuntime('unreachable', s.reason);
      }
      return;
    }
    rt.via = 'gateway';
    if (s.state === 'error') { show('unreachable', `Deterministic mode — the gateway answered something unexpected (${s.reason}).`); showRuntime('error', s.reason); return; }
    const ver = `aetherion-gateway ${s.version}`.trim();
    if (!s.authorized) {
      if (validToken(token)) { store().remove(TOKEN_KEY); say('sys', 'The gateway no longer accepts this browser\'s token (expired or revoked). Pair again.'); }
      show('unreachable', `Aetherion gateway found (runtime ${s.state}). Pair this browser to use it. Deterministic mode until then.`);
      showRuntime('not-paired', `${ver} · runtime ${s.state}${s.state !== 'ready' ? ` — ${s.reason}` : ''}`, s.edition);
      return;
    }
    if (s.state === 'ready') {
      if (!rt.model) { try { rt.model = (await gateway.models(token))[0] || null; } catch { rt.model = null; } }
      conn = { state: 'reachable' };
      showRuntime('ready', `${ver}${rt.model ? ` · model ${rt.model}` : ''} · model verified and self-test passed`, s.edition);
      show('reachable', `Connected to Aetherion on this device${rt.model ? ` · ${rt.model}` : ''}. Replies are generated locally and stream in; press Stop to end one.`);
      return;
    }
    showRuntime(s.state, `${ver} · ${s.reason}`, s.edition);
    show('unreachable', `Deterministic mode — the gateway reports “${LABEL[s.state]}”: ${s.reason}. No AI inference is used until it reports Ready.`);
  }
  // LEGACY compat (owner condition t41u): only when the 8796 gateway did not answer.
  async function probeLegacy(gatewayReason) {
    text.textContent = `No gateway (${gatewayReason}). Trying the legacy AIFT companion at ${COMPANION_BASE}…`;
    const hello = await companion.discover();
    if (hello.present) {
      rt.via = 'companion';
      const token = store().get(LEGACY_TOKEN_KEY);
      if (!validCompanionToken(token)) { show('unreachable', `Legacy AIFT companion ${hello.version} found on this device (no 8796 gateway). Pair this browser to use it. Deterministic mode until then.`); showRuntime('not-paired', `${hello.name} ${hello.version} (aift-companion/0.1)`); return true; }
      const c = await companion.status(token);
      if (c.state === 'unauthorized') { store().remove(LEGACY_TOKEN_KEY); show('unreachable', 'The legacy companion rejected the saved token. Pair again.'); showRuntime('not-paired', c.reason); return true; }
      rt.model = c.model?.id || null;
      const detail = [c.runtime?.name && `${c.runtime.name} ${c.runtime.version}`, c.model?.id && `model ${c.model.id}${c.model.verified ? ' (sha256 verified)' : ''}`, c.reason].filter(Boolean).join(' · ');
      showRuntime(c.state, detail + (c.state === 'installing' && c.progress != null ? ` · ${Math.round(c.progress * 100)}%` : ''));
      if (c.state === 'ready') { conn = { state: 'reachable' }; show('reachable', `Connected to the legacy AIFT companion (${COMPANION_BASE})${rt.model ? ` · model ${rt.model}` : ''}. Replies are generated on your device.`); }
      else show('unreachable', `Deterministic mode — the legacy companion reports “${LABEL[c.state] || c.state}”. No AI inference is running yet.`);
      return true;
    }
    text.textContent = `No gateway or companion. Probing the legacy model server at ${LEGACY_DIRECT_BASE}…`;
    const d = await probe((u, i) => ctx.fetch(u, i), LEGACY_DIRECT_BASE);
    if (d.state === 'reachable') {
      rt.via = 'direct'; rt.model = d.models[0] || null; rt.edition = null;
      showRuntime('ready', `legacy llama.cpp-compatible server${rt.model ? ` · model ${rt.model}` : ''} (no gateway: no pairing, no acceptance check, no edition)`);
      conn = { state: 'reachable' };
      show('reachable', `Connected to a legacy local model server at ${LEGACY_DIRECT_BASE}. Replies are generated on your device.`);
      return true;
    }
    return false;
  }
  $('.ae-pair-start').addEventListener('click', async () => {
    if (rt.via === 'companion') {
      try { pairing = { legacy: true, ...(await companion.startPairing()) }; say('sys', 'Pairing requested from the legacy companion. Look for the code on your device and type it here.'); }
      catch (e) { say('sys', `Pairing could not start: ${e.message}`); }
      return;
    }
    try { pairing = await gateway.startPairing(); say('sys', `Pairing requested. Look for the 6-digit code on your device (gateway terminal or notification) and type it here within ${Math.round(pairing.expiresIn / 60) || 2} minutes.`); }
    catch (e) { say('sys', `Pairing could not start: ${e.message}`); }
  });
  $('.ae-pair').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pairing) { say('sys', 'Press “Request code” first.'); return; }
    try {
      if (pairing.legacy) {
        const r = await companion.confirmPairing(pairing.pairingId, e.target.code.value.trim());
        store().set(LEGACY_TOKEN_KEY, r.token); pairing = null; e.target.code.value = '';
        say('sys', 'Paired with the legacy companion. Revoke any time with “Disconnect & revoke”.');
        await doProbe(); return;
      }
      const r = await gateway.completePairing(pairing.pairingId, e.target.code.value.trim());
      store().set(TOKEN_KEY, r.token); pairing = null; e.target.code.value = '';
      say('sys', `Paired${r.expiresIn ? ` for ${Math.round(r.expiresIn / 86400)} days` : ''}. The token stays in this browser. Revoke any time with “Disconnect & revoke”.`);
      await doProbe();
    } catch (err) { say('sys', `Pairing failed: ${err.message}`); }
  });
  $('.ae-token-save').addEventListener('click', async () => {
    const inp = body.querySelector('[name="token"]'); const tok = inp.value.trim(); inp.value = '';
    if (rt.via !== 'companion') return;
    if (!validCompanionToken(tok)) { say('sys', 'That does not look like a companion token (32+ URL-safe characters).'); return; }
    store().set(LEGACY_TOKEN_KEY, tok); say('sys', 'Legacy companion token saved in this browser only.'); await doProbe();
  });
  $('.ae-eval-run').addEventListener('click', async () => {
    const out = $('.ae-eval-out'); out.textContent = 'Checking…';
    const r = await evaluateDevice(); out.textContent = JSON.stringify(r, null, 2); body.dataset.evalVerdict = r.verdict;
  });
  $('.ae-connect').addEventListener('click', () => { $('.ae-consent').hidden = false; $('.ae-allow').focus(); });
  $('.ae-cancel').addEventListener('click', () => { $('.ae-consent').hidden = true; $('.ae-connect').focus(); });
  $('.ae-allow').addEventListener('click', async () => {
    os.broker.grant(app.id, PERM);
    $('.ae-consent').hidden = true;
    say('sys', `Permission granted at ${new Date().toLocaleTimeString()}. Revoke any time with “Disconnect & revoke”.`);
    await doProbe(); // first loopback request happens inside this click (user gesture)
  });
  $('.ae-probe').addEventListener('click', doProbe);
  $('.ae-revoke').addEventListener('click', async () => {
    streaming?.abort();
    const tok = store().get(TOKEN_KEY);
    if (validToken(tok)) await gateway.unpair(tok);
    const legacy = store().get(LEGACY_TOKEN_KEY);
    if (validCompanionToken(legacy)) await companion.unpair(legacy);
    store().remove(TOKEN_KEY); store().remove(LEGACY_TOKEN_KEY); rt.model = null; rt.via = null;
    os.broker.revoke(app.id, PERM); history.length = 0;
    say('sys', 'Permission revoked and this browser unpaired. No further requests will be sent to your device.');
    doProbe();
  });
  $('.ae-stop').addEventListener('click', () => streaming?.abort());
  ctx.subscribe('file.drop', (m) => {
    if (!m || typeof m.path !== 'string' || typeof m.text !== 'string') return;
    attached = { path: m.path, text: m.text.slice(0, 16000) };
    const a = $('.ae-attach'); a.hidden = false;
    a.textContent = `Attached ${m.path} (${m.text.length} characters${m.text.length > 16000 ? ', first 16000 used' : ''}). It stays on this device${conn.state === 'reachable' ? ' and is sent only to your local Aetherion with your next message' : ''}.`;
    say('sys', `File received from Files: ${m.path}.`);
  });
  $('.ae-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (streaming) return;
    const input = $('.ae-in');
    const q = input.value.trim(); if (!q) return;
    input.value = '';
    say('user', q);
    if (conn.state === 'reachable' && granted()) {
      const content = attached ? `${q}\n\n--- File ${attached.path} ---\n${attached.text}` : q;
      history.push({ role: 'user', content });
      const li = say('ai', 'Thinking locally…'); li.classList.add('ae-streaming');
      const msgEl = li.querySelector('.ae-msg');
      streaming = new AbortController();
      $('.ae-send').hidden = true; $('.ae-stop').hidden = false;
      let first = true;
      try {
        const msgs = [{ role: 'system', content: 'You are Aetherion inside AIFT-OS. You cannot take actions; say so if asked.' }, ...history.slice(-10)];
        const onToken = (t) => { if (first) { msgEl.textContent = ''; first = false; } msgEl.textContent += t; log.scrollTop = log.scrollHeight; };
        let r;
        if (rt.via === 'gateway') r = await gateway.chatStream(store().get(TOKEN_KEY), rt.model, msgs, { signal: streaming.signal, onToken });
        else { // legacy paths are non-streaming
          const x = rt.via === 'companion'
            ? await companion.chat(store().get(LEGACY_TOKEN_KEY), rt.model, msgs)
            : await chat((u, i) => ctx.fetch(u, i), LEGACY_DIRECT_BASE, rt.model, msgs);
          onToken(x.text); r = { text: x.text, stopped: false, interrupted: false };
        }
        if (first) msgEl.textContent = r.stopped ? '(stopped before the first token)' : '(empty reply)';
        if (r.text) history.push({ role: 'assistant', content: r.text });
        const meta = document.createElement('small');
        const route = { gateway: 'the Aetherion gateway (127.0.0.1:8796)', companion: 'the legacy AIFT companion (127.0.0.1:8794)', direct: 'the legacy model server (127.0.0.1:8080)' }[rt.via];
        meta.textContent = `${r.stopped ? 'Stopped · ' : ''}${r.interrupted ? 'Interrupted (the stream ended before completion) · ' : ''}Generated locally${rt.model ? ` by ${rt.model}` : ''} via ${route}${rt.edition ? ` · ${EDITION_TEXT[rt.edition]}` : ''}`;
        if (r.interrupted) li.classList.add('ae-interrupted');
        li.append(meta);
      } catch (err) {
        li.remove(); say('sys', `The local model failed: ${err.message}. Switching to deterministic mode.`);
        if (err.code === 'unauthorized') store().remove(rt.via === 'gateway' ? TOKEN_KEY : LEGACY_TOKEN_KEY);
        show('unreachable', `Deterministic mode — the local model failed (${err.message}).`);
        showRuntime(err.code === 'unauthorized' ? 'not-paired' : 'error', err.message, rt.edition);
      } finally {
        li.classList.remove('ae-streaming'); streaming = null;
        $('.ae-send').hidden = false; $('.ae-stop').hidden = true;
      }
      attached = null; $('.ae-attach').hidden = true;
      return;
    }
    if (attached && /^(summari[sz]e|stats|describe)\b/i.test(q)) {
      const t = attached.text;
      say('ai', `No AI inference is running, so here are measured facts about ${attached.path}: ${t.split(/\n/).length} lines, ${(t.match(/\S+/g) || []).length} words, ${t.length} characters. First line: “${t.split(/\n/)[0].slice(0, 120)}”.`, 'Deterministic mode · no AI');
      return;
    }
    await preloadAll(os);
    const reply = deterministicReply(q, {
      apps: os.registry.apps,
      status: { byStatus: os.registry.byStatus, online: os.state.online, aetherion: os.state.aetherion, health: os.state.health },
      searchLibrary: (t) => searchLoaded(t).map((id) => os.library.documents.find((d) => d.id === id)),
    });
    const li = say('ai', reply.text, 'Deterministic mode · no AI');
    for (const a of reply.actions) {
      if (a.type === 'open') os.openApp(a.appId);
      if (a.type === 'doc') {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = `Read: ${a.title}`;
        b.addEventListener('click', () => os.openDoc(a.docId)); li.append(b);
      }
    }
  });
  say('sys', 'Aetherion never claims to have done something it did not do. Type “help” for what works right now.');
  // Probe automatically only if you granted permission earlier AND the browser
  // already allows loopback; otherwise wait for a click (no prompt on open).
  if (granted() && (await loopbackPermission()) !== 'prompt') await doProbe();
  else showRuntime('not-connected', granted() ? 'press Check again' : 'permission not granted'), show(granted() ? 'not-probed' : 'not-granted', granted()
    ? 'Deterministic mode — press Check again to connect (your browser will ask for loopback permission).'
    : 'Deterministic mode — not connected. Local inference needs your permission first (nothing has been sent to your device).');
}
