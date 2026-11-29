// AIFT-OS Universal Desktop shell.
import { createWindowManager, WORKSPACES } from './wm.mjs';
import { createBroker, sandboxFor, validateFrameMessage } from './broker.mjs';
import { createVfs } from './vfs.mjs';
import { isLaunchable, byId, searchApps, resolveSitePath, STATUS_TEXT } from './registry.mjs';
import { loadSettings, saveSettings, loadSession, saveSession, clearAll } from './session.mjs';
import { escapeHtml } from './markdown.mjs';
import { startWallpaper } from './wallpaper.mjs';

const $ = (s, el = document) => el.querySelector(s);
const SITE = new URL('../', location.href.replace(/[?#].*$/, '').replace(/\/os\/index\.html$/, '/os/').replace(/\/os$/, '/os/'));
const mobileQuery = matchMedia('(max-width: 760px)');

const os = {
  site: SITE.href,
  registry: null,
  library: null,
  settings: loadSettings(safeStorage()),
  state: { online: navigator.onLine, aetherion: 'not connected', aetherionDetail: 'permission not granted', health: null, sessionRestored: 0, storage: null, errors: [], cspViolations: 0 },
  notifications: [],
  appState: {},
  modules: new Map(),
};
window.__aiftOS = os; // read-only introspection for acceptance tests
os.broker = createBroker({ getApp: (id) => (os.registry ? byId(os.registry, id) : null), siteOrigin: SITE.origin, storage: safeStorage() });
const vfs = createVfs(safeStorage());
os.vfsUsage = () => vfs.usage();
// Frames created by the shell: contentWindow -> {appId, opaque}
const appFrames = new Map();
os.registerFrame = (frame, appId, opaque) => { appFrames.set(frame.contentWindow, { appId, opaque }); };
addEventListener('message', (event) => {
  if (event.source === window) return;
  const v = validateFrameMessage(event, appFrames, SITE.origin);
  if (!v.ok) { os.broker.recordDenied(v.appId || null, `postMessage rejected: ${v.reason} (origin ${event.origin})`); return; }
  if (v.msg.type === 'publish') { try { os.broker.publish(v.appId, v.msg.topic, v.msg.data); } catch { /* denial already logged */ } }
});
document.addEventListener('securitypolicyviolation', (e) => {
  os.state.cspViolations += 1;
  os.broker.recordDenied(null, `CSP blocked ${e.violatedDirective}: ${e.blockedURI || 'inline'}`);
});

function safeStorage() {
  try { const k = '__aift_probe__'; localStorage.setItem(k, '1'); localStorage.removeItem(k); return localStorage; } catch { return null; }
}

// ---------------------------------------------------------------- settings
function applySettings() {
  const s = os.settings;
  const prefersReduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const prefersContrast = matchMedia('(prefers-contrast: more)').matches;
  const reduced = s.calm || s.reducedMotion === 'on' || (s.reducedMotion === 'auto' && prefersReduced);
  const high = s.contrast === 'high' || (s.contrast === 'auto' && prefersContrast);
  document.body.classList.toggle('reduced-motion', reduced);
  document.body.classList.toggle('high-contrast', high);
  document.body.classList.toggle('calm', s.calm);
  document.documentElement.style.setProperty('--text-scale', String(s.textScale));
  os.wallpaper?.setAnimated(!reduced);
}
os.updateSettings = (patch) => {
  os.settings = { ...os.settings, ...patch };
  saveSettings(safeStorage(), os.settings);
  applySettings();
  emitChange();
};
os.clearStoredData = () => { clearAll(safeStorage()); vfs.reset(); os.notify('Stored data cleared', 'Settings, session, permissions and the virtual folder were removed from this browser.', 'info'); };

// ----------------------------------------------------------- notifications
os.notify = (title, body = '', level = 'info') => {
  const n = { id: Date.now() + Math.random(), title, body, level, at: new Date() };
  os.notifications.unshift(n);
  os.notifications = os.notifications.slice(0, 50);
  renderNotifications();
  const t = document.createElement('div');
  t.className = `toast toast-${level}`;
  t.innerHTML = `<strong>${escapeHtml(title)}</strong>${body ? `<span>${escapeHtml(body)}</span>` : ''}`;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), level === 'error' ? 9000 : 5000);
};
function renderNotifications() {
  const count = os.notifications.length;
  const badge = $('#notif-count');
  badge.hidden = count === 0; badge.textContent = String(count);
  $('#notif-list').innerHTML = count ? os.notifications.map((n) => `<li class="n-${n.level}"><strong>${escapeHtml(n.title)}</strong><span>${escapeHtml(n.body)}</span><time>${n.at.toLocaleTimeString()}</time></li>`).join('') : '<li class="empty">No notifications.</li>';
}

// ----------------------------------------------------------------- change bus
const changeListeners = new Set();
os.onChange = (fn) => { changeListeners.add(fn); return () => changeListeners.delete(fn); };
function emitChange() { changeListeners.forEach((fn) => { try { fn(); } catch (e) { console.warn(e); } }); }
os.setState = (patch) => { Object.assign(os.state, patch); renderTray(); emitChange(); };

// ---------------------------------------------------------------- windows
const desktopEl = $('#desktop');
const wm = createWindowManager({ width: desktopEl.clientWidth || innerWidth, height: desktopEl.clientHeight || innerHeight - 100 });
os.wm = wm;
const winEls = new Map();

function iconHtml(app, cls = 'app-icon') {
  return `<span class="${cls}" data-color="${escapeHtml(app.icon.color)}" aria-hidden="true">${escapeHtml(app.icon.glyph)}</span>`;
}
// Inline style attributes are blocked by the CSP; colours are applied through CSSOM.
const COLOR = /^#[0-9a-f]{3,8}$/i;
function paintIcons(root = document) {
  root.querySelectorAll('[data-color]').forEach((el) => { if (COLOR.test(el.dataset.color)) el.style.setProperty('--app-color', el.dataset.color); el.removeAttribute('data-color'); });
}
new MutationObserver((muts) => { for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.dataset?.color) paintIcons(n.parentNode || document); else if (n.querySelector?.('[data-color]')) paintIcons(n); } })
  .observe(document.body, { childList: true, subtree: true });

