// Window manager state (pure, DOM-free so it can be unit tested).
let seq = 0;
export function createWindowManager({ width = 1280, height = 800, minW = 280, minH = 180 } = {}) {
  const wins = new Map();
  let z = 10;
  let focused = null;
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
    for (const w of wins.values()) if (w.state !== 'minimized' && (!best || w.z > best.z)) best = w;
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
      if (w.state === 'minimized') w.state = w.prev?.state === 'maximized' ? 'maximized' : 'normal';
      w.z = ++z; focused = id; emit('focus', id);
    },
    move(id, x, y) { const w = wins.get(id); if (!w || w.state === 'maximized') return; w.x = x; w.y = y; clamp(w); emit('move', id); },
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
      const list = api.list().filter((w) => w.state !== 'minimized');
      if (list.length > 1) api.focus(list[0].id);
    },
    serialize() {
      return api.list().map(({ id, appId, title, view, x, y, w, h, state }) => ({ id, appId, title, view, x, y, w, h, state }));
    },
  };
  return api;
}
