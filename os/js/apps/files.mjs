// Files: the AIFT-OS virtual folder (device-local, text only). Access goes
// through ctx.vfs, which the capability broker gates on filesystem.read/write.
import { escapeHtml } from '../markdown.mjs';

const TEXT_TYPES = /^(text\/|application\/(json|xml|javascript|x-yaml|yaml|toml))/;
const TEXT_EXT = /\.(txt|md|markdown|json|csv|tsv|yaml|yml|toml|xml|html|css|js|mjs|py|sh|tex|log)$/i;

export async function mount(body, ctx) {
  const { os } = ctx;
  const vfs = ctx.vfs;
  body.classList.add('fs');
  let cwd = ctx.appState().cwd || '/Documents';
  try { vfs.list(cwd); } catch { cwd = '/'; }
  let editing = null;
  body.innerHTML = `
    <div class="fs-bar" role="toolbar" aria-label="Files">
      <button type="button" data-a="up" aria-label="Up one folder">↑</button>
      <nav class="fs-crumbs" aria-label="Folder path"></nav>
      <button type="button" data-a="newfile">New file</button><button type="button" data-a="newdir">New folder</button>
      <label class="fs-import">Import<input type="file" multiple accept=".txt,.md,.json,.csv,.yaml,.yml,.toml,.xml,.tex,.log,text/*"></label>
    </div>
    <div class="fs-main"><ul class="fs-list" aria-label="Folder contents"></ul>
      <section class="fs-edit" hidden><div class="fs-edit-bar"><strong class="fs-name"></strong><button type="button" data-a="save" class="primary">Save</button><button type="button" data-a="download">Download</button><button type="button" data-a="closeedit">Close</button></div>
        <label class="sr-only" for="fs-ta-${ctx.winId}">File contents</label><textarea id="fs-ta-${ctx.winId}" spellcheck="false"></textarea></section></div>
    <p class="fs-drop-hint small muted">Drop text files here to import. Drag a file onto another window to send it. <span class="fs-usage"></span></p>`;
  const list = body.querySelector('.fs-list');
  const editor = body.querySelector('.fs-edit');
  const ta = editor.querySelector('textarea');
  const join = (dir, name) => (dir === '/' ? '' : dir) + '/' + name;
  function render() {
    const crumbs = cwd.split('/').filter(Boolean);
    body.querySelector('.fs-crumbs').innerHTML = `<button type="button" data-cd="/">/</button>${crumbs.map((c, i) => `<button type="button" data-cd="/${escapeHtml(crumbs.slice(0, i + 1).join('/'))}">${escapeHtml(c)}</button>`).join('<span>/</span>')}`;
    let items = [];
    try { items = vfs.list(cwd); } catch (e) { os.notify('Files', e.message, 'error'); }
    list.innerHTML = items.length ? items.map((it) => `<li draggable="${it.type === 'file'}" data-path="${escapeHtml(it.path)}" data-type="${it.type}"><button type="button" class="fs-open">${it.type === 'dir' ? '🗀' : '🗎'} ${escapeHtml(it.path.split('/').pop())}</button><small>${it.type === 'file' ? `${it.size} B` : 'folder'}</small><button type="button" class="fs-del" aria-label="Delete ${escapeHtml(it.path.split('/').pop())}">✕</button></li>`).join('') : '<li class="empty">Empty folder.</li>';
    const u = vfs.usage();
    body.querySelector('.fs-usage').textContent = `${(u.bytes / 1024).toFixed(1)} KiB of ${u.maxBytes / 1048576} MiB used.`;
    ctx.appState({ cwd });
  }
  function open(path) {
    const st = vfs.stat(path); if (!st) return;
    if (st.type === 'dir') { cwd = st.path; render(); return; }
    editing = st.path; editor.hidden = false;
    editor.querySelector('.fs-name').textContent = st.path;
    ta.value = vfs.read(st.path); ta.focus();
  }
  async function importFiles(fileList) {
    for (const f of fileList) {
      if (!(TEXT_TYPES.test(f.type) || TEXT_EXT.test(f.name))) { os.notify('Not imported', `${f.name}: only text files are supported.`, 'warn'); continue; }
      try { vfs.write(join(cwd, f.name.replace(/[\\/]/g, '_').slice(0, 120)), await f.text(), f.type || 'text/plain'); os.notify('Imported', f.name, 'info'); } catch (e) { os.notify('Not imported', `${f.name}: ${e.message}`, 'error'); }
    }
    render();
  }
  body.addEventListener('click', (e) => {
    const cd = e.target.closest('[data-cd]'); if (cd) { cwd = cd.dataset.cd; render(); return; }
    const li = e.target.closest('li[data-path]');
    if (e.target.closest('.fs-del') && li) { if (confirm(`Delete ${li.dataset.path}?`)) { try { vfs.remove(li.dataset.path); } catch (err) { os.notify('Files', err.message, 'error'); } if (editing?.startsWith(li.dataset.path)) { editor.hidden = true; editing = null; } render(); } return; }
    if (e.target.closest('.fs-open') && li) { open(li.dataset.path); return; }
    const a = e.target.closest('[data-a]')?.dataset.a;
    try {
      if (a === 'up') { cwd = cwd.split('/').slice(0, -1).join('/') || '/'; render(); }
      if (a === 'newfile') { const n = prompt('File name', 'note.md'); if (n) { const p = join(cwd, n.replace(/\//g, '_')); vfs.write(p, ''); render(); open(p); } }
      if (a === 'newdir') { const n = prompt('Folder name', 'New folder'); if (n) { vfs.mkdir(join(cwd, n.replace(/\//g, '_'))); render(); } }
      if (a === 'save' && editing) { vfs.write(editing, ta.value, vfs.stat(editing)?.mime || 'text/plain'); render(); os.notify('Saved', editing, 'info'); }
      if (a === 'closeedit') { editor.hidden = true; editing = null; }
      if (a === 'download' && editing) {
        const url = URL.createObjectURL(new Blob([ta.value], { type: 'text/plain' }));
        const link = document.createElement('a'); link.href = url; link.download = editing.split('/').pop(); link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (err) { os.notify('Files', err.message, 'error'); }
  });
  body.querySelector('.fs-import input').addEventListener('change', (e) => importFiles(e.target.files));
  list.addEventListener('dragstart', (e) => {
    const li = e.target.closest('li[data-type="file"]'); if (!li) return;
    e.dataTransfer.setData('application/x-aift-file', li.dataset.path);
    e.dataTransfer.setData('text/plain', li.dataset.path);
    e.dataTransfer.effectAllowed = 'copy';
  });
  body.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); body.classList.add('drop'); } });
  body.addEventListener('dragleave', () => body.classList.remove('drop'));
  body.addEventListener('drop', (e) => { if (e.dataTransfer.files?.length) { e.preventDefault(); e.stopPropagation(); body.classList.remove('drop'); importFiles(e.dataTransfer.files); } });
  ctx.subscribe('file.open', (m) => { if (typeof m?.path === 'string') { try { cwd = m.path.split('/').slice(0, -1).join('/') || '/'; render(); open(m.path); } catch (e) { os.notify('Files', e.message, 'error'); } } });
  vfs.onChange(render);
  render();
}
