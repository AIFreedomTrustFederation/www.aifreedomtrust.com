// App Library: browse every registered app with real readiness.
import { searchApps, isLaunchable, STATUS_TEXT, STATUS_ORDER } from '../registry.mjs';
import { escapeHtml } from '../markdown.mjs';

export function mount(body, ctx) {
  const { os } = ctx;
  body.classList.add('pad');
  body.innerHTML = `
    <div class="row">
      <input type="search" class="ac-q" placeholder="Search ${os.registry.count} apps" aria-label="Search apps">
      <select class="ac-s" aria-label="Filter by readiness"><option value="all">All readiness levels</option>${STATUS_ORDER.map((s) => `<option value="${s}">${STATUS_TEXT[s]} (${os.registry.byStatus[s] || 0})</option>`).join('')}</select>
    </div>
    <p class="muted">Readiness is computed by the registry builder from evidence; an app's own claim can only be lowered, never raised.</p>
    <ul class="ac-list"></ul>`;
  const list = body.querySelector('.ac-list');
  function render() {
    const apps = searchApps(os.registry.apps, body.querySelector('.ac-q').value, { status: body.querySelector('.ac-s').value });
    list.innerHTML = apps.map((a) => `<li class="ac-item">
      <span class="app-icon" style="--app-color:${escapeHtml(a.icon.color)}" aria-hidden="true">${escapeHtml(a.icon.glyph)}</span>
      <div><strong>${escapeHtml(a.name)}</strong> <span class="status-chip s-${a.readiness.effective}">${STATUS_TEXT[a.readiness.effective]}</span>
      <p>${escapeHtml(a.description)}</p><small>${escapeHtml(a.source.repository.split('/')[1])} · ${escapeHtml(a.type)} · ${a.permissions.length} permission${a.permissions.length === 1 ? '' : 's'}</small></div>
      <div class="ac-actions">${isLaunchable(a) ? `<button type="button" class="primary" data-open="${escapeHtml(a.id)}">${a.readiness.launch === 'new-tab' ? 'Visit' : 'Open'}</button>` : ''}<button type="button" data-info="${escapeHtml(a.id)}">Details</button></div></li>`).join('') || '<li class="empty">No matches.</li>';
  }
  body.addEventListener('input', render);
  list.addEventListener('click', (e) => {
    const o = e.target.closest('[data-open]'); const i = e.target.closest('[data-info]');
    if (o) os.openApp(o.dataset.open); else if (i) os.showInfo(i.dataset.info);
  });
  render();
}
