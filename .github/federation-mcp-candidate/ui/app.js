// Booksmith AI web app. Served same-origin by aift-mcp-gateway under a strict
// CSP. It is a standard MCP client: every manuscript action is a JSON-RPC
// tools/call on /mcp/booksmith with the signed-in author's bearer token.
// The token lives in sessionStorage (this tab only); all rendering uses
// textContent and DOM nodes only (no HTML string injection).
const $ = (id) => document.getElementById(id);
const state = { token: sessionStorage.getItem('bs.token'), user: sessionStorage.getItem('bs.user'), book: null, chapter: null, mode: 'signup', rpc: 0, chatCtx: {} };

class ApiError extends Error { constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); } }

async function api(path, { method = 'GET', body } = {}) {
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (state.token) headers.authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'omit', cache: 'no-store' });
  const data = res.status === 202 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) signOut(true);
    throw new ApiError(data?.code || data?.error?.code || `http_${res.status}`, data?.error?.message || data?.error || data?.message || `request failed (${res.status})`);
  }
  return data;
}

async function mcp(method, params) {
  const out = await api('/mcp/booksmith', { method: 'POST', body: { jsonrpc: '2.0', id: ++state.rpc, method, params } });
  if (out.error) throw new ApiError(String(out.error.code), out.error.message);
  return out.result;
}

async function tool(name, args) {
  const r = await mcp('tools/call', { name, arguments: args });
  if (r.isError) throw new ApiError(r.structuredContent?.code || 'tool_error', r.structuredContent?.error || 'tool failed', { current: r.structuredContent?.current });
  return r.structuredContent;
}

function msg(el, text, kind = '') { el.textContent = text; el.className = `msg ${kind}`; }
function el(tag, props = {}, ...kids) { const n = document.createElement(tag); Object.assign(n, props); for (const k of kids) n.append(k); return n; }

// ---------------------------------------------------------------- auth
function setMode(mode) {
  state.mode = mode;
  $('tab-signup').setAttribute('aria-selected', String(mode === 'signup'));
  $('tab-signin').setAttribute('aria-selected', String(mode === 'signin'));
  $('auth-submit').textContent = mode === 'signup' ? 'Create account' : 'Sign in';
  $('password').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
}

async function onAuth(e) {
  e.preventDefault();
  const username = $('username').value.trim().toLowerCase();
  const password = $('password').value;
  const btn = $('auth-submit');
  btn.disabled = true;
  msg($('auth-msg'), state.mode === 'signup' ? 'Creating your account…' : 'Signing in…');
  try {
    if (state.mode === 'signup') await api('/accounts/v1/register', { method: 'POST', body: { username, password } });
    const s = await api('/accounts/v1/login', { method: 'POST', body: { username, password } });
    state.token = s.token; state.user = s.username;
    sessionStorage.setItem('bs.token', s.token); sessionStorage.setItem('bs.user', s.username);
    $('password').value = '';
    await enterStudio();
  } catch (err) {
    msg($('auth-msg'), `${err.message}`, 'err');
  } finally { btn.disabled = false; }
}

function signOut(expired = false) {
  const t = state.token;
  state.token = null; state.user = null; state.book = null; state.chapter = null;
  sessionStorage.removeItem('bs.token'); sessionStorage.removeItem('bs.user');
  if (t && !expired) fetch('/accounts/v1/logout', { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
  $('studio').hidden = true; $('who').hidden = true; $('auth').hidden = false;
  if (expired) msg($('auth-msg'), 'Your session ended; please sign in again.', 'err');
}

async function enterStudio() {
  await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'booksmith-web', version: '1.0.0' } });
  await api('/mcp/booksmith', { method: 'POST', body: { jsonrpc: '2.0', method: 'notifications/initialized' } });
  $('auth').hidden = true; $('studio').hidden = false; $('who').hidden = false;
  $('who-name').textContent = `Signed in as ${state.user}`;
  await loadBooks();
  if (!$('chat-log').children.length) say('ai', 'Hello, I am Aetherion. Say "help" to see what I can do with your books.');
}

// ---------------------------------------------------------------- library
async function loadBooks(selectSlug) {
  const { books } = await tool('booksmith.list_books', {});
  const ul = $('books'); ul.replaceChildren();
  for (const b of books) {
    const btn = el('button', { type: 'button', textContent: `${b.title} (${b.chapters.length})` });
    btn.dataset.slug = b.slug;
    if (state.book?.slug === b.slug) btn.setAttribute('aria-current', 'true');
    btn.addEventListener('click', () => selectBook(b.slug));
    ul.append(el('li', {}, btn));
  }
  if (!books.length) ul.append(el('li', { className: 'muted', textContent: 'No books yet — create one below.' }));
  const want = selectSlug || state.book?.slug;
  if (want && books.some((b) => b.slug === want)) await selectBook(want, true);
}

