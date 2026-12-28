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
import { deterministicReply, loopbackPermission } from '../aetherion-core.mjs';
import { createGateway, validToken, GATEWAY_BASE, automationSummary } from '../gateway.mjs';
import { createMcpClient, chapterAttachment, revisionArgs, DEVELOP_SYSTEM_PROMPT } from '../mcp.mjs';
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
    <div class="ae-status" aria-live="polite"><span class="dot"></span><span class="ae-text"></span>
      <span class="ae-actions"><button type="button" class="ae-connect primary" hidden>Connect to Aetherion on this device…</button><button type="button" class="ae-probe" hidden>Check again</button><button type="button" class="ae-revoke" hidden>Disconnect &amp; revoke</button></span></div>
    <div class="ae-consent" hidden role="dialog" aria-label="Allow loopback connection">
      <p><strong>Allow this page to talk to Aetherion on your own device?</strong></p>
      <ul><li>Only your own device (loopback): the authenticated Aetherion gateway <code>${GATEWAY_BASE}</code> and nothing else. Nothing leaves your computer.</li><li>Checks the gateway's status; sends a prompt only when you press Send.</li><li>No API keys, no cloud AI. You can revoke this any time here or in Settings.</li><li>Your browser may also ask for <em>local network / loopback</em> permission — allow it for this site.</li></ul>
      <button type="button" class="ae-allow primary">Allow and connect</button> <button type="button" class="ae-cancel">Not now</button></div>
    <div class="ae-runtime" aria-live="polite"><span class="ae-chip" data-state="not-connected">Not connected</span><span class="ae-edition" hidden></span><span class="ae-rt-detail small muted"></span></div>
    <form class="ae-pair" hidden><p class="small">Aetherion is running on this device but this browser is not paired. Press <strong>Request code</strong>; the gateway shows a 6-digit code on your device (its terminal or notification). Type it here — only if you started this pairing yourself.</p>
      <button type="button" class="ae-pair-start">Request code</button>
      <label>Code <input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,8}" maxlength="8" size="9"></label>
      <button type="submit" class="primary">Pair</button>
