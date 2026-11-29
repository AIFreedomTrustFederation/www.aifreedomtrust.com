// Aetherion panel: local inference when a loopback server answers, otherwise a
// clearly labelled deterministic mode. No external AI provider, no keys.
import { probe, chat, deterministicReply, AETHERION_BASE } from '../aetherion-core.mjs';
import { escapeHtml } from '../markdown.mjs';
import { preloadAll, searchLoaded } from './library.mjs';

export async function mount(body, ctx) {
  const { os } = ctx;
  body.classList.add('ae');
  body.innerHTML = `
    <div class="ae-status" aria-live="polite"><span class="dot"></span><span class="ae-text">Probing ${AETHERION_BASE}…</span><button type="button" class="ae-probe">Probe again</button></div>
    <ol class="ae-log" aria-label="Conversation" aria-live="polite"></ol>
    <form class="ae-form"><label class="sr-only" for="ae-in-${ctx.winId}">Message</label><input id="ae-in-${ctx.winId}" class="ae-in" autocomplete="off" placeholder="Type “help”"><button type="submit" class="primary">Send</button></form>`;
  const log = body.querySelector('.ae-log');
  const text = body.querySelector('.ae-text');
  const statusEl = body.querySelector('.ae-status');
  let conn = { state: 'unreachable' };
  const history = [];
  const say = (who, msg, meta = '') => {
    const li = document.createElement('li'); li.className = `ae-${who}`;
    li.innerHTML = `<div class="ae-msg">${escapeHtml(msg).replace(/\n/g, '<br>')}</div>${meta ? `<small>${escapeHtml(meta)}</small>` : ''}`;
    log.append(li); log.scrollTop = log.scrollHeight; return li;
  };
  async function doProbe() {
    text.textContent = `Probing ${AETHERION_BASE}…`;
    conn = await probe(fetch, AETHERION_BASE);
    statusEl.classList.toggle('ok', conn.state === 'reachable');
    statusEl.classList.toggle('bad', conn.state !== 'reachable');
    if (conn.state === 'reachable') {
      text.textContent = `Connected to local Aetherion at ${AETHERION_BASE}${conn.models.length ? ` · model ${conn.models[0]}` : ''}. Replies are generated on your device.`;
      os.setState({ aetherion: 'reachable', aetherionDetail: conn.models[0] || 'model unnamed' });
    } else {
      text.textContent = `Deterministic mode — no local Aetherion answered (${conn.reason}). No AI inference is running; replies come only from the registry, system state and the pinned library.`;
      os.setState({ aetherion: 'unreachable', aetherionDetail: conn.reason });
    }
    body.dataset.mode = conn.state === 'reachable' ? 'local-inference' : 'deterministic';
  }
  body.querySelector('.ae-probe').addEventListener('click', doProbe);
  body.querySelector('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = body.querySelector('.ae-in');
    const q = input.value.trim(); if (!q) return;
    input.value = '';
    say('user', q);
    if (conn.state === 'reachable') {
      history.push({ role: 'user', content: q });
      const pending = say('ai', 'Thinking locally…');
      try {
        const r = await chat(fetch, AETHERION_BASE, conn.models[0], [{ role: 'system', content: 'You are Aetherion inside AIFT-OS. You cannot take actions; say so if asked.' }, ...history.slice(-10)]);
        history.push({ role: 'assistant', content: r.text });
        pending.remove(); say('ai', r.text, `Generated locally by ${r.model} at 127.0.0.1:8080`);
      } catch (err) {
        pending.remove(); say('sys', `The local model failed: ${err.message}. Switching to deterministic mode.`);
        conn = { state: 'unreachable', reason: err.message }; os.setState({ aetherion: 'unreachable', aetherionDetail: err.message });
      }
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
  await doProbe();
}
