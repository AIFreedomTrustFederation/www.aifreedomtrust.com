// Aetherion panel: local inference only after you grant loopback access, and
// ONLY through the AIFT-Runtime Aetherion gateway on 127.0.0.1:8796
// (aetherion-gateway/1: device-confirmed pairing code → origin-bound, revocable
// bearer token, ready/live/offline, edition, streaming with Stop).
// There is no other local inference path: the former direct fallbacks to the
// legacy companion and the legacy model server were removed (owner direction
// t44u); the CSP and the broker also refuse them. Those services keep running on
// the device untouched. Otherwise a clearly labelled deterministic mode. No
// external AI provider, no keys, nothing on page load. The gateway's own
// key-protected model server is never called.
import { runtimePhase, generationPhase } from '../spectral.mjs';
import { createSessionContext } from '../session-context.mjs';
import { deterministicReply, loopbackPermission } from '../aetherion-core.mjs';
import { isFederationStatus, formatEvidence, snapshotStatus } from '../federation-evidence.mjs';
import { createGateway, validToken, GATEWAY_BASE } from '../gateway.mjs';
import { evaluateDevice } from '../webgpu-eval.mjs';
import { escapeHtml } from '../markdown.mjs';
import { preloadAll, searchLoaded } from './library.mjs';

const PERM = 'network.loopback-ai';
const TOKEN_KEY = 'gatewayToken';
const LEGACY_TOKEN_KEY = 'companionToken'; // removed client path: a leftover token is only deleted locally, never sent
const EDITION_TEXT = {
  community: 'Community edition',
  research: 'Research edition · non-commercial research/evaluation only',
  genesis: 'Genesis edition',
};

