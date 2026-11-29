// AetherCoin Simulator (education): runs the upstream Biozoe reference policy
// at a pinned commit, after verifying the module and the genesis seed by SHA-256.
// No wallet, no transactions, no prices, no network beyond this site.
import { loadCollection, readVerified, readJson, pinBadge } from '../collection.mjs';
import { runScenario, format } from '../aethercoin-sim-core.mjs';
import { escapeHtml } from '../markdown.mjs';

const POLICY = 'protocol/reference/biozoe-policy.mjs';
const SEED = 'protocol/genesis.seed.json';
const COLORS = ['#7fd1b9', '#9ab8ff', '#e6b980', '#ff7ac6'];

function chart(res) {
  const W = 560, H = 220, P = 34;
  const max = Number(format(res.series.flat().reduce((m, [, v]) => (v > m ? v : m), 0n), res.params)) || 1;
  const x = (e) => P + ((W - 2 * P) * e) / res.days;
  const y = (v) => H - P - ((H - 2 * P) * Number(format(v, res.params))) / max;
  const lines = res.series.map((s, i) => `<polyline fill="none" stroke="${COLORS[i]}" stroke-width="2" points="${s.map(([e, v]) => `${x(e).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>`).join('');
  return `<svg class="ac-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Balance over time for four join cohorts">
    <line x1="${P}" y1="${H - P}" x2="${W - P}" y2="${H - P}" stroke="currentColor" opacity=".4"/><line x1="${P}" y1="${P}" x2="${P}" y2="${H - P}" stroke="currentColor" opacity=".4"/>
    <text x="${P}" y="${P - 8}" font-size="11" fill="currentColor">${max.toFixed(0)} ${escapeHtml(res.params.symbol)}</text>
    <text x="${W - P}" y="${H - 10}" font-size="11" fill="currentColor" text-anchor="end">${res.years} years (${res.days} epochs)</text>${lines}</svg>`;
}

export async function mount(body, ctx) {
  body.classList.add('ac');
  body.innerHTML = '<p class="muted">Verifying the pinned protocol files…</p>';
  let idx, seed, policy;
  try {
    idx = await loadCollection(ctx, 'aethercoin');
    seed = (await readJson(ctx, idx, SEED)).json;
    const mod = await readVerified(ctx, idx, POLICY); // hash checked before import
    policy = await import(mod.url);
  } catch (e) {
    body.innerHTML = `<div class="app-error" role="alert">Simulator unavailable: ${escapeHtml(e.message)}</div>`; return;
  }
  const d = { years: 10, issuance: 1, ppm: seed.monetary_policy.demurrage_ppm_per_epoch };
  body.innerHTML = `
    <div class="ac-banner" role="note"><strong>Education only — not money.</strong> An accounting model of the design-devnet parameters in <code>${SEED}</code>. No wallet, no transactions, no price or value claim. Contribution, regenerative, stewardship and circulation issuance are disabled upstream and not modelled.</div>
    <p class="small">${pinBadge(idx, escapeHtml)} · policy <code>${POLICY}</code></p>
    <form class="ac-form">
      <label>Years <input type="number" name="years" min="1" max="50" step="1" value="${d.years}"></label>
      <label>Issuance per participant per day (${escapeHtml(seed.network.native_asset.symbol)}) <input type="number" name="issuance" min="0" max="100" step="0.1" value="${d.issuance}"></label>
      <label>Demurrage (ppm per day) <input type="number" name="ppm" min="0" max="10000" step="1" value="${d.ppm}"></label>
      <button type="submit" class="primary">Run</button> <button type="button" class="ac-reset">Upstream defaults</button>
    </form>
    <div class="ac-out" aria-live="polite"></div>`;
  const form = body.querySelector('form');
  const out = body.querySelector('.ac-out');
  function run() {
    const f = new FormData(form);
    const years = Math.min(50, Math.max(1, Number(f.get('years')) || 10));
    const issuanceWhole = Math.min(100, Math.max(0, Number(f.get('issuance'))));
    const demurragePpm = Math.min(10000, Math.max(0, Math.round(Number(f.get('ppm')))));
    const isDefault = issuanceWhole === 1 && demurragePpm === seed.monetary_policy.demurrage_ppm_per_epoch;
    let res;
    try { res = runScenario(policy, seed, { years, issuanceWhole: isDefault ? undefined : issuanceWhole, demurragePpm }); } catch (e) { out.innerHTML = `<p class="bad">${escapeHtml(e.message)}</p>`; return; }
    out.innerHTML = `${chart(res)}
      <table class="ac-table"><thead><tr><th>Cohort</th><th>Active days</th><th>Balance after ${res.years} years</th></tr></thead><tbody>
      ${res.results.map((r, i) => `<tr><td><span class="swatch" data-c="${i}"></span>${escapeHtml(r.label)}</td><td>${r.activeEpochs}</td><td>${format(r.balance, res.params)} ${escapeHtml(res.params.symbol)}</td></tr>`).join('')}
      </tbody></table>
      <p>Passive equilibrium under constant parameters: <strong>${res.equilibrium == null ? 'none (no demurrage)' : `${format(res.equilibrium, res.params)} ${escapeHtml(res.params.symbol)}`}</strong> — an accounting result, not a value guarantee.</p>
      <p class="muted small">${isDefault ? 'Upstream parameters: these numbers match protocol/simulation/biozoe-sim.mjs at the pinned commit.' : 'Modified parameters: exploratory only.'}</p>`;
    out.querySelectorAll('.swatch').forEach((s) => s.style.setProperty('--c', COLORS[Number(s.dataset.c)]));
    os_state(res);
  }
  const os_state = (res) => { body.dataset.genesisBalance = format(res.results[0].balance, res.params); };
  form.addEventListener('submit', (e) => { e.preventDefault(); run(); });
  body.querySelector('.ac-reset').addEventListener('click', () => { form.years.value = 10; form.issuance.value = 1; form.ppm.value = d.ppm; run(); });
  run();
}