async function selectBook(slug, quiet = false) {
  const { book } = await tool('booksmith.get_book', { bookSlug: slug });
  state.book = book; state.chatCtx.bookSlug = slug;
  for (const b of $('books').querySelectorAll('button')) b.toggleAttribute('aria-current', b.dataset.slug === slug);
  $('book-panel').hidden = false;
  $('book-title').textContent = book.title;
  const words = book.chapters.reduce((n, c) => n + c.words, 0);
  $('book-meta').textContent = `${book.chapters.length} chapters · ${words} words · ${book.figures} illustrations`;
  const ul = $('chapters'); ul.replaceChildren();
  for (const c of book.chapters) {
    const btn = el('button', { type: 'button', textContent: `${c.title} · ${c.words}w` });
    btn.dataset.slug = c.slug;
    if (state.chapter?.chapterSlug === c.slug) btn.setAttribute('aria-current', 'true');
    btn.addEventListener('click', () => selectChapter(c.slug));
    ul.append(el('li', {}, btn));
  }
  if (!quiet || !state.chapter || !book.chapters.some((c) => c.slug === state.chapter.chapterSlug)) {
    if (book.chapters.length) await selectChapter(state.chapter && book.chapters.some((c) => c.slug === state.chapter.chapterSlug) ? state.chapter.chapterSlug : book.chapters[0].slug);
    else { state.chapter = null; $('editor').hidden = true; $('illustrations').hidden = true; $('editor-hint').hidden = false; }
  }
}

async function selectChapter(slug) {
  const c = await tool('booksmith.get_chapter', { bookSlug: state.book.slug, chapterSlug: slug });
  state.chapter = c;
  for (const b of $('chapters').querySelectorAll('button')) b.toggleAttribute('aria-current', b.dataset.slug === slug);
  $('editor-hint').hidden = true; $('editor').hidden = false; $('illustrations').hidden = false;
  $('chapter-title').value = c.title; $('chapter-text').value = c.text;
  $('save-state').textContent = `Saved · ${c.words} words`;
  await loadFigures();
}

async function onSave(e) {
  e.preventDefault();
  const btn = $('save'); btn.disabled = true;
  try {
    const out = await tool('booksmith.save_chapter', { bookSlug: state.book.slug, chapterSlug: state.chapter.chapterSlug, text: $('chapter-text').value, title: $('chapter-title').value.trim() || state.chapter.title, expectedHash: state.chapter.hash });
    state.chapter = { ...state.chapter, title: out.chapter.title, text: $('chapter-text').value, hash: out.chapter.hash, words: out.chapter.words };
    $('save-state').textContent = `Saved · ${out.chapter.words} words · ${new Date().toLocaleTimeString()}`;
    await selectBook(state.book.slug, true);
  } catch (err) {
    if (err.code === 'BOOKSMITH_CONFLICT' && err.current) {
      $('save-state').textContent = 'This chapter changed elsewhere. The newest saved text is loaded; your unsaved version is appended below it. Merge, then save again.';
      const mine = $('chapter-text').value;
      state.chapter = { ...state.chapter, ...err.current };
      $('chapter-text').value = `${err.current.text}\n\n--- your unsaved version ---\n${mine}`;
    } else $('save-state').textContent = `Not saved: ${err.message}`;
  } finally { btn.disabled = false; }
}

// ---------------------------------------------------------------- illustrations
async function toJpegBase64(file) {
  const bmp = await createImageBitmap(file);
  let scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  for (let attempt = 0; attempt < 8; attempt++) {
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', attempt < 3 ? 0.85 : 0.72));
    if (blob.size <= 380 * 1024) {
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(s);
    }
    scale *= 0.75;
  }
  throw new ApiError('image_too_large', 'could not shrink this picture below 380 KB');
}

async function onFigure(e) {
  e.preventDefault();
  const file = $('figure-file').files[0];
  const caption = $('figure-caption').value.trim();
  if (!file || !caption) return;
  msg($('figure-msg'), 'Preparing illustration…');
  try {
    const b64 = await toJpegBase64(file);
    const { figure } = await tool('booksmith.prepare_figure', { bookSlug: state.book.slug, caption, description: caption, chapterSlug: state.chapter.chapterSlug });
    await tool('booksmith.attach_figure_image', { bookSlug: state.book.slug, figureId: figure.id, imageBase64: b64, chapterSlug: state.chapter.chapterSlug });
    msg($('figure-msg'), 'Illustration added. It appears after this chapter in every export.', 'ok');
    $('figure-form').reset();
    await loadFigures();
    await selectBook(state.book.slug, true);
  } catch (err) { msg($('figure-msg'), err.message, 'err'); }
}

