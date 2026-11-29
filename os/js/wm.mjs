// Window manager state (pure, DOM-free so it can be unit tested).
let seq = 0;
export const WORKSPACES = 4;
export function createWindowManager({ width = 1280, height = 800, minW = 280, minH = 180 } = {}) {
  const wins = new Map();
  let z = 10;
  let focused = null;
  let workspace = 1;
  const listeners = new Set();
  const area = { width, height };
  const emit = (type, id) => listeners.forEach((fn) => fn({ type, id }));

  function clamp(w) {
    w.w = Math.max(minW, Math.min(w.w, area.width));
    w.h = Math.max(minH, Math.min(w.h, area.height));
    w.x = Math.max(-(w.w - 80), Math.min(w.x, area.width - 80));
    w.y = Math.max(0, Math.min(w.y, area.height - 40));
    return w;
  }
  function topVisible() {
    let best = null;
    for (const w of wins.values()) if (w.ws === workspace && w.state !== 'minimized' && (!best || w.z > best.z)) best = w;
    return best ? best.id : null;
  }
  const api = {
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    resize(width2, height2) { area.width = width2; area.height = height2; wins.forEach(clamp); emit('resize'); },
    open(appId, opts = {}) {
      const n = wins.size;
      const id = opts.id || `w${++seq}-${Date.now().toString(36)}`;
      const w = clamp({
        id, appId, title: opts.title || appId, view: opts.view || null,
        x: opts.x ?? 60 + (n % 6) * 36, y: opts.y ?? 40 + (n % 6) * 30,
        w: opts.w ?? Math.min(900, area.width - 40), h: opts.h ?? Math.min(620, area.height - 60),
        state: opts.state || 'normal', z: ++z, prev: null,
        ws: Number.isInteger(opts.ws) && opts.ws >= 1 && opts.ws <= WORKSPACES ? opts.ws : workspace, tile: null,
      });
      wins.set(id, w);
      emit('open', id);
      if (w.state !== 'minimized') api.focus(id);
      return id;
    },
    get(id) { return wins.get(id) || null; },
    list() { return [...wins.values()].sort((a, b) => a.z - b.z); },
    findByApp(appId) { return [...wins.values()].filter((w) => w.appId === appId); },
    focused() { return focused; },
    focus(id) {
      const w = wins.get(id); if (!w) return;
      if (w.ws !== workspace) { workspace = w.ws; emit('workspace'); }
      if (w.state === 'minimized') w.state = w.prev?.state === 'maximized' ? 'maximized' : 'normal';
      w.z = ++z; focused = id; emit('focus', id);
    },
    move(id, x, y) { const w = wins.get(id); if (!w || w.state === 'maximized') return; w.x = x; w.y = y; w.tile = null; clamp(w); emit('move', id); },
    moveBy(id, dx, dy) { const w = wins.get(id); if (w) api.move(id, w.x + dx, w.y + dy); },
    setSize(id, ww, hh) { const w = wins.get(id); if (!w || w.state === 'maximized') return; w.w = ww; w.h = hh; clamp(w); emit('move', id); },
    setView(id, view) { const w = wins.get(id); if (w) { w.view = view; emit('view', id); } },
    minimize(id) {
      const w = wins.get(id); if (!w) return;
      w.prev = { state: w.state }; w.state = 'minimized';
      if (focused === id) focused = topVisible();
      emit('minimize', id); if (focused) emit('focus', focused);
    },
    toggleMaximize(id) {
      const w = wins.get(id); if (!w) return;
      w.state = w.state === 'maximized' ? 'normal' : 'maximized';
      api.focus(id); emit('maximize', id);
    },
    close(id) {
      if (!wins.delete(id)) return;
      if (focused === id) focused = topVisible();
      emit('close', id); if (focused) emit('focus', focused);
    },
    cycle() {
      const list = api.visible().filter((w) => w.state !== 'minimized');
      if (list.length > 1) api.focus(list[0].id);
    },
    // ----- workspaces
    workspace: () => workspace,
    visible() { return api.list().filter((w) => w.ws === workspace); },
    setWorkspace(n) {
      if (!Number.isInteger(n) || n < 1 || n > WORKSPACES || n === workspace) return;
      workspace = n; focused = topVisible(); emit('workspace'); if (focused) emit('focus', focused);
    },
    moveToWorkspace(id, n) {
      const w = wins.get(id); if (!w || !Number.isInteger(n) || n < 1 || n > WORKSPACES) return;
      w.ws = n; if (focused === id && n !== workspace) focused = topVisible(); emit('move', id);
    },
    // ----- tiling: snap one window to a half, or tile every visible window
    snap(id, side) {
      const w = wins.get(id); if (!w) return;
      const half = Math.floor(area.width / 2);
      const geo = { left: [0, 0, half, area.height], right: [half, 0, area.width - half, area.height],
        top: [0, 0, area.width, Math.floor(area.height / 2)], bottom: [0, Math.floor(area.height / 2), area.width, area.height - Math.floor(area.height / 2)] }[side];
      if (!geo) return;
      if (w.state !== 'normal') w.state = 'normal';
      [w.x, w.y, w.w, w.h] = geo; w.tile = side; clamp(w); api.focus(id); emit('move', id);
    },
    tile() {
      const list = api.visible().filter((w) => w.state !== 'minimized');
      const n = list.length; if (!n) return;
      const cols = Math.ceil(Math.sqrt(n)); const rows = Math.ceil(n / cols);
      const cw = Math.floor(area.width / cols); const ch = Math.floor(area.height / rows);
      list.forEach((w, i) => {
        w.state = 'normal'; w.tile = 'grid';
        w.x = (i % cols) * cw; w.y = Math.floor(i / cols) * ch; w.w = cw; w.h = ch; clamp(w);
      });
      emit('tile');
    },
    serialize() {
      return api.list().map(({ id, appId, title, view, x, y, w, h, state, ws }) => ({ id, appId, title, view, x, y, w, h, state, ws }));
    },
  };
  return api;
}