async function loadModule(name) {
  if (!os.modules.has(name)) os.modules.set(name, import(`./apps/${name}.mjs`));
  return os.modules.get(name);
}

os.openApp = async (appId, opts = {}) => {
  const app = byId(os.registry, appId);
  if (!app) { os.notify('Unknown app', appId, 'error'); return null; }
  if (!isLaunchable(app)) { os.showInfo(appId); os.notify(`${app.name} can't open yet`, `${STATUS_TEXT[app.readiness.effective]}: ${app.statusReason}`, 'warn'); return null; }
  if (app.readiness.launch === 'new-tab') {
    const ok = confirm(`${app.name} is an external site (${new URL(app.entry.url).host}). It opens in a new tab and is not sandboxed by AIFT-OS. Continue?`);
    if (ok) window.open(app.entry.url, '_blank', 'noopener,noreferrer');
    return null;
  }
  const existing = wm.findByApp(appId)[0];
  if (existing && !opts.newWindow) { wm.focus(existing.id); if (opts.view) wm.setView(existing.id, opts.view); return existing.id; }
  return wm.open(appId, { title: app.name, view: opts.view || null, ws: opts.ws, ...opts.geometry });
};

function buildWindow(w) {
  const app = byId(os.registry, w.appId);
  const el = document.createElement('section');
  el.className = 'win';
  el.dataset.id = w.id;
  el.dataset.app = w.appId;
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', `${app.name} window`);
  el.innerHTML = `
    <div class="win-bar" tabindex="0" aria-label="${escapeHtml(app.name)} title bar. Arrow keys move the window; Shift moves faster.">
      ${iconHtml(app, 'win-icon')}<h2 class="win-title">${escapeHtml(app.name)}</h2>
      <span class="status-chip s-${app.readiness.effective}">${STATUS_TEXT[app.readiness.effective]}</span>
      <div class="win-ctl">
        <button type="button" data-act="info" aria-label="About ${escapeHtml(app.name)} and its permissions" title="App info and permissions">ⓘ</button>
        <button type="button" data-act="min" aria-label="Minimize ${escapeHtml(app.name)}" title="Minimize">–</button>
        <button type="button" data-act="max" aria-label="Maximize ${escapeHtml(app.name)}" title="Maximize">▢</button>
        <button type="button" data-act="close" aria-label="Close ${escapeHtml(app.name)}" title="Close">✕</button>
      </div>
    </div>
    <div class="win-body"></div>
    <div class="win-resize" aria-hidden="true"></div>`;
  el.addEventListener('pointerdown', () => wm.focused() !== w.id && wm.focus(w.id), true);
  el.addEventListener('focusin', () => wm.focused() !== w.id && wm.focus(w.id));
  el.querySelector('.win-ctl').addEventListener('click', (e) => {
    const act = e.target.closest('button')?.dataset.act;
    if (act === 'close') wm.close(w.id);
    else if (act === 'min') wm.minimize(w.id);
    else if (act === 'max') wm.toggleMaximize(w.id);
    else if (act === 'info') os.showInfo(w.appId);
  });
  const bar = el.querySelector('.win-bar');
  bar.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) wm.toggleMaximize(w.id); });
  bar.addEventListener('keydown', (e) => {
    if (e.altKey) return; // Alt+Shift shortcuts are handled globally
    const step = e.shiftKey ? 64 : 16;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (d) { e.preventDefault(); wm.moveBy(w.id, d[0], d[1]); }
  });
  el.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('application/x-aift-file')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; el.classList.add('drop-target'); } });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop-target'); });
  el.addEventListener('drop', (e) => {
    const path = e.dataTransfer.getData('application/x-aift-file'); el.classList.remove('drop-target');
    if (!path) return;
    e.preventDefault();
    os.dropFile(w.appId, path);
  });
  dragBehaviour(bar, w.id, 'move');
  dragBehaviour(el.querySelector('.win-resize'), w.id, 'resize');
  $('#windows').append(el);
  winEls.set(w.id, el);
  mountApp(app, el.querySelector('.win-body'), w.id);
  return el;
}

