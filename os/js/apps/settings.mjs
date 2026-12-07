// Settings: accessibility and session controls (stored on this device only).
import { escapeHtml } from '../markdown.mjs';
export function mount(body, ctx) {
  const { os } = ctx;
  body.classList.add('pad');
  const s = os.settings;
  body.innerHTML = `
    <h3>Accessibility</h3>
    <fieldset><legend>Calm mode</legend><label class="chk"><input type="checkbox" name="calm" ${s.calm ? 'checked' : ''}> Minimal motion and a quieter desktop</label></fieldset>
    <fieldset><legend>Motion</legend>${['auto', 'on', 'off'].map((v) => `<label class="chk"><input type="radio" name="reducedMotion" value="${v}" ${s.reducedMotion === v ? 'checked' : ''}> ${v === 'auto' ? 'Follow system setting' : v === 'on' ? 'Reduce motion' : 'Allow motion'}</label>`).join('')}</fieldset>
    <fieldset><legend>Contrast</legend>${['auto', 'high', 'normal'].map((v) => `<label class="chk"><input type="radio" name="contrast" value="${v}" ${s.contrast === v ? 'checked' : ''}> ${v === 'auto' ? 'Follow system setting' : v === 'high' ? 'High contrast' : 'Standard'}</label>`).join('')}</fieldset>
    <fieldset><legend>Text size</legend>${[1, 1.15, 1.3].map((v) => `<label class="chk"><input type="radio" name="textScale" value="${v}" ${s.textScale === v ? 'checked' : ''}> ${Math.round(v * 100)}%</label>`).join('')}</fieldset>
    <h3>Session</h3>
    <label class="chk"><input type="checkbox" name="restore" ${s.restore ? 'checked' : ''}> Reopen my windows next time (stored in this browser only)</label>
    <p><button type="button" class="danger clear">Clear stored settings and session</button></p>
    <h3>Permissions you granted</h3>
    <ul class="grants"></ul>
    <h3>Keyboard</h3>
    <ul class="keys"><li><kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>K</kbd> command palette</li><li>Focus a title bar, then arrow keys move the window (<kbd>Shift</kbd> = faster)</li><li><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd> next window · <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd> minimize · <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>W</kbd> close</li><li><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>1</kbd>…<kbd>4</kbd> switch workspace · <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>[</kbd>/<kbd>]</kbd> move window to previous/next workspace</li><li><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>←</kbd>/<kbd>→</kbd> snap left/right · <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>↑</kbd> maximize · <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>T</kbd> tile all</li><li><kbd>Esc</kbd> closes dialogs</li></ul>`;
  const grants = body.querySelector('.grants');
  function renderGrants() {
    const rows = Object.entries(os.broker.grants()).flatMap(([a, g]) => Object.entries(g).map(([p, at]) => ({ a, p, at })));
    grants.innerHTML = rows.length ? rows.map((r) => `<li><code>${escapeHtml(r.a)}</code> · <code>${escapeHtml(r.p)}</code> since ${escapeHtml(new Date(r.at).toLocaleString())} <button type="button" data-revoke="${escapeHtml(r.a)}|${escapeHtml(r.p)}">Revoke</button></li>`).join('') : '<li class="muted">None. Apps ask before using anything that needs your permission.</li>';
  }
  grants.addEventListener('click', (e) => { const b = e.target.closest('[data-revoke]'); if (b) { const [a, p] = b.dataset.revoke.split('|'); os.broker.revoke(a, p); renderGrants(); os.notify('Permission revoked', `${a}: ${p}`, 'info'); } });
  renderGrants();
  body.addEventListener('change', (e) => {
    const t = e.target;
    if (t.name === 'calm' || t.name === 'restore') os.updateSettings({ [t.name]: t.checked });
    else if (t.name === 'textScale') os.updateSettings({ textScale: Number(t.value) });
    else if (t.name) os.updateSettings({ [t.name]: t.value });
  });
  body.querySelector('.clear').addEventListener('click', () => { if (confirm('Remove all AIFT-OS data from this browser (settings, session, permissions, virtual folder)?')) os.clearStoredData(); });
}
