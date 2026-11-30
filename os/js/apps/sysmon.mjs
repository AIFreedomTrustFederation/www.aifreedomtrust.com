// System Monitor: measured, in-page values only.
import { escapeHtml } from '../markdown.mjs';
import { WORKSPACES } from '../wm.mjs';

export function mount(body, ctx) {
  const { os } = ctx;
  body.classList.add('sm');
  body.innerHTML = '<div class="sm-grid"></div><h3>Security log <small>(capability broker; newest first)</small></h3><div class="gx-table-wrap"><table class="gx-table sm-log"><thead><tr><th>Time</th><th>Event</th><th>App</th><th>Detail</th></tr></thead><tbody></tbody></table></div>';
  const grid = body.querySelector('.sm-grid');
  const tbody = body.querySelector('tbody');
  function render() {
    if (!body.isConnected) { clearInterval(timer); return; }
    const wins = os.wm.list();
    const mem = performance.memory ? `${(performance.memory.usedJSHeapSize / 1048576).toFixed(1)} MiB of ${(performance.memory.jsHeapSizeLimit / 1048576).toFixed(0)} MiB` : 'not exposed by this browser';
    const st = os.state.storage ? `${(os.state.storage.usage / 1024).toFixed(0)} KiB used of ${(os.state.storage.quota / 1048576).toFixed(0)} MiB quota` : 'not available';
    const vfs = os.vfsUsage?.();
    const cards = [
      ['Windows', `${wins.length} open · workspace ${os.wm.workspace()} of ${WORKSPACES}`, Array.from({ length: WORKSPACES }, (_, i) => `WS${i + 1}: ${wins.filter((w) => w.ws === i + 1).length}`).join(' · ')],
      ['Focused', os.wm.get(os.wm.focused())?.title || 'none', ''],
      ['JS memory', mem, ''],
      ['Site storage', st, vfs ? `Virtual folder: ${(vfs.bytes / 1024).toFixed(1)} KiB, ${vfs.entries} entries` : ''],
      ['Registry', `${os.registry.count} apps`, Object.entries(os.registry.byStatus).map(([k, v]) => `${v} ${k}`).join(' · ')],
      ['Aetherion', os.state.aetherion, os.broker.hasGrant('org.aift.aetherion', 'network.loopback-ai') ? 'loopback permission granted' : 'loopback permission not granted'],
      ['Health', os.state.health || 'not run', ''],
      ['Policy', `CSP violations: ${os.state.cspViolations || 0}`, `Denied requests: ${os.broker.log.filter((e) => e.kind === 'deny').length}`],
      ['Network', os.state.online ? 'online' : 'offline', navigator.connection?.effectiveType ? `effective type ${navigator.connection.effectiveType}` : ''],
    ];
    grid.innerHTML = cards.map(([t, v, s]) => `<div class="sm-card"><h4>${escapeHtml(t)}</h4><p>${escapeHtml(String(v))}</p>${s ? `<small>${escapeHtml(s)}</small>` : ''}</div>`).join('');
    tbody.innerHTML = os.broker.log.slice(0, 60).map((e) => `<tr class="k-${escapeHtml(e.kind)}"><td>${escapeHtml(new Date(e.at).toLocaleTimeString())}</td><td>${escapeHtml(e.kind)}</td><td><code>${escapeHtml(e.appId || '')}</code></td><td>${escapeHtml(e.perm || e.topic || '')} ${escapeHtml(e.reason || (e.delivered != null ? `delivered to ${e.delivered}` : ''))}</td></tr>`).join('') || '<tr><td colspan="4">No events yet.</td></tr>';
  }
  const timer = setInterval(render, 2000);
  render();
}