function dragBehaviour(handle, id, mode) {
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button') || os.mobile) return;
    const w = wm.get(id); if (!w || w.state === 'maximized') return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY, ox = mode === 'move' ? w.x : w.w, oy = mode === 'move' ? w.y : w.h;
    const el = winEls.get(id); el.classList.add('dragging');
    handle.setPointerCapture(e.pointerId);
    const onMove = (ev) => {
      if (mode === 'move') wm.move(id, ox + ev.clientX - sx, oy + ev.clientY - sy);
      else wm.setSize(id, ox + ev.clientX - sx, oy + ev.clientY - sy);
    };
    const onUp = (ev) => {
      el.classList.remove('dragging'); handle.removeEventListener('pointermove', onMove); handle.removeEventListener('pointerup', onUp); handle.removeEventListener('pointercancel', onUp);
      // Drag a window to the left/right screen edge to snap it to that half.
      if (mode === 'move' && ev?.type === 'pointerup') { if (ev.clientX <= 4) wm.snap(id, 'left'); else if (ev.clientX >= innerWidth - 5) wm.snap(id, 'right'); }
      persist();
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  });
}

// Each window gets a context whose capabilities go through the broker.
const winUnsubs = new Map(); // winId -> [unsubscribe]
function gatedVfs(appId, unsubs) {
  const r = () => os.broker.require(appId, 'filesystem.read');
  const w = () => os.broker.require(appId, 'filesystem.write');
  return {
    list: (d) => { r(); return vfs.list(d); }, stat: (p) => { r(); return vfs.stat(p); }, read: (p) => { r(); return vfs.read(p); },
    usage: () => { r(); return vfs.usage(); }, onChange: (fn) => { r(); const off = vfs.onChange(fn); unsubs.push(off); return off; },
    write: (p, t, m) => { w(); return vfs.write(p, t, m); }, mkdir: (p) => { w(); return vfs.mkdir(p); }, remove: (p) => { w(); return vfs.remove(p); },
  };
}
os.dropFile = (appId, path) => {
  const app = byId(os.registry, appId);
  let text;
  try { text = vfs.read(path); } catch (e) { os.notify('Drop failed', e.message, 'error'); return 0; }
  const n = appId === 'org.aift.files' ? os.broker.publish('system', 'file.open', { path }, { to: appId })
    : os.broker.publish('system', 'file.drop', { path, text }, { to: appId });
  if (!n) os.notify(`${app?.name || appId} does not accept files`, 'Only apps that declare messaging and listen for files can receive them.', 'warn');
  return n;
};
async function mountApp(app, body, winId) {
  const unsubs = [];
  winUnsubs.set(winId, unsubs);
  const ctx = {
    os, app, winId,
    view: () => wm.get(winId)?.view,
    setView: (v) => { wm.setView(winId, v); },
    appState: (patch) => { os.appState[app.id] = { ...(os.appState[app.id] || {}), ...(patch || {}) }; if (patch) persist(); return os.appState[app.id]; },
    fetch: (url, init) => os.broker.fetch(app.id, url, init),
    can: (perm) => os.broker.can(app.id, perm).ok,
    subscribe: (topic, fn) => { const off = os.broker.subscribe(app.id, topic, fn); unsubs.push(off); return off; },
    publish: (topic, payload, opts) => os.broker.publish(app.id, topic, payload, opts),
    get storage() { return os.broker.storage(app.id); },
    get vfs() { return gatedVfs(app.id, unsubs); },
    registerFrame: (frame, opaque) => os.registerFrame(frame, app.id, opaque),
  };
  try {
    if (app.entry.kind === 'builtin') {
      const mod = await loadModule(app.entry.module);
      await mod.mount(body, ctx);
    } else if (app.entry.kind === 'static-view') {
      const mod = await loadModule('static-view');
      await mod.mount(body, ctx);
    }
  } catch (e) {
    body.innerHTML = `<div class="app-error" role="alert"><h3>${escapeHtml(app.name)} failed to start</h3><p>${escapeHtml(e.message)}</p></div>`;
    os.notify(`${app.name} failed to start`, e.message, 'error');
  }
}

function renderWindows() {
  const list = wm.list();
  const focused = wm.focused();
  for (const w of list) {
    const el = winEls.get(w.id) || buildWindow(w);
    el.style.zIndex = String(w.z);
    el.classList.toggle('focused', w.id === focused);
    el.classList.toggle('minimized', w.state === 'minimized');
    el.classList.toggle('maximized', w.state === 'maximized');
    el.hidden = w.state === 'minimized' || w.ws !== wm.workspace();
    if (w.state === 'normal') Object.assign(el.style, { left: `${w.x}px`, top: `${w.y}px`, width: `${w.w}px`, height: `${w.h}px` });
    else if (w.state === 'maximized') Object.assign(el.style, { left: '', top: '', width: '', height: '' });
    const maxBtn = el.querySelector('[data-act="max"]');
    maxBtn.textContent = w.state === 'maximized' ? '❐' : '▢';
    maxBtn.setAttribute('aria-label', `${w.state === 'maximized' ? 'Restore' : 'Maximize'} ${w.title}`);
  }
  for (const [id, el] of winEls) if (!wm.get(id)) {
    el.querySelectorAll('iframe').forEach((f) => appFrames.delete(f.contentWindow));
    (winUnsubs.get(id) || []).forEach((off) => off()); winUnsubs.delete(id);
    el.remove(); winEls.delete(id);
  }
  document.body.classList.toggle('has-windows', list.some((w) => w.state !== 'minimized' && w.ws === wm.workspace()));
  renderDock();
  renderWorkspaces();
}

wm.on((ev) => {
  renderWindows();
  if (ev.type === 'focus' && ev.id) {
    const el = winEls.get(ev.id);
    if (el && !el.contains(document.activeElement)) el.querySelector('.win-bar')?.focus({ preventScroll: true });
  }
  if (['open', 'close', 'minimize', 'maximize', 'view', 'focus', 'workspace', 'tile', 'move'].includes(ev.type)) persist();
});

