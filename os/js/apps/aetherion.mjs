// Aetherion panel: local inference only after you grant loopback access.
// Order: 1) the AIFT local companion daemon (127.0.0.1:8794, paired token,
// reports installed/initializing/ready truthfully); 2) a plain llama.cpp-
// compatible server on 127.0.0.1:8080 (legacy/direct). Otherwise a clearly labelled
// deterministic mode. No external AI provider, no keys, nothing on page load.
import { probe, chat, deterministicReply, loopbackPermission, AETHERION_BASE } from '../aetherion-core.mjs';
import { createCompanion, validToken, COMPANION_BASE } from '../companion.mjs';
import { evaluateDevice } from '../webgpu-eval.mjs';
import { escapeHtml } from '../markdown.mjs';
import { preloadAll, searchLoaded } from './library.mjs';

const PERM = 'network.loopback-ai';

export async function mount(body, ctx) {
  const { os, app } = ctx;
  body.classList.add('ae');
  body.innerHTML = `
    <div class="ae-status" aria-live="polite"><span class="dot"></span><span class="ae-text"></span>
      <span class="ae-actions"><button type="button" class="ae-connect primary" hidden>Connect to local Aetherion…</button><button type="button" class="ae-probe" hidden>Probe again</button><button type="button" class="ae-revoke" hidden>Disconnect &amp; revoke</button></span></div>
    <div class="ae-consent" hidden role="dialog" aria-label="Allow loopback connection">
      <p><strong>Allow this page to talk to a model server on your own device?</strong></p>
      <ul><li>Only <code>${COMPANION_BASE}</code> (AIFT companion) and <code>${AETHERION_BASE}</code> (model server) — loopback, never leaves your computer.</li><li>Checks status endpoints; sends a prompt only when you press Send.</li><li>No API keys, no cloud AI. You can revoke this any time here or in Settings.</li><li>Your browser may also ask for <em>local network / loopback</em> permission — allow it for this site.</li></ul>
      <button type="button" class="ae-allow primary">Allow and connect</button> <button type="button" class="ae-cancel">Not now</button></div>
    <div class="ae-runtime" aria-live="polite"><span class="ae-chip" data-state="not-connected">Not connected</span><span class="ae-rt-detail small muted"></span><progress class="ae-progress" max="1" hidden></progress></div>
    <form class="ae-pair" hidden><p class="small">The AIFT companion on this device is running but this browser is not paired. Press <strong>Request code</strong>; the companion shows a code on your device (terminal or notification). Type it here. Or paste a token the companion printed.</p>
      <button type="button" class="ae-pair-start">Request code</button>
      <label>Code <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,8}" size="9"></label>
      <button type="submit" class="primary">Pair</button>
      <details><summary>Paste a token instead</summary><label class="sr-only" for="ae-tok-${ctx.winId}">Companion token</label><input id="ae-tok-${ctx.winId}" name="token" type="password" autocomplete="off" size="30"> <button type="button" class="ae-token-save">Use token</button></details></form>
    <details class="ae-eval"><summary>In-browser inference check (WebGPU / WASM) — evaluation only</summary><p class="small muted">Detects what this device supports. No model is downloaded or run. See the plan in docs/aift-os/in-browser-inference.md.</p><button type="button" class="ae-eval-run">Check this device</button><pre class="ae-eval-out small"></pre></details>
    <ol class="ae-log" aria-label="Conversation" aria-live="polite"></ol>
    <div class="ae-attach small" hidden></div>
    <form class="ae-form"><label class="sr-only" for="ae-in-${ctx.winId}">Message</label><input id="ae-in-${ctx.winId}" class="ae-in" autocomplete="off" placeholder="Type “help”"><button type="submit" class="primary">Send</button></form>`;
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
  // ---- runtime status (truthful: only what the companion or server reports)
  const companion = createCompanion((u, i) => ctx.fetch(u, i));
  const store = () => ctx.storage; // namespaced localStorage via the broker
  let rt = { via: null, state: 'not-connected' };
  let pairing = null; let poll = null;
  const LABEL = { 'not-connected': 'Not connected', blocked: 'Blocked by browser', offline: 'Offline', 'not-paired': 'Companion found · not paired',
    unauthorized: 'Companion · token rejected', 'not-installed': 'Not installed', installing: 'Installing', initializing: 'Initializing', ready: 'Ready', stopped: 'Stopped', error: 'Error' };
  function showRuntime(state, detail = '', progress = null) {
    rt.state = state;
    const chip = $('.ae-chip'); chip.dataset.state = state;
    chip.textContent = LABEL[state] + (state === 'installing' && progress != null ? ` ${Math.round(progress * 100)}%` : '') + (state === 'ready' ? (rt.via === 'companion' ? ' · companion' : ' · direct server') : '');
    $('.ae-rt-detail').textContent = detail;
    const bar = $('.ae-progress'); bar.hidden = progress == null; if (progress != null) bar.value = progress;
    $('.ae-pair').hidden = !(state === 'not-paired' || state === 'unauthorized');
    body.dataset.runtime = state;
    os.setState({ aetherion: state === 'ready' ? 'reachable' : state, aetherionDetail: detail });
    clearTimeout(poll);
    if (['installing', 'initializing'].includes(state) && body.isConnected) poll = setTimeout(doProbe, 3000);
  }
  async function doProbe() {
    if (!body.isConnected) return;
    if (!granted()) { show('not-granted', 'Deterministic mode — not connected. Local inference needs your permission first (nothing has been sent to your device).'); showRuntime('not-connected', 'permission not granted'); return; }
    // Chrome reports the loopback permission; a denial is only reported as the cause
    // if nothing answers (a loopback page origin is not restricted, for example).
    const browserPerm = await loopbackPermission();
    text.textContent = `Looking for the AIFT companion at ${COMPANION_BASE}…`;
    const hello = await companion.discover();
    if (hello.present) {
      rt.via = 'companion';
      const token = store().get('companionToken');
      if (!validToken(token)) { show('not-paired', `AIFT companion ${hello.version} found on this device. Pair this browser to use it. Deterministic mode until then.`); showRuntime('not-paired', `${hello.name} ${hello.version}`); return; }
      const s = await companion.status(token);
      if (s.state === 'unauthorized') { store().remove('companionToken'); show('not-paired', 'The companion rejected the saved token. Pair again. Deterministic mode until then.'); showRuntime('unauthorized', s.reason); return; }
      const detail = [s.runtime?.name && `${s.runtime.name} ${s.runtime.version}`, s.model?.id && `model ${s.model.id}${s.model.verified ? ' (sha256 verified)' : ''}`, s.reason].filter(Boolean).join(' · ');
      rt.model = s.model?.id || null;
      showRuntime(s.state, detail, s.state === 'installing' ? s.progress : null);
      if (s.state === 'ready') { conn = { state: 'reachable', models: rt.model ? [rt.model] : [] }; show('reachable', `Connected to the AIFT companion${rt.model ? ` · model ${rt.model}` : ''}. Replies are generated on your device.`); }
      else show('unreachable', `Deterministic mode — the companion reports “${LABEL[s.state] || s.state}”${s.reason ? `: ${s.reason}` : ''}. No AI inference is running yet.`);
      return;
    }
    // Legacy/direct: a llama.cpp-compatible server on 127.0.0.1:8080.
    text.textContent = `No companion (${hello.reason}). Probing ${AETHERION_BASE}…`;
    conn = await probe((u, i) => ctx.fetch(u, i), AETHERION_BASE);
    if (conn.state === 'reachable') {
      rt.via = 'direct';
      showRuntime('ready', `direct llama.cpp-compatible server${conn.models[0] ? ` · model ${conn.models[0]}` : ''} (no companion, no provisioning status)`);
      show('reachable', `Connected to a local model server at ${AETHERION_BASE}${conn.models.length ? ` · model ${conn.models[0]}` : ''}. Replies are generated on your device.`);
    } else if (browserPerm === 'denied') {
      rt.via = null;
      show('blocked', 'Deterministic mode — your browser blocks this site from reaching loopback. Re-enable “Local network / Loopback” for this site in the browser\'s site settings, then press Probe again.');
      showRuntime('blocked', 'browser loopback permission denied');
    } else {
      rt.via = null;
      showRuntime('offline', `no companion at ${COMPANION_BASE} and no server at ${AETHERION_BASE}`);
      show('unreachable', `Deterministic mode — nothing answered on this device (${conn.reason}). No AI inference is running; replies come only from the registry, system state and the pinned library.`);
    }
  }
  $('.ae-pair-start').addEventListener('click', async () => {
    try { pairing = await companion.startPairing(); say('sys', 'Pairing requested. Look for the code on your device (companion terminal or notification) and type it here.'); }
    catch (e) { say('sys', `Pairing could not start: ${e.message}`); }
  });
  $('.ae-pair').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pairing) { say('sys', 'Press “Request code” first.'); return; }
    try {
      const r = await companion.confirmPairing(pairing.pairingId, e.target.code.value.trim());
      store().set('companionToken', r.token); pairing = null; e.target.code.value = '';
      say('sys', `Paired.${r.expiresAt ? ` Token expires ${new Date(r.expiresAt).toLocaleString()}.` : ''} Revoke any time with “Disconnect & revoke”.`);
      await doProbe();
    } catch (err) { say('sys', `Pairing failed: ${err.message}`); }
  });
  $('.ae-token-save').addEventListener('click', async () => {
    const inp = body.querySelector('[name="token"]'); const tok = inp.value.trim(); inp.value = '';
    if (!validToken(tok)) { say('sys', 'That does not look like a companion token (32+ URL-safe characters).'); return; }
    store().set('companionToken', tok); say('sys', 'Token saved in this browser only.'); await doProbe();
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
    const tok = ctx.storage.get('companionToken');
    if (validToken(tok)) await companion.unpair(tok);
    ctx.storage.remove('companionToken');
    os.broker.revoke(app.id, PERM); history.length = 0;
    say('sys', 'Permission revoked. No further requests will be sent to your device.');
    doProbe();
  });
  ctx.subscribe('file.drop', (m) => {
    if (!m || typeof m.path !== 'string' || typeof m.text !== 'string') return;
    attached = { path: m.path, text: m.text.slice(0, 16000) };
    const a = $('.ae-attach'); a.hidden = false;
    a.textContent = `Attached ${m.path} (${m.text.length} characters${m.text.length > 16000 ? ', first 16000 used' : ''}). It stays on this device${conn.state === 'reachable' ? ' and is sent only to your local model with your next message' : ''}.`;
    say('sys', `File received from Files: ${m.path}.`);
  });
  $('.ae-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('.ae-in');
    const q = input.value.trim(); if (!q) return;
    input.value = '';
    say('user', q);
    if (conn.state === 'reachable' && granted()) {
      const content = attached ? `${q}\n\n--- File ${attached.path} ---\n${attached.text}` : q;
      history.push({ role: 'user', content });
      const pending = say('ai', 'Thinking locally…');
      try {
        const msgs = [{ role: 'system', content: 'You are Aetherion inside AIFT-OS. You cannot take actions; say so if asked.' }, ...history.slice(-10)];
        const r = rt.via === 'companion'
          ? await companion.chat(ctx.storage.get('companionToken'), conn.models[0], msgs)
          : await chat((u, i) => ctx.fetch(u, i), AETHERION_BASE, conn.models[0], msgs);
        history.push({ role: 'assistant', content: r.text });
        pending.remove(); say('ai', r.text, `Generated locally by ${r.model} via ${rt.via === 'companion' ? 'the AIFT companion (127.0.0.1:8794)' : '127.0.0.1:8080'}`);
      } catch (err) {
        pending.remove(); say('sys', `The local model failed: ${err.message}. Switching to deterministic mode.`);
        show('unreachable', `Deterministic mode — the local model failed (${err.message}).`); showRuntime('error', err.message);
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
  else showRuntime('not-connected', granted() ? 'press Probe again' : 'permission not granted'), show(granted() ? 'not-probed' : 'not-granted', granted()
    ? 'Deterministic mode — press Probe again to connect (your browser will ask for loopback permission).'
    : 'Deterministic mode — not connected. Local inference needs your permission first (nothing has been sent to your device).');
}