export async function mount(body, ctx) {
  const { os, app } = ctx;
  body.classList.add('ae');
  body.innerHTML = `
    <div class="ae-spectral" aria-hidden="true"></div>
    <div class="ae-status" aria-live="polite"><span class="dot"></span><span class="ae-text"></span>
      <span class="ae-actions"><button type="button" class="ae-connect primary" hidden>Connect to Aetherion on this device…</button><button type="button" class="ae-probe" hidden>Check again</button><button type="button" class="ae-revoke" hidden>Disconnect &amp; revoke</button></span></div>
    <div class="ae-consent" hidden role="dialog" aria-label="Allow loopback connection">
      <p><strong>Allow this page to talk to Aetherion on your own device?</strong></p>
      <ul><li>Only your own device (loopback): the authenticated Aetherion gateway <code>${GATEWAY_BASE}</code> and nothing else. Nothing leaves your computer.</li><li>Checks the gateway's status; sends a prompt only when you press Send.</li><li>No API keys, no cloud AI. You can revoke this any time here or in Settings.</li><li>Your browser may also ask for <em>local network / loopback</em> permission — allow it for this site.</li></ul>
      <button type="button" class="ae-allow primary">Allow and connect</button> <button type="button" class="ae-cancel">Not now</button></div>
    <div class="ae-runtime" aria-live="polite"><span class="ae-chip" data-state="not-connected">Not connected</span><span class="ae-phase small" data-phase="blackshift">Blackshift · Origin</span><span class="ae-edition" hidden></span><span class="ae-rt-detail small muted"></span></div>
    <form class="ae-pair" hidden><p class="small">Aetherion is running on this device but this browser is not paired. Press <strong>Request code</strong>; the gateway shows a 6-digit code on your device (its terminal or notification). Type it here — only if you started this pairing yourself.</p>
      <button type="button" class="ae-pair-start">Request code</button>
      <label>Code <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,8}" maxlength="8" size="9"></label>
      <button type="submit" class="primary">Pair</button>
</form>
    <details class="ae-eval"><summary>In-browser inference check (WebGPU / WASM) — evaluation only</summary><p class="small muted">Detects what this device supports. No model is downloaded or run. See the plan in docs/aift-os/in-browser-inference.md.</p><button type="button" class="ae-eval-run">Check this device</button><pre class="ae-eval-out small"></pre></details>
    <div class="ae-context"><label><input type="checkbox" class="ae-context-toggle"> Use previous messages in this session</label><button type="button" class="ae-clear">New conversation</button><span class="ae-context-info small muted" aria-live="polite">Context off · no saved history</span></div>
    <ol class="ae-log" aria-label="Conversation" aria-live="polite"></ol>
    <div class="ae-attach small" hidden></div>
    <form class="ae-form"><label class="sr-only" for="ae-in-${ctx.winId}">Message</label><input id="ae-in-${ctx.winId}" class="ae-in" autocomplete="off" placeholder="Type “help”"><button type="submit" class="primary ae-send">Send</button><button type="button" class="ae-stop" hidden>Stop</button></form>`;
  const $ = (s) => body.querySelector(s);
  const log = $('.ae-log');
  const text = $('.ae-text');
  const statusEl = $('.ae-status');
  let conn = { state: 'not-granted' };
  let attached = null; // {path, text}
  const history = createSessionContext();
  let revoking = false;
  let viewEpoch = 0;
  let contextGrant = null, contextToken = null;
  function contextStatus(detail = '') {
    $('.ae-context-toggle').checked = history.enabled;
    $('.ae-context-info').textContent = detail || (history.enabled ? 'Session only · ' + history.size + ' complete exchanges retained' : 'Context off · no saved history');
  }
  function resetContext() { history.reset(); contextGrant = null; contextToken = null; contextStatus(); }
  function grantStamp() { return os.broker.grants()?.[app.id]?.[PERM] ?? null; }
  $('.ae-context-toggle').addEventListener('change', (e) => {
    if (e.target.checked) {
      contextGrant = grantStamp(); contextToken = store().get(TOKEN_KEY);
    }
    history.setEnabled(e.target.checked); contextStatus();
  });
  $('.ae-clear').addEventListener('click', () => {
    viewEpoch++;
    streaming?.abort(); history.clear(); attached = null;
    $('.ae-attach').hidden = true; $('.ae-in').value = ''; log.replaceChildren();
    contextStatus(); showPhase(runtimePhase(rt.state)); $('.ae-in').focus();
  });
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
  const rt = { state: 'not-connected', edition: null, model: null, via: null };
  let pairing = null; let poll = null; let streaming = null;
  const LABEL = { 'not-connected': 'Not connected', blocked: 'Blocked by browser', unreachable: 'Offline · nothing answered', offline: 'Offline · runtime not running',
    'not-paired': 'Not paired', live: 'Live · not accepted', ready: 'Ready', idle: 'Idle · model resting',
    loading: 'Loading model…', error: 'Error' };
  // States in which an authorized browser may send a message: the gateway
  // reloads and re-verifies an idle (unloaded) model on the next request.
  const USABLE = ['ready', 'idle'];
  function showPhase(phase) {
    const el = $('.ae-phase');
    el.dataset.phase = phase.id;
    el.textContent = phase.name + ' · ' + phase.movement;
  }
  function showRuntime(state, detail = '', edition = null) {
    rt.state = state; rt.edition = edition;
    showPhase(runtimePhase(state));
    const chip = $('.ae-chip'); chip.dataset.state = state; chip.dataset.via = rt.via || '';
    chip.textContent = LABEL[state] || state;
    const ed = $('.ae-edition'); ed.hidden = !edition; ed.dataset.edition = edition || ''; ed.textContent = edition ? EDITION_TEXT[edition] : '';
    $('.ae-rt-detail').textContent = detail;
    $('.ae-pair').hidden = state !== 'not-paired';
    body.dataset.runtime = state;
    os.setState({ aetherion: USABLE.includes(state) || state === 'loading' ? 'reachable' : state, aetherionDetail: detail });
    clearTimeout(poll);
    // While the gateway answers but the runtime is not ready, re-check every 5 s (only while open).
    if (['offline', 'live'].includes(state) && body.isConnected && granted()) poll = setTimeout(doProbe, 5000);
    // While usable, re-check gently so Ready ↔ Idle transitions made by the gateway's
    // idle-unload stay truthful. /status never loads the model.
    else if (USABLE.includes(state) && body.isConnected && granted()) poll = setTimeout(() => { if (!streaming) doProbe(); }, 30000);
  }
  async function doProbe() {
    if (!body.isConnected) return;
    if (!granted()) { resetContext(); show('not-granted', 'Deterministic mode — not connected. Local inference needs your permission first (nothing has been sent to your device).'); showRuntime('not-connected', 'permission not granted'); return; }
    // A browser denial is reported as the cause only if nothing answers
    // (a loopback page origin is not restricted, for example).
    const probeEpoch = viewEpoch;
    const browserPerm = await loopbackPermission();
    if (revoking || !granted() || !body.isConnected || probeEpoch !== viewEpoch) return;
    text.textContent = `Looking for the Aetherion gateway at ${GATEWAY_BASE}…`;
    const token = store().get(TOKEN_KEY);
    const s = await gateway.status(validToken(token) ? token : null);
    if (revoking || !granted() || !body.isConnected || probeEpoch !== viewEpoch || store().get(TOKEN_KEY) !== token) return;
    if (s.state === 'unreachable' || s.state === 'not-permitted') {
      rt.via = null;
      if (browserPerm === 'denied') {
        show('blocked', 'Deterministic mode — your browser blocks this site from reaching loopback. Re-enable “Local network / Loopback” for this site in the browser\'s site settings, then press Check again.');
        showRuntime('blocked', 'browser loopback permission denied');
      } else {
        show('unreachable', `Deterministic mode — nothing answered on this device (gateway ${GATEWAY_BASE}: ${s.reason}). No AI inference is running; replies come only from the registry, system state and the pinned library.`);
        showRuntime('unreachable', s.reason);
      }
      return;
    }
    rt.via = 'gateway';
    if (s.state === 'error') { show('unreachable', `Deterministic mode — the gateway answered something unexpected (${s.reason}).`); showRuntime('error', s.reason); return; }
    const ver = `aetherion-gateway ${s.version}`.trim();
    if (!s.authorized) {
      resetContext();
      if (validToken(token)) { store().remove(TOKEN_KEY); say('sys', 'The gateway no longer accepts this browser\'s token (expired or revoked). Pair again.'); }
      show('unreachable', `Aetherion gateway found (runtime ${s.state}). Pair this browser to use it. Deterministic mode until then.`);
      showRuntime('not-paired', `${ver} · runtime ${s.state}${s.state !== 'ready' ? ` — ${s.reason}` : ''}`, s.edition);
      return;
    }
    if (s.state === 'ready') {
      if (!rt.model) { try { rt.model = (await gateway.models(token))[0] || null; } catch { rt.model = null; } }
      if (revoking || !granted() || !body.isConnected || probeEpoch !== viewEpoch || store().get(TOKEN_KEY) !== token) return;
      conn = { state: 'reachable' };
      showRuntime('ready', `${ver}${rt.model ? ` · model ${rt.model}` : ''} · model verified and self-test passed`, s.edition);
      show('reachable', `Connected to Aetherion on this device${rt.model ? ` · ${rt.model}` : ''}. Replies are generated locally and stream in; press Stop to end one.`);
      return;
    }
    if (s.state === 'idle') {
      // Do not call /v1/models here: any model request would wake the runtime.
      conn = { state: 'reachable' };
      showRuntime('idle', `${ver}${rt.model ? ` · model ${rt.model}` : ''} · ${s.reason}`, s.edition);
      show('reachable', `Connected to Aetherion on this device. The model is resting to save memory; your next message wakes it (the first reply takes a little longer).`);
      return;
    }
    showRuntime(s.state, `${ver} · ${s.reason}`, s.edition);
    show('unreachable', `Deterministic mode — the gateway reports “${LABEL[s.state]}”: ${s.reason}. No AI inference is used until it reports Ready.`);
  }
  $('.ae-pair-start').addEventListener('click', async () => {
    try { pairing = await gateway.startPairing(); say('sys', `Pairing requested. Look for the 6-digit code on your device (gateway terminal or notification) and type it here within ${Math.round(pairing.expiresIn / 60) || 2} minutes.`); }
    catch (e) { say('sys', `Pairing could not start: ${e.message}`); }
  });
  $('.ae-pair').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pairing) { say('sys', 'Press “Request code” first.'); return; }
    try {
      const r = await gateway.completePairing(pairing.pairingId, e.target.code.value.trim());
      store().set(TOKEN_KEY, r.token); pairing = null; e.target.code.value = '';
      say('sys', `Paired${r.expiresIn ? ` for ${Math.round(r.expiresIn / 86400)} days` : ''}. The token stays in this browser. Revoke any time with “Disconnect & revoke”.`);
      await doProbe();
    } catch (err) { say('sys', `Pairing failed: ${err.message}`); }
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
    if (revoking) return;
    revoking = true; viewEpoch++; resetContext(); streaming?.abort();
    attached = null; $('.ae-attach').hidden = true;
    const tok = store().get(TOKEN_KEY);
    if (validToken(tok)) await gateway.unpair(tok);
    store().remove(TOKEN_KEY); store().remove(LEGACY_TOKEN_KEY); rt.model = null; rt.via = null;
    os.broker.revoke(app.id, PERM); revoking = false;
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
    if (streaming || revoking) return;
    const input = $('.ae-in');
    const q = input.value.trim(); if (!q) return;
    const requestEpoch = viewEpoch;
    if (history.enabled && (contextGrant !== grantStamp() || contextToken !== store().get(TOKEN_KEY))) resetContext();
    input.value = '';
    say('user', q);
    if (!attached && isFederationStatus(q)) {
      const token = store().get(TOKEN_KEY);
      if (granted() && validToken(token)) {
        const ctl = new AbortController();
        streaming = ctl;
        $('.ae-send').hidden = true; $('.ae-stop').hidden = false;
        const timer = setTimeout(() => ctl.abort(), 25000);
        say('sys', 'Checking public GitHub repository evidence via your paired local gateway. No prompt or credentials are sent to GitHub.');
        try {
          const r = await ctx.fetch(GATEWAY_BASE + '/aetherion/v1/federation/status', {
            headers: { authorization: 'Bearer ' + token }, cache: 'no-store', signal: ctl.signal });
          if (!r.ok) throw new Error('Gateway evidence HTTP ' + r.status);
          const report = formatEvidence(await r.json());
          if (!ctl.signal.aborted && granted() && viewEpoch === requestEpoch && !revoking) say('ai', report, 'Read-only GitHub evidence · no model inference');
        } catch {
          if (!ctl.signal.aborted && granted() && viewEpoch === requestEpoch && !revoking) say('ai', snapshotStatus(os.registry, os.state), 'Live evidence unavailable · no AI');
        } finally {
          clearTimeout(timer); streaming = null;
          $('.ae-send').hidden = false; $('.ae-stop').hidden = true;
          if (ctl.signal.aborted && viewEpoch === requestEpoch && !revoking) say('sys', 'Evidence request stopped or timed out; no live report returned.');
        }
      } else say('ai', snapshotStatus(os.registry, os.state), 'Bundled snapshot · no AI');
      return;
    }
    if (conn.state === 'reachable' && granted()) {
      const content = attached ? `${q}\n\n--- File ${attached.path} ---\n${attached.text}` : q;
      const plan = history.plan(content, { attachment: Boolean(attached) });
      attached = null; $('.ae-attach').hidden = true;
      const requestToken = store().get(TOKEN_KEY);
      const requestGrant = grantStamp();
      const current = () => body.isConnected && !revoking && granted() && viewEpoch === requestEpoch && grantStamp() === requestGrant && store().get(TOKEN_KEY) === requestToken;
      const waking = rt.state === 'idle';
      const li = say('ai', waking ? 'Waking Aetherion — loading the model on your device…' : 'Thinking locally…'); li.classList.add('ae-streaming');
      if (waking) showRuntime('loading', 'reloading and re-verifying the model for your message', rt.edition);
      const msgEl = li.querySelector('.ae-msg');
      streaming = new AbortController();
      $('.ae-send').hidden = true; $('.ae-stop').hidden = false;
      let first = true;
      try {
        const msgs = [{ role: 'system', content: 'You are Aetherion inside AIFT-OS. You cannot take actions; say so if asked.' }, ...plan.messages];
        const onToken = (t) => {
          if (!current()) return;
          const phase = generationPhase(Boolean(t), streaming?.signal.aborted ?? true, granted());
          if (phase) showPhase(phase);
          if (first) { msgEl.textContent = ''; first = false; }
          msgEl.textContent += t; log.scrollTop = log.scrollHeight;
        };
        if (rt.via !== 'gateway') throw Object.assign(new Error('no authenticated gateway session'), { code: 'unauthorized' });
        const r = await gateway.chatStream(requestToken, rt.model, msgs, { signal: streaming.signal, onToken });
        if (!current()) { li.remove(); return; }
        if (first) msgEl.textContent = r.stopped ? '(stopped before the first token)' : '(empty reply)';
        history.record(plan, content, r, current());
        contextStatus('Previous complete exchanges included: ' + plan.included + (history.enabled ? ' · session only' : ' · context off'));
        const meta = document.createElement('small');
        const route = 'the Aetherion gateway (127.0.0.1:8796)';
        meta.textContent = `${r.stopped ? 'Stopped · ' : ''}${r.interrupted ? 'Interrupted (the stream ended before completion) · ' : ''}Generated locally${rt.model ? ` by ${rt.model}` : ''} via ${route}${rt.edition ? ` · ${EDITION_TEXT[rt.edition]}` : ''}`;
        if (r.interrupted) li.classList.add('ae-interrupted');
        li.append(meta);
      } catch (err) {
        if (!current()) { li.remove(); return; }
        history.record(plan, content, null, current()); contextStatus();
        if (err.code === 'insufficient_resources') {
          // The gateway declined to reload; it is still idle and nothing is broken.
          li.remove();
          say('sys', `Aetherion could not wake: ${err.message}. Nothing was lost — send again when more memory is free.`);
          await doProbe();
          return;
        }
        li.remove(); say('sys', `The local model failed: ${err.message}. Switching to deterministic mode.`);
        if (err.code === 'unauthorized') { store().remove(TOKEN_KEY); resetContext(); }
        show('unreachable', `Deterministic mode — the local model failed (${err.message}).`);
        showRuntime(err.code === 'unauthorized' ? 'not-paired' : 'error', err.message, rt.edition);
      } finally {
        li.classList.remove('ae-streaming'); streaming = null;
        if (viewEpoch === requestEpoch && !revoking) showPhase(runtimePhase(rt.state));
        $('.ae-send').hidden = false; $('.ae-stop').hidden = true;
      }
      // After a reply from a woken model, re-read the real state (normally Ready).
      if (body.isConnected && !revoking && granted() && rt.state === 'loading') await doProbe();
      return;
    }
    if (attached && /^(summari[sz]e|stats|describe)\b/i.test(q)) {
      const t = attached.text;
      say('ai', `No AI inference is running, so here are measured facts about ${attached.path}: ${t.split(/\n/).length} lines, ${(t.match(/\S+/g) || []).length} words, ${t.length} characters. First line: “${t.split(/\n/)[0].slice(0, 120)}”.`, 'Deterministic mode · no AI');
      return;
    }
    await preloadAll(os);
    if (viewEpoch !== requestEpoch || !body.isConnected) return;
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