let persistTimer = null;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => saveSession(safeStorage(), wm.serialize(), os.appState), 150);
}

// ------------------------------------------------------------- workspaces
function renderWorkspaces() {
  const box = $('#workspaces'); if (!box) return;
  const cur = wm.workspace();
  const counts = Array.from({ length: WORKSPACES }, (_, i) => wm.list().filter((w) => w.ws === i + 1).length);
  box.innerHTML = counts.map((n, i) => `<button type="button" class="ws-btn${i + 1 === cur ? ' current' : ''}" data-ws="${i + 1}" aria-pressed="${i + 1 === cur}" aria-label="Workspace ${i + 1}, ${n} window${n === 1 ? '' : 's'}" title="Workspace ${i + 1} (Alt+Shift+${i + 1}) — drop an app icon here to open it there">${i + 1}${n ? `<small>${n}</small>` : ''}</button>`).join('');
  document.body.dataset.workspace = String(cur);
}
$('#workspaces')?.addEventListener('click', (e) => { const b = e.target.closest('[data-ws]'); if (b) wm.setWorkspace(Number(b.dataset.ws)); });
$('#workspaces')?.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('application/x-aift-app') && e.target.closest('[data-ws]')) e.preventDefault(); });
$('#workspaces')?.addEventListener('drop', (e) => {
  const b = e.target.closest('[data-ws]'); const id = e.dataTransfer.getData('application/x-aift-app');
  if (!b || !id) return; e.preventDefault();
  const ws = Number(b.dataset.ws); wm.setWorkspace(ws); os.openApp(id, { ws, newWindow: true });
});
os.moveFocusedToWorkspace = (delta) => {
  const id = wm.focused(); if (!id) return;
  const n = ((wm.get(id).ws - 1 + delta + WORKSPACES) % WORKSPACES) + 1;
  wm.moveToWorkspace(id, n); wm.setWorkspace(n); wm.focus(id);
};

// ------------------------------------------------------------------- dock
function renderDock() {
  if (!os.registry) return; // wm events can fire before the registry has loaded
  const pinned = os.registry.apps.filter((a) => isLaunchable(a) && a.readiness.launch !== 'new-tab');
  const running = new Set(wm.list().map((w) => w.appId));
  const focusedApp = wm.get(wm.focused())?.appId;
  const dock = $('#dock');
  dock.innerHTML = `
    <button type="button" class="dock-item dock-home" data-home aria-label="Show desktop" title="Show desktop">⌂</button>
    <button type="button" class="dock-item" data-launcher aria-label="All apps" title="All apps">▦</button>
    <span class="dock-sep" aria-hidden="true"></span>
    ${pinned.map((a) => `<button type="button" class="dock-item${running.has(a.id) ? ' running' : ''}${focusedApp === a.id ? ' active' : ''}" data-app="${escapeHtml(a.id)}" aria-label="${escapeHtml(a.name)}${running.has(a.id) ? ' (open)' : ''}" title="${escapeHtml(a.name)}" ${focusedApp === a.id ? 'aria-current="true"' : ''}>${iconHtml(a, 'dock-icon')}<span class="dock-label">${escapeHtml(a.name)}</span></button>`).join('')}`;
}
$('#dock').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.hasAttribute('data-home')) { wm.list().forEach((w) => w.state !== 'minimized' && wm.minimize(w.id)); return; }
  if (b.hasAttribute('data-launcher')) { openLauncher(); return; }
  const id = b.dataset.app;
  const w = wm.findByApp(id)[0];
  if (w && wm.focused() === w.id && w.state !== 'minimized') wm.minimize(w.id);
  else os.openApp(id);
});

// --------------------------------------------------------- desktop icons
function renderDesktopIcons() {
  if (!os.registry) return;
  const apps = os.registry.apps.filter(isLaunchable);
  const html = apps.map((a) => `<button type="button" class="desk-icon" draggable="${a.readiness.launch !== 'new-tab'}" data-app="${escapeHtml(a.id)}">${iconHtml(a)}<span>${escapeHtml(a.name)}</span>${a.readiness.launch === 'new-tab' ? '<small>opens new tab</small>' : ''}</button>`).join('');
  $('#desktop-icons').innerHTML = html;
  $('#mobile-home').innerHTML = `<h1 class="mh-title">AIFT-OS</h1><p class="mh-sub">Universal Desktop preview</p><div class="mh-grid">${html}</div><button type="button" class="mh-all" data-launcher>All ${os.registry.count} Federation apps</button>`;
}
$('#desktop-icons').addEventListener('dragstart', (e) => {
  const b = e.target.closest('.desk-icon'); if (!b) return;
  e.dataTransfer.setData('application/x-aift-app', b.dataset.app); e.dataTransfer.effectAllowed = 'copy';
});
for (const sel of ['#desktop-icons', '#mobile-home']) {
  $(sel).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-launcher')) openLauncher(); else if (b.dataset.app) os.openApp(b.dataset.app);
  });
}