</form>
    <details class="ae-os-status"><summary>Mysterion Zenith (local OS observation)</summary>
      <p class="small muted">Optional read-only observation of aggregate queue counts. Requires a paired browser and separate device-owner authorization. Does not start the model or execute tasks.</p>
      <button type="button" class="ae-os-check">Check local automation</button>
      <p class="ae-os-result small" role="status">Not checked in this session.</p></details>
    <details class="ae-mcp"><summary>Federation MCP — Booksmith</summary>
      <p class="small muted">The Federation's MCP interoperability layer. Sign in with an MCP account to call the Booksmith tools; the gateway re-proves your token on every call, the endpoint is same-origin, and nothing here publishes anything. Exports (PDF, DOCX, EPUB, Markdown) are verifiable jobs with your own illustrations embedded.</p>
      <p class="ae-mcp-status small" role="status">Not checked yet — open this section to test the endpoint.</p>
      <div class="ae-mcp-auth small" hidden>
        <label class="small" for="ae-mcp-user-${ctx.winId}">Username</label>
        <input id="ae-mcp-user-${ctx.winId}" class="ae-mcp-user" autocomplete="username" spellcheck="false">
        <label class="small" for="ae-mcp-pass-${ctx.winId}">Password</label>
        <input id="ae-mcp-pass-${ctx.winId}" class="ae-mcp-pass" type="password" autocomplete="current-password">
        <div class="small"><button type="button" class="ae-mcp-login primary">Sign in</button><button type="button" class="ae-mcp-register">Create account</button><button type="button" class="ae-mcp-signout" hidden>Sign out</button></div>
      </div>
      <div class="ae-mcp-tools small" hidden></div>
      <form class="ae-mcp-run" hidden>
        <label class="small" for="ae-mcp-tool-${ctx.winId}">Tool</label>
        <select id="ae-mcp-tool-${ctx.winId}" class="ae-mcp-tool"></select>
        <label class="small" for="ae-mcp-args-${ctx.winId}">Arguments (JSON)</label>
        <textarea id="ae-mcp-args-${ctx.winId}" class="ae-mcp-args" rows="2" spellcheck="false">{}</textarea>
        <button type="submit" class="primary ae-mcp-go">Run tool</button>
      </form>
      <div class="ae-mcp-out small" role="status"></div>
    </details>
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
  // Federation MCP (Booksmith): same-origin, bearer-token, honest states.
  const mcp = createMcpClient({ fetchImpl: (u, i) => ctx.fetch(u, i), storage: store() });
  let mcpServer = null;
  let mcpTools = [];
  const mcpShow = (state, reason = '') => {
    const s = state === 'blocked'
      ? `Blocked by the desktop — ${reason}`
      : state === 'unavailable'
        ? `Unavailable — ${reason}`
        : state === 'auth-required'
          ? `Sign in — ${reason}`
          : `Connected to ${mcpServer?.serverInfo?.name || 'aift-mcp-gateway'} · ${mcpTools.length} tools`;
    $('.ae-mcp-status').textContent = s;
    $('.ae-mcp-auth').hidden = state !== 'auth-required';
    $('.ae-mcp-tools').hidden = state !== 'ready';
    $('.ae-mcp-run').hidden = state !== 'ready';
    $('.ae-mcp-signout').hidden = state !== 'ready';
  };
  const mcpRenderTools = () => {
    $('.ae-mcp-tool').innerHTML = mcpTools.map((t) => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.title || t.name)}</option>`).join('');
  };
  const mcpOpen = async () => {
    try {
      const p = await mcp.probe();
      if (p.state === 'unavailable') { mcpShow('unavailable', p.reason); return; }
      if (p.state === 'auth-required') { mcpShow('auth-required', p.reason); return; }
      const opened = await mcp.open();
      mcpServer = opened.serverInfo; mcpTools = opened.tools;
      mcpRenderTools();
      mcpShow('ready');
    } catch (e) {
      if (e?.name === 'CapabilityError') mcpShow('blocked', e.message);
      else if (e?.name === 'AuthRequiredError') { mcp.clearToken(); mcpShow('auth-required', 'the stored token was rejected; sign in again'); }
      else mcpShow('unavailable', e.message);
    }
  };
  const rt = { state: 'not-connected', edition: null, model: null, via: null };
  let pairing = null; let poll = null; let streaming = null;
  const LABEL = { 'not-connected': 'Not connected', blocked: 'Blocked by browser', unreachable: 'Offline · nothing answered', offline: 'Offline · runtime not running',
    'not-paired': 'Not paired', live: 'Live · not accepted', ready: 'Ready', idle: 'Idle · model resting',
    loading: 'Loading model…', error: 'Error' };
  // States in which an authorized browser may send a message: the gateway
  // reloads and re-verifies an idle (unloaded) model on the next request.
  const USABLE = ['ready', 'idle'];
  function showRuntime(state, detail = '', edition = null) {
    rt.state = state; rt.edition = edition;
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
    if (!granted()) { show('not-granted', 'Deterministic mode — not connected. Local inference needs your permission first (nothing has been sent to your device).'); showRuntime('not-connected', 'permission not granted'); return; }
    // A browser denial is reported as the cause only if nothing answers
    // (a loopback page origin is not restricted, for example).
    const browserPerm = await loopbackPermission();
    text.textContent = `Looking for the Aetherion gateway at ${GATEWAY_BASE}…`;
    const token = store().get(TOKEN_KEY);
    const s = await gateway.status(validToken(token) ? token : null);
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
  let osCheckEpoch = 0; let revoking = false;
  $('.ae-os-check').addEventListener('click', async () => {
    const out = $('.ae-os-result');
    if (revoking) return;
    if (!granted()) { out.textContent = 'Connect and pair Aetherion first. No request sent.'; return; }
    const token = store().get(TOKEN_KEY);
    if (!validToken(token)) { out.textContent = 'Pair this browser first. No request sent.'; return; }
    const epoch = ++osCheckEpoch;
    $('.ae-os-check').disabled = true;
    out.textContent = 'Checking local operating system…';
    try {
      const snapshot = await gateway.automationStatus(token);
      if (epoch !== osCheckEpoch || !body.isConnected || !granted() || store().get(TOKEN_KEY) !== token) return;
      const checkedAt = new Date().toISOString();
      os.setState({ automationObservation: { snapshot, checkedAt } });
      out.textContent = automationSummary(snapshot) + ' · checked ' + new Date(checkedAt).toLocaleTimeString();
    } finally {
      $('.ae-os-check').disabled = revoking;
    }
  });
  $('.ae-eval-run').addEventListener('click', async () => {
    const out = $('.ae-eval-out'); out.textContent = 'Checking…';
    const r = await evaluateDevice(); out.textContent = JSON.stringify(r, null, 2); body.dataset.evalVerdict = r.verdict;
  });
  $('.ae-mcp-login').addEventListener('click', async () => {
    const u = $('.ae-mcp-user').value.trim(), p = $('.ae-mcp-pass').value;
    if (!u || !p) { say('sys', 'MCP sign-in needs a username and password.'); return; }
    try { await mcp.signIn(u, p); await mcpOpen(); say('sys', 'MCP account signed in.'); }
    catch (e) { say('sys', `MCP sign-in failed: ${e.message}`); }
  });
  $('.ae-mcp-register').addEventListener('click', async () => {
    const u = $('.ae-mcp-user').value.trim(), p = $('.ae-mcp-pass').value;
    if (!u || !p) { say('sys', 'Creating an MCP account needs a username and password.'); return; }
    try { await mcp.registerAndSignIn(u, p); await mcpOpen(); say('sys', `MCP account ${u} created and signed in.`); }
    catch (e) { say('sys', `MCP account creation failed: ${e.message}`); }
  });
  $('.ae-mcp-signout').addEventListener('click', async () => {
    try { await mcp.logout(); } catch { /* clear locally regardless */ }
    mcpServer = null; mcpTools = [];
    await mcpOpen();
    say('sys', 'MCP account signed out. The token was revoked at the gateway and cleared from this browser.');
  });
  $('.ae-mcp-run').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!mcpTools.length) return;
    const name = $('.ae-mcp-tool').value;
    let args = {};
    try {
      args = JSON.parse($('.ae-mcp-args').value || '{}');
      if (typeof args !== 'object' || args === null || Array.isArray(args)) throw new Error('arguments must be a JSON object');
    } catch (err) { say('sys', `MCP arguments are not a JSON object: ${err.message}`); return; }
    const li = say('ai', `Calling ${name}…`, 'Federation MCP');
    try {
      const r = await mcp.callTool(name, args);
      const body = r.structuredContent ?? r.text;
      const shown = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
      const msg = li.querySelector('.ae-msg');
      msg.textContent = r.isError ? `Tool returned an error: ${shown}` : shown;
      if (r.isError) msg.classList.add('ae-error');
      li.append(Object.assign(document.createElement('small'), { textContent: `MCP · ${mcpServer?.name || 'aift-mcp-gateway'} · ${name}${r.isError ? ' (isError)' : ''}` }));
      const chapter = name === 'booksmith.get_chapter' ? chapterAttachment(r) : null;
      if (chapter) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'ae-develop';
        b.textContent = 'Develop this chapter with Aetherion';
        b.addEventListener('click', () => {
          attached = chapter;
          const a = $('.ae-attach'); a.hidden = false;
          a.textContent = `Attached ${chapter.path}${chapter.booksmith.complete ? '' : ' (first 16000 characters only; a draft cannot be proposed as a revision)'}. `
            + (conn.state === 'reachable'
              ? 'It is sent only to your local Aetherion with your next message. A draft can then be proposed as a revision, which changes nothing until you accept it.'
              : 'Connect and pair Aetherion on this device to draft with it — there is no cloud AI fallback.');
          $('.ae-in').focus();
        });
        li.append(b);
      }
    } catch (err) {
      li.remove();
      if (err?.name === 'AuthRequiredError') { mcp.clearToken(); await mcpOpen(); say('sys', 'The MCP token was rejected; sign in again.'); }
      else say('sys', `MCP call failed: ${err.message}`);
    }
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
    revoking = true; osCheckEpoch++;
    $('.ae-os-check').disabled = true;
    os.setState({ automationObservation: null });
    $('.ae-os-result').textContent = 'Not checked in this session.';
    const tok = store().get(TOKEN_KEY);
    if (validToken(tok)) await gateway.unpair(tok);
    store().remove(TOKEN_KEY); store().remove(LEGACY_TOKEN_KEY); rt.model = null; rt.via = null;
    os.broker.revoke(app.id, PERM); history.length = 0;
    revoking = false; $('.ae-os-check').disabled = false;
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
      const develop = attached?.booksmith || null;
      const content = attached ? `${q}\n\n--- File ${attached.path} ---\n${attached.text}` : q;
      history.push({ role: 'user', content });
      const waking = rt.state === 'idle';
      const li = say('ai', waking ? 'Waking Aetherion — loading the model on your device…' : 'Thinking locally…'); li.classList.add('ae-streaming');
      if (waking) showRuntime('loading', 'reloading and re-verifying the model for your message', rt.edition);
      const msgEl = li.querySelector('.ae-msg');
      streaming = new AbortController();
      $('.ae-send').hidden = true; $('.ae-stop').hidden = false;
      let first = true;
      try {
        const system = 'You are Aetherion inside AIFT-OS. You cannot take actions; say so if asked.' + (develop ? ` ${DEVELOP_SYSTEM_PROMPT}` : '');
        const msgs = [{ role: 'system', content: system }, ...history.slice(-10)];
        const onToken = (t) => { if (first) { msgEl.textContent = ''; first = false; } msgEl.textContent += t; log.scrollTop = log.scrollHeight; };
        if (rt.via !== 'gateway') throw Object.assign(new Error('no authenticated gateway session'), { code: 'unauthorized' });
        const r = await gateway.chatStream(store().get(TOKEN_KEY), rt.model, msgs, { signal: streaming.signal, onToken });
        if (first) msgEl.textContent = r.stopped ? '(stopped before the first token)' : '(empty reply)';
        if (r.text) history.push({ role: 'assistant', content: r.text });
        const meta = document.createElement('small');
        const route = 'the Aetherion gateway (127.0.0.1:8796)';
        meta.textContent = `${r.stopped ? 'Stopped · ' : ''}${r.interrupted ? 'Interrupted (the stream ended before completion) · ' : ''}Generated locally${rt.model ? ` by ${rt.model}` : ''} via ${route}${rt.edition ? ` · ${EDITION_TEXT[rt.edition]}` : ''}`;
        if (r.interrupted) li.classList.add('ae-interrupted');
        li.append(meta);
        if (develop && r.text && !r.stopped && !r.interrupted) {
          const b = document.createElement('button'); b.type = 'button'; b.className = 'ae-propose';
          b.textContent = 'Propose as a revision in Booksmith';
          b.addEventListener('click', async () => {
            b.disabled = true;
            try {
              const out = await mcp.callTool('booksmith.propose_revision', revisionArgs(develop, r.text));
              const shown = JSON.stringify(out.structuredContent ?? out.text);
              say('sys', out.isError
                ? `Booksmith did not stage the proposal: ${shown}`
                : `Revision proposed for ${develop.bookSlug}/${develop.chapterSlug}. Nothing changed yet — review it (booksmith.review_revision), then accept or reject it. ${shown}`);
              if (out.isError) b.disabled = false;
            } catch (err) {
              b.disabled = err?.kind === 'refused';
              if (err?.name === 'AuthRequiredError') { mcp.clearToken(); await mcpOpen(); say('sys', 'The MCP token was rejected; sign in again, then propose.'); }
              else say('sys', `Not proposed: ${err.message}`);
            }
          });
          li.append(b);
        }
      } catch (err) {
        if (err.code === 'insufficient_resources') {
          // The gateway declined to reload; it is still idle and nothing is broken.
          li.remove(); history.pop();
          say('sys', `Aetherion could not wake: ${err.message}. Nothing was lost — send again when more memory is free.`);
          await doProbe();
          return;
        }
        li.remove(); say('sys', `The local model failed: ${err.message}. Switching to deterministic mode.`);
        if (err.code === 'unauthorized') store().remove(TOKEN_KEY);
        show('unreachable', `Deterministic mode — the local model failed (${err.message}).`);
        showRuntime(err.code === 'unauthorized' ? 'not-paired' : 'error', err.message, rt.edition);
      } finally {
        li.classList.remove('ae-streaming'); streaming = null;
        $('.ae-send').hidden = false; $('.ae-stop').hidden = true;
      }
      // After a reply from a woken model, re-read the real state (normally Ready).
      if (rt.state === 'loading') await doProbe();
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
  // Federation MCP (Booksmith): probe lazily when the section is first opened —
  // no request on load, so an unrouted endpoint never shows up as a page error.
  let mcpProbed = false;
  $('.ae-mcp').addEventListener('toggle', () => {
    if (!$('.ae-mcp').open || mcpProbed) return;
    mcpProbed = true;
    mcpOpen();
  });
}
