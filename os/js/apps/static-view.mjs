// Hosts same-origin static views (the Living Universe pages) in a window.
import { resolveSitePath } from '../registry.mjs';
import { escapeHtml } from '../markdown.mjs';
import { sandboxFor } from '../broker.mjs';

export function mount(body, ctx) {
  const { app, os } = ctx;
  const views = app.entry.views.length ? app.entry.views : [{ id: 'main', name: app.name, path: app.entry.path }];
  const current = views.find((v) => v.id === ctx.view()) || views[0];
  body.classList.add('sv');
  body.innerHTML = `
    <div class="sv-bar" role="toolbar" aria-label="${escapeHtml(app.name)} views">
      <label>View <select class="sv-select" aria-label="Choose a view">${views.map((v) => `<option value="${escapeHtml(v.id)}"${v.id === current.id ? ' selected' : ''}>${escapeHtml(v.name)}</option>`).join('')}</select></label>
      <a class="sv-pop" target="_blank" rel="noopener">Open full page ↗</a>
      <span class="sv-state" aria-live="polite">Loading…</span>
    </div>
    <iframe class="sv-frame" title="" loading="lazy" referrerpolicy="same-origin"></iframe>`;
  const frame = body.querySelector('iframe');
  // Minimal sandbox from the manifest's permissions (see broker.sandboxFor);
  // set before src so the policy applies to the first navigation.
  const tokens = sandboxFor(app);
  frame.setAttribute('sandbox', tokens);
  frame.setAttribute('allow', '');
  body.dataset.sandbox = tokens;
  ctx.registerFrame?.(frame, !tokens.includes('allow-same-origin'));
  const state = body.querySelector('.sv-state');
  const pop = body.querySelector('.sv-pop');
  function show(view) {
    const url = resolveSitePath(view.path, os.site);
    frame.title = `${app.name}: ${view.name}`;
    state.textContent = 'Loading…';
    frame.src = url;
    pop.href = url.replace('embedded=1', '').replace(/[?&]$/, '');
    ctx.setView(view.id);
  }
  frame.addEventListener('load', () => { state.textContent = 'Loaded from this site'; });
  body.querySelector('select').addEventListener('change', (e) => show(views.find((v) => v.id === e.target.value)));
  show(current);
}