// ---------------------------------------------------------------- dialogs
let lastFocus = null;
function openOverlay(id) {
  lastFocus = document.activeElement;
  const el = $(`#${id}`); el.hidden = false;
  document.body.classList.add('overlay-open');
  return el;
}
function closeOverlay(id) {
  const el = $(`#${id}`); if (el.hidden) return;
  el.hidden = true;
  if (![...document.querySelectorAll('.overlay')].some((o) => !o.hidden)) document.body.classList.remove('overlay-open');
  $('#btn-launcher').setAttribute('aria-expanded', String(!$('#launcher').hidden));
  lastFocus?.focus?.();
}
document.querySelectorAll('.overlay').forEach((o) => {
  o.addEventListener('click', (e) => { if (e.target === o || e.target.closest('[data-close]')) closeOverlay(o.id); });
  o.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeOverlay(o.id); }
    if (e.key === 'Tab') trapFocus(o, e);
  });
});
function trapFocus(container, e) {
  const f = [...container.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

// Launcher
function renderLauncher(q = '') {
  const apps = searchApps(os.registry.apps, q);
  const groups = ['available', 'preview', 'experimental', 'planned', 'unavailable'];
  $('#launcher-grid').innerHTML = apps.length ? groups.map((g) => {
    const items = apps.filter((a) => a.readiness.effective === g);
    if (!items.length) return '';
    return `<section class="lg-group"><h3>${STATUS_TEXT[g]} <span>${items.length}</span></h3><div class="lg-items">${items.map((a) => `
      <div class="lg-item">
        <button type="button" class="lg-open" data-app="${escapeHtml(a.id)}" ${isLaunchable(a) ? '' : 'aria-disabled="true"'}>${iconHtml(a)}<span class="lg-name">${escapeHtml(a.name)}</span><span class="lg-desc">${escapeHtml(a.description)}</span></button>
        <button type="button" class="lg-info" data-info="${escapeHtml(a.id)}" aria-label="Details and permissions for ${escapeHtml(a.name)}">ⓘ</button>
      </div>`).join('')}</div></section>`;
  }).join('') : `<p class="empty">No apps match "${escapeHtml(q)}".</p>`;
}
function openLauncher() {
  renderLauncher('');
  openOverlay('launcher');
  $('#btn-launcher').setAttribute('aria-expanded', 'true');
  const input = $('#launcher-search'); input.value = ''; input.focus();
}
os.openLauncher = openLauncher;
$('#btn-launcher').addEventListener('click', openLauncher);
$('#launcher-search').addEventListener('input', (e) => renderLauncher(e.target.value));
$('#launcher-grid').addEventListener('click', (e) => {
  const open = e.target.closest('[data-app]'); const info = e.target.closest('[data-info]');
  if (info) { os.showInfo(info.dataset.info); return; }
  if (open) {
    const app = byId(os.registry, open.dataset.app);
    if (isLaunchable(app)) { closeOverlay('launcher'); os.openApp(app.id); } else os.showInfo(app.id);
  }
});

// App info + permissions
const ENFORCEMENT = {
  'network.same-origin': 'Broker: same-origin only, and the /os/ Content-Security-Policy blocks every other origin not listed for an app.',
  'network.github-raw': 'Broker: raw.githubusercontent.com only, only when you press Verify; no credentials sent.',
  'network.github-pages': 'Broker: read-only probes to listed *.github.io origins when Registry Health runs.',
  'network.loopback-ai': 'Needs your explicit grant (revocable in Settings) plus the browser\'s loopback permission; the Aetherion gateway on 127.0.0.1:8796 (paired, origin-bound token), or the legacy companion 8794 / model server 8080 if it does not answer; prompts sent only when you press Send.',
  'network.external': 'Opens in a new tab with noopener after you confirm; AIFT-OS does not embed it.',
  'storage.local': 'Broker: keys namespaced to this app, on this device only; Settings → Clear removes them.',
  'filesystem.read': 'Broker: the AIFT-OS virtual folder in this browser only — not your computer\'s files.',
  'filesystem.write': 'Broker: the AIFT-OS virtual folder in this browser only (2 MiB quota).',
  messaging: 'Broker: JSON messages (≤ 64 KiB) to apps that also declare messaging; every message is logged in System Monitor.',
  admin: 'Never granted. No admin capability exists in the hosted desktop.',
  financial: 'Never granted. Financial authority is disabled.',
  'device.actuators': 'Never granted.',
  'identity.write': 'Denied: no identity service exists yet.',
};
os.showInfo = (appId) => {
  const a = byId(os.registry, appId); if (!a) return;
  const r = a.readiness;
  const perms = a.permissions.length ? `<table class="perm-table"><thead><tr><th>Permission</th><th>Why</th><th>What AIFT-OS actually does</th></tr></thead><tbody>${a.permissions.map((p) => `<tr><td><code>${escapeHtml(p.id)}</code></td><td>${escapeHtml(p.reason)}</td><td>${escapeHtml(isLaunchable(a) ? (ENFORCEMENT[p.id] || 'Declared only.') : 'Not granted: app is not launchable.')}</td></tr>`).join('')}</tbody></table>` : '<p>Requests no permissions.</p>';
  const src = a.source.commit === 'self' ? 'ships in this deployment' : `<a href="https://github.com/${escapeHtml(a.source.repository)}/tree/${escapeHtml(a.source.commit)}" target="_blank" rel="noopener noreferrer"><code>${escapeHtml(a.source.commit.slice(0, 12))}</code></a>`;
  $('#appinfo-body').innerHTML = `
    <div class="sheet-head">${iconHtml(a)}<h2 id="appinfo-title">${escapeHtml(a.name)}</h2><button class="icon-btn" type="button" data-close aria-label="Close details">✕</button></div>
    <p>${escapeHtml(a.description)}</p>
    <dl class="kv">
      <dt>Readiness</dt><dd><span class="status-chip s-${r.effective}">${STATUS_TEXT[r.effective]}</span>${r.downgraded ? ` <small>(declared ${escapeHtml(r.declared)}, downgraded by the registry builder)</small>` : ''}<br><small>${escapeHtml(a.statusReason)}</small></dd>
      <dt>Type</dt><dd>${escapeHtml(a.type)} · ${a.categories.map(escapeHtml).join(', ')}</dd>
      <dt>Repository</dt><dd><a href="https://github.com/${escapeHtml(a.source.repository)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.source.repository)}</a> · ${src}</dd>
      <dt>Runs on</dt><dd>${a.environments.map(escapeHtml).join(', ')} · runtime ${escapeHtml(a.runtime.kind)}</dd>
      <dt>Identity</dt><dd>${escapeHtml(a.identity.required)}</dd>
      <dt>Offline</dt><dd>${escapeHtml(a.offline.support)} — ${escapeHtml(a.offline.notes)}</dd>
      <dt>License</dt><dd>${escapeHtml(a.license.spdx)} — ${escapeHtml(a.license.obligations)}</dd>
      <dt>Manifest</dt><dd>${r.manifest?.origin === 'repository' ? `repo-owned <code>aift.app.json</code> at <code>${escapeHtml(r.manifest.commit.slice(0, 12))}</code>` : `central copy${r.manifest?.reason ? ` <small>(${escapeHtml(r.manifest.reason)})</small>` : ''}`}</dd>
      <dt>Evidence</dt><dd>${r.evidenceDate ? `newest passing ${escapeHtml(r.evidenceDate)}${evidenceStale(a) ? ' <span class="status-chip s-experimental">stale</span>' : ''}` : 'none passing'}</dd>
      ${os.broker.hasGrant(a.id, 'network.loopback-ai') ? `<dt>You granted</dt><dd>loopback access <button type="button" data-revoke-app="${escapeHtml(a.id)}">Revoke</button></dd>` : ''}
    </dl>
    <h3>Permissions</h3>${perms}
    <h3>Registry checks</h3><ul class="checks">${r.checks.map((c) => `<li class="${c.ok ? 'ok' : 'no'}">${c.ok ? '✓' : '✕'} ${escapeHtml(c.check)}</li>`).join('')}</ul>
    <h3>Verification evidence</h3><ul class="checks">${a.verification.evidence.length ? a.verification.evidence.map((v) => `<li class="${v.result === 'pass' ? 'ok' : v.result === 'fail' ? 'no' : 'pending'}">${escapeHtml(v.result)} · ${escapeHtml(v.kind)} · ${escapeHtml(v.ref)} (${escapeHtml(v.date)})</li>`).join('') : '<li class="no">None recorded.</li>'}</ul>
    <div class="sheet-actions">${isLaunchable(a) ? `<button type="button" class="primary" data-open-app="${escapeHtml(a.id)}">${a.readiness.launch === 'new-tab' ? 'Open site in new tab' : 'Open'}</button>` : `<button type="button" disabled>Not launchable (${escapeHtml(STATUS_TEXT[r.effective])})</button>`}</div>`;
  openOverlay('appinfo');
  $('#appinfo-body [data-close]').focus();
};
function evidenceStale(a) {
  const d = a.readiness.evidenceDate; const max = os.registry.evidenceMaxAgeDays || 45;
  return Boolean(d) && (Date.now() - Date.parse(`${d}T00:00:00Z`)) / 86400000 > max;
}
$('#appinfo').addEventListener('click', (e) => {
  const rv = e.target.closest('[data-revoke-app]');
  if (rv) { os.broker.revoke(rv.dataset.revokeApp, 'network.loopback-ai'); os.showInfo(rv.dataset.revokeApp); os.notify('Permission revoked', 'Loopback access removed.', 'info'); return; }
  const b = e.target.closest('[data-open-app]');
  if (b) { closeOverlay('appinfo'); closeOverlay('launcher'); os.openApp(b.dataset.openApp); }
});

// Notification center
$('#btn-notifications').addEventListener('click', () => {
  const c = $('#notif-center'); c.hidden = !c.hidden;
  $('#btn-notifications').setAttribute('aria-expanded', String(!c.hidden));
});
$('#notif-clear').addEventListener('click', () => { os.notifications = []; renderNotifications(); });

// ---------------------------------------------------------------- palette
let paletteItems = [];
let paletteIndex = 0;
function commands() {
  const cmds = [];
  for (const a of os.registry.apps) {
    if (isLaunchable(a)) cmds.push({ label: `Open ${a.name}`, hint: STATUS_TEXT[a.readiness.effective], run: () => os.openApp(a.id), keys: `${a.name} ${a.categories.join(' ')}` });
    cmds.push({ label: `Details: ${a.name}`, hint: 'permissions & evidence', run: () => os.showInfo(a.id), keys: a.name });
    for (const v of a.entry.views || []) if (isLaunchable(a)) cmds.push({ label: `${a.name}: ${v.name}`, hint: 'view', run: () => os.openApp(a.id, { view: v.id }), keys: v.name });
  }
  for (const d of os.library?.documents || []) cmds.push({ label: `Read: ${d.title}`, hint: 'Covenant Library', run: () => os.openDoc(d.id), keys: `${d.title} ${d.path}` });
  for (const w of wm.list()) cmds.push({ label: `Switch to ${w.title}`, hint: 'window', run: () => wm.focus(w.id), keys: w.title });
  cmds.push(
    { label: 'Run registry health check', hint: 'system', run: () => os.openApp('org.aift.system.health', { view: 'run' }) },
    { label: 'Aetherion: connect to this device (127.0.0.1:8796)', hint: 'system', run: () => os.openApp('org.aift.aetherion') },
    { label: 'Tile all windows', hint: 'windows · Alt+Shift+T', run: () => wm.tile() },
    { label: 'Snap focused window left', hint: 'windows · Alt+Shift+←', run: () => wm.focused() && wm.snap(wm.focused(), 'left') },
    { label: 'Snap focused window right', hint: 'windows · Alt+Shift+→', run: () => wm.focused() && wm.snap(wm.focused(), 'right') },
    ...Array.from({ length: WORKSPACES }, (_, i) => ({ label: `Switch to workspace ${i + 1}`, hint: `workspaces · Alt+Shift+${i + 1}`, run: () => wm.setWorkspace(i + 1) })),
    ...Array.from({ length: WORKSPACES }, (_, i) => ({ label: `Move focused window to workspace ${i + 1}`, hint: 'workspaces', run: () => { const id = wm.focused(); if (id) { wm.moveToWorkspace(id, i + 1); wm.setWorkspace(i + 1); wm.focus(id); } } })),
    { label: 'Show desktop (minimize all)', hint: 'windows', run: () => wm.list().forEach((w) => wm.minimize(w.id)) },
    { label: 'Close all windows', hint: 'windows', run: () => wm.list().forEach((w) => wm.close(w.id)) },
    { label: 'Close focused window', hint: 'windows', run: () => wm.focused() && wm.close(wm.focused()) },
    { label: `${os.settings.calm ? 'Turn off' : 'Turn on'} calm mode`, hint: 'accessibility', run: () => os.updateSettings({ calm: !os.settings.calm }) },
    { label: 'Toggle high contrast', hint: 'accessibility', run: () => os.updateSettings({ contrast: document.body.classList.contains('high-contrast') ? 'normal' : 'high' }) },
    { label: 'Open all apps', hint: 'launcher', run: openLauncher },
    { label: 'Return to public site', hint: 'navigation', run: () => { location.href = SITE.href; } },
  );
  return cmds;
}
function renderPalette(q) {
  const t = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
  paletteItems = commands().filter((c) => t.every((x) => `${c.label} ${c.keys || ''} ${c.hint}`.toLowerCase().includes(x))).slice(0, 40);
  paletteIndex = Math.min(paletteIndex, Math.max(0, paletteItems.length - 1));
  $('#palette-list').innerHTML = paletteItems.length ? paletteItems.map((c, i) => `<li role="option" id="pal-${i}" aria-selected="${i === paletteIndex}" data-i="${i}"><span>${escapeHtml(c.label)}</span><small>${escapeHtml(c.hint)}</small></li>`).join('') : '<li class="empty" role="option" aria-disabled="true">No matches</li>';
  $('#palette-input').setAttribute('aria-activedescendant', paletteItems.length ? `pal-${paletteIndex}` : '');
  $(`#pal-${paletteIndex}`)?.scrollIntoView({ block: 'nearest' });
}
function openPalette() {
  if (!os.registry) return;
  openOverlay('palette');
  const i = $('#palette-input'); i.value = ''; paletteIndex = 0; renderPalette(''); i.focus();
}
os.openPalette = openPalette;
function runPalette(i) { const c = paletteItems[i]; if (!c) return; closeOverlay('palette'); c.run(); }
$('#btn-palette').addEventListener('click', openPalette);
$('#palette-input').addEventListener('input', (e) => { paletteIndex = 0; renderPalette(e.target.value); });
$('#palette-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); paletteIndex = Math.min(paletteIndex + 1, paletteItems.length - 1); renderPalette(e.target.value); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); paletteIndex = Math.max(paletteIndex - 1, 0); renderPalette(e.target.value); }
  else if (e.key === 'Enter') { e.preventDefault(); runPalette(paletteIndex); }
});
$('#palette-list').addEventListener('click', (e) => { const li = e.target.closest('[data-i]'); if (li) runPalette(Number(li.dataset.i)); });

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#palette').hidden ? openPalette() : closeOverlay('palette'); }
  else if (e.altKey && e.shiftKey && e.key.toLowerCase() === 'w') { e.preventDefault(); wm.focused() && wm.close(wm.focused()); }
  else if (e.altKey && e.shiftKey && e.key.toLowerCase() === 'm') { e.preventDefault(); wm.focused() && wm.minimize(wm.focused()); }
  else if (e.altKey && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); wm.cycle(); }
  else if (e.altKey && e.shiftKey && /^Digit[1-4]$/.test(e.code)) { e.preventDefault(); wm.setWorkspace(Number(e.code.slice(5))); }
  else if (e.altKey && e.shiftKey && (e.code === 'BracketLeft' || e.code === 'BracketRight')) { e.preventDefault(); os.moveFocusedToWorkspace(e.code === 'BracketLeft' ? -1 : 1); }
  else if (e.altKey && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); wm.focused() && wm.snap(wm.focused(), e.key === 'ArrowLeft' ? 'left' : 'right'); }
  else if (e.altKey && e.shiftKey && e.key === 'ArrowUp') { e.preventDefault(); wm.focused() && wm.toggleMaximize(wm.focused()); }
  else if (e.altKey && e.shiftKey && e.key.toLowerCase() === 't') { e.preventDefault(); wm.tile(); }
  else if (e.key === 'Escape' && !$('#notif-center').hidden) { $('#notif-center').hidden = true; $('#btn-notifications').setAttribute('aria-expanded', 'false'); }
});

