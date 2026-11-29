// Session recovery through localStorage (device-local only).
export const SESSION_KEY = 'aift-os.session.v1';
export const SETTINGS_KEY = 'aift-os.settings.v1';
export const DEFAULT_SETTINGS = Object.freeze({ calm: false, reducedMotion: 'auto', contrast: 'auto', textScale: 1, restore: true });

function safeParse(text) { try { return JSON.parse(text); } catch { return null; } }

export function loadSettings(storage) {
  const s = safeParse(storage?.getItem(SETTINGS_KEY) || 'null') || {};
  const out = { ...DEFAULT_SETTINGS };
  if (typeof s.calm === 'boolean') out.calm = s.calm;
  if (['auto', 'on', 'off'].includes(s.reducedMotion)) out.reducedMotion = s.reducedMotion;
  if (['auto', 'high', 'normal'].includes(s.contrast)) out.contrast = s.contrast;
  if ([1, 1.15, 1.3].includes(s.textScale)) out.textScale = s.textScale;
  if (typeof s.restore === 'boolean') out.restore = s.restore;
  return out;
}
export function saveSettings(storage, settings) { storage?.setItem(SETTINGS_KEY, JSON.stringify(settings)); }

// Keep only windows whose app is still registered and launchable in a window.
export function sanitizeSession(raw, isAllowed) {
  if (!raw || raw.v !== 1 || !Array.isArray(raw.windows)) return { v: 1, windows: [], app: {} };
  const windows = raw.windows
    .filter((w) => w && typeof w.appId === 'string' && isAllowed(w.appId))
    .slice(0, 12)
    .map((w) => ({
      appId: w.appId, title: String(w.title || w.appId).slice(0, 80), view: typeof w.view === 'string' ? w.view : null,
      x: Number(w.x) || 0, y: Number(w.y) || 0, w: Number(w.w) || 800, h: Number(w.h) || 560,
      state: ['normal', 'minimized', 'maximized'].includes(w.state) ? w.state : 'normal',
      ws: [1, 2, 3, 4].includes(w.ws) ? w.ws : 1,
    }));
  const app = raw.app && typeof raw.app === 'object' ? raw.app : {};
  return { v: 1, windows, app };
}
export function loadSession(storage, isAllowed) { return sanitizeSession(safeParse(storage?.getItem(SESSION_KEY) || 'null'), isAllowed); }
export function saveSession(storage, windows, app = {}) { storage?.setItem(SESSION_KEY, JSON.stringify({ v: 1, savedAt: new Date().toISOString(), windows, app })); }
export function clearAll(storage) {
  if (!storage) return;
  const keys = [];
  for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k && k.startsWith('aift-os.')) keys.push(k); }
  keys.forEach((k) => storage.removeItem(k));
}
