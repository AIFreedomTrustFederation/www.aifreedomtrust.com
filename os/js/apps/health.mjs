// Registry Health app: runs the health service and shows measured results.
import { runHealth } from '../health.mjs';
import { escapeHtml } from '../markdown.mjs';

export async function mount(body, ctx) {
  const { os } = ctx;
  body.classList.add('pad');
  body.innerHTML = `
    <div class="row"><h3>Entry-point health</h3><button type="button" class="primary run">Run checks</button><label class="chk"><input type="checkbox" class="loop"> Include loopback probe (127.0.0.1, only if you granted Aetherion permission)</label></div>
    <p class="muted summary" aria-live="polite">Not run yet.</p>
    <div class="table-wrap"><table class="health-table"><thead><tr><th>App</th><th>Check</th><th>Result</th><th>Detail</th></tr></thead><tbody></tbody></table></div>`;
  const tbody = body.querySelector('tbody');
  const summary = body.querySelector('.summary');
  async function run() {
    const btn = body.querySelector('.run');
    btn.disabled = true; summary.textContent = 'Checking every registered entry point…';
    const granted = os.broker.hasGrant('org.aift.aetherion', 'network.loopback-ai');
    const { summary: s, results } = await runHealth(os.registry, {
      siteRoot: os.site, library: os.library, probeLoopback: body.querySelector('.loop').checked,
      fetchImpl: (u, i) => ctx.fetch(u, i),
      // Loopback probes use Aetherion's own grant; without it they are skipped.
      loopbackFetch: granted ? (u, i) => os.broker.fetch('org.aift.aetherion', u, i) : null,
    });
    tbody.innerHTML = results.map((r) => `<tr class="${r.ok === true ? 'ok' : r.ok === false ? 'bad' : 'skip'}"><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.kind)}</td><td>${r.ok === true ? '✓ pass' : r.ok === false ? '✕ fail' : '— not measured'}</td><td>${escapeHtml(r.detail)}</td></tr>`).join('');
    const text = `${s.pass} passed · ${s.fail} failed · ${s.skipped} not measured — ${new Date(s.at).toLocaleTimeString()}`;
    summary.textContent = text;
    os.setState({ health: text, healthResults: results });
    os.notify('Health check finished', text, s.fail ? 'warn' : 'info');
    btn.disabled = false;
  }
  body.querySelector('.run').addEventListener('click', run);
  await run();
}