os.openDoc = (docId) => {
  os.appState['org.aift.covenant-library'] = { ...(os.appState['org.aift.covenant-library'] || {}), doc: docId };
  const w = wm.findByApp('org.aift.covenant-library')[0];
  if (w) { wm.focus(w.id); os.libraryOpenDoc?.(docId); } else os.openApp('org.aift.covenant-library');
};

// -------------------------------------------------------------------- tray
function renderTray() {
  const net = $('#tray-net');
  net.classList.toggle('ok', os.state.online); net.classList.toggle('bad', !os.state.online);
  net.querySelector('.tray-text').textContent = os.state.online ? 'Online' : 'Offline';
  const ai = $('#tray-ai');
  ai.classList.toggle('ok', os.state.aetherion === 'reachable');
  ai.classList.toggle('bad', os.state.aetherion === 'unreachable' || os.state.aetherion === 'blocked');
  ai.title = `Aetherion: ${os.state.aetherion}${os.state.aetherionDetail ? ` — ${os.state.aetherionDetail}` : ''}`;
}
document.querySelectorAll('.tray-item[data-open]').forEach((b) => b.addEventListener('click', () => os.openApp(b.dataset.open)));
addEventListener('online', () => { os.setState({ online: true }); os.notify('Back online', '', 'info'); });
addEventListener('offline', () => { os.setState({ online: false }); os.notify('Offline', 'Pinned content already loaded stays readable; health checks will fail until you reconnect.', 'warn'); });
function tick() { $('#clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }

// ------------------------------------------------------------------ mobile
function applyMobile() {
  os.mobile = mobileQuery.matches;
  document.body.classList.toggle('mobile', os.mobile);
  if (os.mobile) {
    // Full-screen app mode: only the focused window stays visible.
    const f = wm.focused();
    wm.list().forEach((w) => { if (w.id !== f && w.state !== 'minimized') wm.minimize(w.id); });
  }
  wm.resize(desktopEl.clientWidth || innerWidth, desktopEl.clientHeight || innerHeight);
}
wm.on((ev) => {
  if (os.mobile && ev.type === 'focus' && ev.id) wm.list().forEach((w) => { if (w.id !== ev.id && w.state !== 'minimized') wm.minimize(w.id); });
});
mobileQuery.addEventListener('change', applyMobile);
addEventListener('resize', () => wm.resize(desktopEl.clientWidth || innerWidth, desktopEl.clientHeight || innerHeight));

// -------------------------------------------------------------------- boot
addEventListener('error', (e) => os.state.errors.push(String(e.message)));
addEventListener('unhandledrejection', (e) => os.state.errors.push(String(e.reason?.message || e.reason)));

async function boot() {
  applySettings();
  tick(); setInterval(tick, 15000);
  try {
    const [reg, lib] = await Promise.all([
      fetch(resolveSitePath('os/data/registry.json', SITE), { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(`registry HTTP ${r.status}`); return r.json(); }),
      fetch(resolveSitePath('os/data/library.json', SITE), { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    os.registry = reg; os.library = lib;
  } catch (e) {
    document.body.classList.remove('booting');
    $('#desktop-icons').innerHTML = `<div class="app-error" role="alert"><h2>The app registry could not be loaded</h2><p>${escapeHtml(e.message)}. Nothing can be launched without a verified registry.</p></div>`;
    return;
  }
  os.wallpaper = startWallpaper($('#wallpaper'), resolveSitePath('data/living-universe.json', SITE), !document.body.classList.contains('reduced-motion'));
  renderDesktopIcons();
  renderDock();
  renderTray();
  renderNotifications();
  renderWorkspaces();
  applyMobile();
  navigator.storage?.estimate?.().then((s) => os.setState({ storage: s })).catch(() => {});

  const storage = safeStorage();
  const allowed = (id) => { const a = byId(os.registry, id); return a && isLaunchable(a) && a.readiness.launch !== 'new-tab'; };
  const session = os.settings.restore ? loadSession(storage, allowed) : { windows: [], app: {} };
  os.appState = session.app || {};
  if (session.windows.length) {
    for (const w of session.windows) wm.open(w.appId, { title: byId(os.registry, w.appId).name, view: w.view, x: w.x, y: w.y, w: w.w, h: w.h, state: w.state, ws: w.ws });
    os.state.sessionRestored = session.windows.length;
    if (os.mobile) applyMobile();
    os.notify('Session restored', `${session.windows.length} window${session.windows.length === 1 ? '' : 's'} reopened from your last visit on this device.`, 'info');
  } else {
    os.notify('Welcome to AIFT-OS', `Preview desktop · ${os.registry.byStatus.available} apps available, ${os.registry.count} registered. Press Ctrl+K for commands.`, 'info');
  }
  document.body.classList.remove('booting');
  document.body.dataset.ready = 'true';
}
boot();
