// Virtual filesystem for the desktop. Device-local (localStorage), text only,
// with explicit quotas. Paths are absolute, '/'-separated, no '.' or '..'.
// Access goes through the capability broker (filesystem.read / filesystem.write).
export const VFS_KEY = 'aift-os.vfs.v1';
export const MAX_FILE = 256 * 1024;
export const MAX_TOTAL = 2 * 1024 * 1024;
export const MAX_ENTRIES = 500;

export function normalizePath(p) {
  if (typeof p !== 'string' || !p.startsWith('/')) throw new Error('path must be absolute');
  const parts = p.split('/').filter(Boolean);
  for (const s of parts) {
    if (s === '.' || s === '..' || s.length > 120 || /[\u0000-\u001f\\]/.test(s)) throw new Error(`invalid path segment: ${s}`);
  }
  return '/' + parts.join('/');
}
const parentOf = (p) => (p === '/' ? null : p.slice(0, p.lastIndexOf('/')) || '/');

function seed(now) {
  const at = now().toISOString();
  return {
    '/': { type: 'dir', at },
    '/Documents': { type: 'dir', at },
    '/Documents/welcome.md': { type: 'file', at, mime: 'text/markdown', text: '# Welcome to Files\n\nThis is a virtual folder stored only in this browser on this device. Nothing here is uploaded.\n\n- Drag a text file from your computer onto this window to import it.\n- Drag a file onto another app window to send it there (if that app accepts files).\n' },
    '/Notes': { type: 'dir', at },
  };
}

export function createVfs(storage, now = () => new Date()) {
  let tree;
  try { tree = JSON.parse(storage?.getItem(VFS_KEY) || 'null'); } catch { tree = null; }
  if (!tree || typeof tree !== 'object' || tree['/']?.type !== 'dir') tree = seed(now);
  const listeners = new Set();
  const total = () => Object.values(tree).reduce((n, e) => n + (e.text ? e.text.length : 0), 0);
  const save = () => { storage?.setItem(VFS_KEY, JSON.stringify(tree)); listeners.forEach((fn) => fn()); };
  const api = {
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    stat(p) { const e = tree[normalizePath(p)]; return e ? { path: normalizePath(p), type: e.type, at: e.at, mime: e.mime || null, size: e.text ? e.text.length : 0 } : null; },
    list(dir = '/') {
      const d = normalizePath(dir);
      if (tree[d]?.type !== 'dir') throw new Error(`not a folder: ${d}`);
      return Object.keys(tree).filter((k) => k !== d && parentOf(k) === d).sort((a, b) => (tree[a].type === tree[b].type ? a.localeCompare(b) : tree[a].type === 'dir' ? -1 : 1)).map((k) => api.stat(k));
    },
    read(p) { const e = tree[normalizePath(p)]; if (!e || e.type !== 'file') throw new Error(`no such file: ${p}`); return e.text; },
    write(p, text, mime = 'text/plain') {
      const path = normalizePath(p);
      if (typeof text !== 'string') throw new Error('only text files are supported');
      if (text.length > MAX_FILE) throw new Error(`file larger than ${MAX_FILE / 1024} KiB`);
      if (tree[parentOf(path)]?.type !== 'dir') throw new Error(`folder does not exist: ${parentOf(path)}`);
      if (tree[path]?.type === 'dir') throw new Error('a folder has that name');
      const existing = tree[path]?.text?.length || 0;
      if (total() - existing + text.length > MAX_TOTAL) throw new Error('virtual disk is full (2 MiB)');
      if (!tree[path] && Object.keys(tree).length >= MAX_ENTRIES) throw new Error('too many files');
      tree[path] = { type: 'file', at: now().toISOString(), mime, text };
      save(); return api.stat(path);
    },
    mkdir(p) {
      const path = normalizePath(p);
      if (tree[path]) throw new Error('already exists');
      if (tree[parentOf(path)]?.type !== 'dir') throw new Error('parent folder does not exist');
      tree[path] = { type: 'dir', at: now().toISOString() }; save(); return api.stat(path);
    },
    remove(p) {
      const path = normalizePath(p);
      if (path === '/') throw new Error('cannot remove the root folder');
      if (!tree[path]) throw new Error('no such entry');
      for (const k of Object.keys(tree)) if (k === path || k.startsWith(path + '/')) delete tree[k];
      save();
    },
    usage: () => ({ bytes: total(), entries: Object.keys(tree).length, maxBytes: MAX_TOTAL }),
    reset() { tree = seed(now); save(); },
  };
  return api;
}