async function loadFigures() {
  const { figures } = await tool('booksmith.list_figures', { bookSlug: state.book.slug });
  const ul = $('figures'); ul.replaceChildren();
  for (const f of figures.filter((x) => !x.chapterSlug || x.chapterSlug === state.chapter?.chapterSlug)) {
    const li = el('li', {}, el('div', { textContent: f.caption }));
    if (f.image) {
      const { figure } = await tool('booksmith.get_figure', { bookSlug: state.book.slug, figureId: f.id });
      if (figure.base64) li.prepend(el('img', { src: `data:image/jpeg;base64,${figure.base64}`, alt: f.caption }));
    } else li.append(el('div', { className: 'muted', textContent: 'Brief only — attach a picture' }));
    ul.append(li);
  }
}

// ---------------------------------------------------------------- exports
async function download(jobId) {
  const { file } = await tool('booksmith.download_export', { jobId });
  const bin = atob(file.base64); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
  const a = el('a', { href: url, download: file.filename }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return file;
}

async function onExport(fmt) {
  if (!state.book) return;
  msg($('export-msg'), `Exporting ${fmt.toUpperCase()}…`);
  try {
    const { job } = await tool('booksmith.request_export', { bookSlug: state.book.slug, format: fmt });
    const file = await download(job.id);
    msg($('export-msg'), `${file.filename} · ${file.sizeBytes} bytes · sha256 ${file.sha256.slice(0, 12)}…`, 'ok');
  } catch (err) { msg($('export-msg'), err.message, 'err'); }
}

// ---------------------------------------------------------------- Aetherion
function say(who, text) {
  const li = el('li', { className: who, textContent: text });
  $('chat-log').append(li); li.scrollIntoView({ block: 'end' });
}

async function onChat(e) {
  e.preventDefault();
  const text = $('chat-input').value.trim();
  if (!text) return;
  $('chat-input').value = '';
  say('me', text);
  try {
    const r = await api('/aetherion/v1/message', { method: 'POST', body: { message: text, context: state.chatCtx } });
    say('ai', r.engine?.llm ? `${r.reply}\n\n(drafted by ${r.engine.model || 'a hosted model'} on Cloudflare Workers AI)` : r.reply);
    const prev = state.chatCtx.bookSlug;
    state.chatCtx = r.context || {};
    if (r.jobId) await download(r.jobId);
    if (r.actions?.some((a) => a.ok) || state.chatCtx.bookSlug !== prev) await loadBooks(state.chatCtx.bookSlug);
    if (state.chapter && state.book && r.actions?.some((a) => (a.tool === 'booksmith.save_chapter' || a.tool === 'booksmith.accept_revision') && a.ok)) await selectChapter(state.chapter.chapterSlug);
  } catch (err) { say('ai', `Error: ${err.message}`); }
}

// ---------------------------------------------------------------- wiring
async function boot() {
  $('tab-signup').addEventListener('click', () => setMode('signup'));
  $('tab-signin').addEventListener('click', () => setMode('signin'));
  $('auth-form').addEventListener('submit', onAuth);
  $('signout').addEventListener('click', () => signOut(false));
  $('new-book').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const b = await tool('booksmith.create_book', { title: $('new-book-title').value.trim() }); $('new-book-title').value = ''; state.chapter = null; await loadBooks(b.slug); }
    catch (err) { alert(err.message); }
  });
  $('new-chapter').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const c = await tool('booksmith.create_chapter', { bookSlug: state.book.slug, title: $('new-chapter-title').value.trim() }); $('new-chapter-title').value = ''; await selectBook(state.book.slug, true); await selectChapter(c.chapterSlug); }
    catch (err) { alert(err.message); }
  });
  $('editor').addEventListener('submit', onSave);
  $('figure-form').addEventListener('submit', onFigure);
  for (const b of document.querySelectorAll('[data-export]')) b.addEventListener('click', () => onExport(b.dataset.export));
  $('chat-form').addEventListener('submit', onChat);
  $('mcp-url').textContent = `${location.origin}/mcp/booksmith`;
  api('/health').then((h) => { $('build').textContent = `Build ${String(h.sourceCommit).slice(0, 12)} · ${h.mcp.tools} MCP tools · ${h.protocol}`; }).catch(() => {});
  if (state.token) { try { await enterStudio(); } catch { signOut(true); } }
}
boot();
