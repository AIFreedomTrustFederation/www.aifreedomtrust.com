// System Status: only values the browser can actually measure.
import { escapeHtml } from '../markdown.mjs';
import { STATUS_TEXT } from '../registry.mjs';
import { automationSummary } from '../gateway.mjs';

export function mount(body, ctx) {
  const { os } = ctx;
  body.classList.add('pad');
  function render() {
    const s = os.state, r = os.registry;
    const st = s.storage ? `${(s.storage.usage / 1024).toFixed(0)} KB used of ~${(s.storage.quota / 1048576).toFixed(0)} MB quota` : 'not reported by this browser';
    const observed = os.broker.hasGrant('org.aift.aetherion', 'network.loopback-ai') ? s.automationObservation : null;
    const rows = [
      ['Deployment', 'Static files on Cloudflare Pages (no server code, no secrets)'],
      ['Page origin', location.origin],
      ['Registry', `${r.count} manifests · schema ${escapeHtml(r.manifestVersion)} · ${Object.entries(r.byStatus).map(([k, v]) => `${v} ${STATUS_TEXT[k].toLowerCase()}`).join(', ')}`],
      ['Covenant Library pin', os.library ? `${escapeHtml(os.library.source.repository)}@${os.library.source.commit.slice(0, 12)} · ${os.library.documents.length} documents` : 'not loaded'],
      ['Network', s.online ? 'online (navigator.onLine)' : 'offline'],
      ['Aetherion', `${escapeHtml(s.aetherion)}${s.aetherionDetail ? ` — ${escapeHtml(s.aetherionDetail)}` : ''}`],
      ['Mysterion Zenith (Federation Automation)', observed ? escapeHtml(automationSummary(observed.snapshot) + ' · last checked ' + observed.checkedAt) : 'Not checked — open Aetherion and select Check local automation'],
      ['Last health run', escapeHtml(s.health || 'not run in this session')],
      ['Open windows', `${os.wm.list().length} · workspace ${os.wm.workspace()}`],
      ['Content-Security-Policy', 'Enforced for /os/ by the site headers (scripts and styles from this site only)'],
      ['Permissions you granted', Object.entries(os.broker.grants()).flatMap(([a, g]) => Object.keys(g).map((p) => `${escapeHtml(a)}: ${escapeHtml(p)}`)).join(', ') || 'none'],
      ['Session recovery', os.settings.restore ? `on · ${s.sessionRestored} windows restored at start` : 'off'],
      ['Local storage', st],
      ['Display mode', `${os.mobile ? 'mobile full-screen' : 'desktop windows'} · ${document.body.classList.contains('reduced-motion') ? 'reduced motion' : 'motion on'} · ${document.body.classList.contains('high-contrast') ? 'high contrast' : 'standard contrast'}`],
      ['Script errors this session', String(s.errors.length)],
      ['Not available yet', 'Sign-in, sync across devices, installs, local runtime selection'],
    ];
    body.innerHTML = `<h3>System status</h3><dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      <p class="muted">Values come from this browser, registry.json, or the explicitly requested local OS observation with its timestamp. Nothing is estimated.</p>`;
  }
  render();
  const off = os.onChange(() => { if (body.isConnected) render(); else off(); });
}
