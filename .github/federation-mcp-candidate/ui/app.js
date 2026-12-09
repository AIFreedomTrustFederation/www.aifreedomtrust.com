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
  const requestToken = state.token;
  if (requestToken) headers.authorization = `Bearer ${requestToken}`;
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'omit', cache: 'no-store' });
  const data = res.status === 202 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && requestToken && state.token === requestToken && !['invalid_password', 'invalid_credentials'].includes(data?.code)) signOut(true);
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
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const countWords = (s) => (String(s).match(/\S+/g) || []).length;
const narrow = () => matchMedia('(max-width: 900px)').matches;

// ---------------------------------------------------------------- appearance, focus, rooms
// Paper / night follows the system setting until the author chooses; the choice
// is remembered for this tab only (sessionStorage), like the session itself.
function currentAppearance() {
  return document.documentElement.dataset.appearance || (matchMedia('(prefers-color-scheme: light)').matches ? 'paper' : 'night');
}
function applyAppearance(mode) {
  if (mode) document.documentElement.dataset.appearance = mode;
  const next = currentAppearance() === 'paper' ? 'night' : 'paper';
  const b = $('appearance-toggle');
  b.textContent = next === 'paper' ? 'Paper' : 'Night';
  b.setAttribute('aria-label', `Switch to the ${next} appearance`);
}
function toggleAppearance() {
  const mode = currentAppearance() === 'paper' ? 'night' : 'paper';
  try { sessionStorage.setItem('bs.appearance', mode); } catch { /* private mode */ }
  applyAppearance(mode);
}
function setFocus(on) {
  $('studio').toggleAttribute('data-focus', on);
  $('focus-toggle').setAttribute('aria-pressed', String(on));
  if (on) { setRoom('desk'); if (!$('editor').hidden) $('chapter-text').focus(); }
}
function setRoom(room) {
  $('studio').dataset.room = room;
  for (const b of document.querySelectorAll('[data-room-tab]')) b.setAttribute('aria-pressed', String(b.dataset.roomTab === room));
}

// ---------------------------------------------------------------- auth
function setMode(mode) {
  state.mode = mode;
  const recovering = mode === 'recover';
  $('auth-form').hidden = recovering; $('recover-form').hidden = !recovering;
  document.querySelector('#auth .tabs').hidden = recovering;
  $('consent').hidden = mode !== 'signup'; $('recover-row').hidden = mode !== 'signin';
  if (!recovering) $('recover-form').reset();
  resetReveals($('auth'));
  $('tab-signup').setAttribute('aria-selected', String(mode === 'signup'));
  $('tab-signin').setAttribute('aria-selected', String(mode === 'signin'));
  // Roving tabindex: only the selected tab is in the Tab order; arrows move between tabs.
  $('tab-signup').tabIndex = mode === 'signup' ? 0 : -1;
  $('tab-signin').tabIndex = mode === 'signup' ? -1 : 0;
  $('auth-submit').textContent = mode === 'signup' ? 'Create account' : 'Sign in';
  $('password').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  $('password-generate').hidden = mode !== 'signup';
  $('password').value = '';
  setReveal(false);
  $('password-help').textContent = 'Your device’s password manager can save and fill this.';
}

// Every secret field returns to masked whenever a form is left, reset or reopened.
function resetReveals(scope) {
  for (const b of scope.querySelectorAll('[data-reveal]')) {
    $(b.dataset.reveal).type = 'password';
    b.textContent = 'Show'; b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', `Show ${b.dataset.revealLabel || 'password'}`);
  }
}

// Show/hide the password inside its field; the accessible name always says what pressing does.
function setReveal(show) {
  $('password').type = show ? 'text' : 'password';
  $('password-visibility').textContent = show ? 'Hide' : 'Show';
  $('password-visibility').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  $('password-visibility').setAttribute('aria-pressed', String(show));
}

// Human check (Cloudflare Turnstile, FIAM-03 III). Inert unless the server
// reports state "enforced" with a site key; then the CSP allows
// challenges.cloudflare.com for script and frame only. Tokens are single-use:
// each protected request gets a fresh one, and the widget is reset after use.
const human = { siteKey: null, ready: null, widgets: {} };
function loadTurnstile() {
  if (human.ready) return human.ready;
  human.ready = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true; s.onload = () => resolve(window.turnstile); s.onerror = () => reject(new Error('The human check could not load. Check your connection and try again.'));
    document.head.append(s);
  });
  return human.ready;
}
async function humanToken(container, action) {
  if (!human.siteKey) return undefined;
  const ts = await loadTurnstile();
  const el = $(container); el.hidden = false;
  const w = human.widgets[container];
  if (!w || w.action !== action) {
    if (w) ts.remove(w.id);
    human.widgets[container] = { action, id: ts.render(el, { sitekey: human.siteKey, action }) };
  }
  const { id } = human.widgets[container];
  for (let i = 0; i < 240; i++) { // up to 60 s, for an interactive check
    const t = ts.getResponse(id);
    if (t) return t;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Complete the human check, then try again.');
}
function humanReset(container) {
  const w = human.widgets[container];
  if (w && window.turnstile) window.turnstile.reset(w.id);
}
async function initHumanCheck() {
  try {
    const c = await api('/accounts/v1/config');
    if (c?.turnstile?.state === 'enforced' && c.turnstile.siteKey) { human.siteKey = c.turnstile.siteKey; await loadTurnstile(); }
  } catch { /* the server enforces; a missing token is refused there */ }
}

// Recovery: the key goes straight from the field into one POST body. It is never
// stored, logged, put in a URL or kept in state, and the form is cleared at once.
async function onRecover(e) {
  e.preventDefault();
  const form = $('recover-form');
  const key = $('recover-key').value.replace(/\s+/g, '');
  const next = $('recover-password').value;
  if (!/^[A-Za-z0-9_-]{43}$/.test(key)) { msg($('recover-msg'), 'A recovery key is 43 letters, digits, hyphens and underscores. Check for a missing or extra character.', 'err'); $('recover-key').focus(); return; }
  if (next !== $('recover-confirm').value) { msg($('recover-msg'), 'The new passwords do not match.', 'err'); $('recover-confirm').focus(); return; }
  const btn = $('recover-submit'); btn.disabled = true;
  msg($('recover-msg'), 'Resetting your password…');
  try {
    const turnstileToken = await humanToken('turnstile-recover', 'recover');
    await api('/accounts/v1/recover-password', { method: 'POST', body: { recoveryKey: key, newPassword: next, turnstileToken } });
    form.reset();
    history.replaceState(null, '', location.pathname);
    setMode('signin');
    msg($('auth-msg'), 'Your password has been reset and every device was signed out. Sign in with your new password. Your recovery key has now been used; create a new one in Account security.', 'ok');
    $('username').focus();
  } catch (err) {
    $('recover-key').value = '';
    const text = err.code === 'invalid_recovery_key' ? 'That recovery key is not valid or has already been used.'
      : err.code === 'not_found' || err.code === 'http_404' ? 'Account recovery is not available on this server yet.' : err.message;
    msg($('recover-msg'), text, 'err');
  } finally { humanReset('turnstile-recover'); btn.disabled = false; }
}

async function onAuth(e) {
  e.preventDefault();
  const username = $('username').value.trim().toLowerCase();
  const password = $('password').value;
  const btn = $('auth-submit');
  btn.disabled = true;
  msg($('auth-msg'), state.mode === 'signup' ? 'Creating your account…' : 'Signing in…');
  try {
    if (state.mode === 'signup') {
      const turnstileToken = await humanToken('turnstile-auth', 'register');
      await api('/accounts/v1/register', { method: 'POST', body: { username, password, turnstileToken } });
    }
    const s = await api('/accounts/v1/login', { method: 'POST', body: { username, password, turnstileToken: await humanToken('turnstile-auth', 'login') } });
    state.token = s.token; state.user = s.username;
    sessionStorage.setItem('bs.token', s.token); sessionStorage.setItem('bs.user', s.username);
    $('password').value = '';
    await enterStudio();
  } catch (err) {
    msg($('auth-msg'), `${err.message}`, 'err');
  } finally { humanReset('turnstile-auth'); btn.disabled = false; }
}

let signingOut = false;
let securityPending = false;
let sessionListRequest = 0;
async function signOut(expired = false, notice = '') {
  if (signingOut) return;
  signingOut = true;
  ++sessionListRequest;
  if (notice || expired) sessionStorage.setItem('bs.logoutWarning', notice || 'Your session ended. Sign in again.');
  const t = state.token;
  state.token = null; state.user = null; state.book = null; state.chapter = null;
  sessionStorage.removeItem('bs.token'); sessionStorage.removeItem('bs.user');
  setFocus(false);
  $('studio').hidden = true; $('who').hidden = true; $('focus-toggle').hidden = true; $('auth').hidden = true;
  $('security-dialog').close();
  $('security-revoke').reset(); $('security-password').reset();
  $('security-sessions').replaceChildren();
  if (t && !expired) {
    try {
      const res = await fetch('/accounts/v1/logout', { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: '{}', cache: 'no-store', credentials: 'omit', keepalive: true, signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error('revocation not confirmed');
    } catch { sessionStorage.setItem('bs.logoutWarning', 'Signed out on this device, but server-side revocation could not be confirmed. Sign in and revoke other sessions when the service is available.'); }
  }
  // Clear the entire document and its in-memory manuscript/chat state on logout.
  // replace() also prevents back navigation to this authenticated document.
  location.replace('/login');
}

async function refreshSessions() {
  const request = ++sessionListRequest;
  const result = await api('/accounts/v1/sessions');
  if (request !== sessionListRequest || signingOut || !$('security-dialog').open) return;
  const list = $('security-sessions');
  list.replaceChildren();
  for (const s of result.sessions) {
    list.append(el('li', { className: s.current ? 'current' : '' },
      el('b', { textContent: s.current ? 'This browser' : 'Another session' }),
      el('span', { textContent: `Expires ${new Date(s.expiresAt).toLocaleString()}` })));
  }
}

const SCOPE_TEXT = { 'booksmith:read': 'Read your books', 'booksmith:write': 'Write and edit your books', 'booksmith:export': 'Export your books' };
async function refreshAccount() {
  const me = await api('/accounts/v1/me');
  if (signingOut || !$('security-dialog').open) return;
  $('security-account').textContent = `Signed in as ${me.username}${me.createdAt ? ` · member since ${new Date(me.createdAt).toLocaleDateString()}` : ''}`;
  const apps = $('security-apps'); apps.replaceChildren();
  apps.append(el('li', {}, el('b', { textContent: 'Booksmith AI' }),
    el('span', { textContent: (me.scopes || []).map((x) => SCOPE_TEXT[x] || x).join(' · ') || 'No permissions' })));
  showRecoveryStatus(me.recoveryKey);
}
function showRecoveryStatus(rk) {
  const chip = $('recovery-state');
  const supported = !!rk && typeof rk.enrolled === 'boolean';
  $('recovery-form').hidden = !supported || !$('recovery-reveal').hidden;
  if (!supported) { chip.textContent = 'Not yet available'; chip.className = 'state'; return; }
  chip.textContent = rk.enrolled ? `Set up${rk.createdAt ? ` ${new Date(rk.createdAt).toLocaleDateString()}` : ''}` : 'Not set up';
  chip.className = rk.enrolled ? 'state on' : 'state warn';
  $('recovery-enroll').textContent = rk.enrolled ? 'Replace recovery key' : 'Create a recovery key';
  $('recovery-revoke').hidden = !rk.enrolled;
}
function clearRecoveryReveal() {
  $('recovery-key').textContent = '';
  setKeyShown(false);
  $('recovery-reveal').hidden = true;
}
// The key is disclosed only when the author asks; focus then moves to it so a
// screen reader reads it on request, never as an unsolicited announcement.
function setKeyShown(show) {
  $('recovery-key').hidden = !show; $('recovery-key-hint').hidden = show;
  $('recovery-show').textContent = show ? 'Hide key' : 'Show key';
  $('recovery-show').setAttribute('aria-expanded', String(show));
}
async function onRecoveryKey(e) {
  e.preventDefault();
  if (securityPending || signingOut) return;
  const form = e.currentTarget;
  const op = e.submitter?.value === 'revoke' ? 'revoke' : 'enroll';
  const password = new FormData(form).get('password');
  form.reset();
  securityPending = true;
  try {
    if (op === 'enroll') {
      const out = await api('/accounts/v1/enroll-recovery-key', { method: 'POST', body: { password } });
      $('recovery-key').textContent = out.recoveryKey;
      setKeyShown(false);
      $('recovery-reveal').hidden = false; form.hidden = true;
      msg($('security-message'), 'A new recovery key was created. Any earlier key no longer works.', 'ok');
      $('recovery-show').focus();
    } else {
      await api('/accounts/v1/revoke-recovery-key', { method: 'POST', body: { password } });
      msg($('security-message'), 'Your recovery key was removed. Without one, a forgotten password cannot be recovered.', 'ok');
    }
    await refreshAccount();
  } catch (err) {
    msg($('security-message'), err.code === 'http_404' || err.code === 'not_found' ? 'Recovery keys are not available on this server yet.' : err.message, 'err');
  } finally { securityPending = false; }
}
async function onDeleteAccount(e) {
  e.preventDefault();
  if (securityPending || signingOut) return;
  const form = e.currentTarget;
  const data = new FormData(form);
  form.reset();
  if (String(data.get('confirmName')).trim().toLowerCase() !== state.user) { msg($('security-message'), 'Type your username exactly to confirm deletion.', 'err'); return; }
  securityPending = true;
  const buttons = [...$('security-dialog').querySelectorAll('button')];
  buttons.forEach((b) => { b.disabled = true; });
  try {
    await api('/accounts/v1/delete', { method: 'POST', body: { password: data.get('password') } });
    signOut(true, 'Your account and all of its manuscripts were deleted.');
  } catch (err) {
    msg($('security-message'), err.message, 'err');
    buttons.forEach((b) => { b.disabled = false; });
  } finally { securityPending = false; }
}

async function openSecurity() {
  msg($('security-message'), '');
  $('security-dialog').showModal();
  try { await Promise.all([refreshSessions(), refreshAccount()]); }
  catch (err) { msg($('security-message'), err.message, 'err'); }
}

async function securitySubmit(e, change) {
  e.preventDefault();
  const form = e.currentTarget;
  const data = new FormData(form);
  if (securityPending || signingOut) return;
  const buttons = [...$('security-dialog').querySelectorAll('button')];
  const all = e.submitter?.name === 'all';
  if (change && data.get('newPassword') !== data.get('confirmation')) {
    msg($('security-message'), 'The new passwords do not match.', 'err');
    return;
  }
  if ((change || all) && isDirty() && !confirm('Your manuscript has unsaved edits. Sign out anyway?')) return;
  securityPending = true;
  ++sessionListRequest;
  $('studio').inert = true;
  buttons.forEach(b => { b.disabled = true; });
  try {
    if (change) {
      await api('/accounts/v1/change-password', { method: 'POST', body: {
        currentPassword: data.get('currentPassword'), newPassword: data.get('newPassword'),
      } });
    } else {
      await api('/accounts/v1/revoke-sessions', { method: 'POST', body: {
        password: data.get('password'), includeCurrent: all,
      } });
    }
    if (change || all) {
      signOut(true, change ? 'Password changed. Sign in with your new password.' : 'All sessions have been revoked. Sign in again.');
    } else {
      msg($('security-message'), 'Other sessions have been revoked.', 'ok');
      try { await refreshSessions(); }
      catch { if (!signingOut) msg($('security-message'), 'Other sessions have been revoked. The session list could not be refreshed.', 'ok'); }
    }
  } catch (err) { if (!signingOut) msg($('security-message'), err.message, 'err'); }
  finally {
    form.reset();
    securityPending = false;
    if (!signingOut) {
      $('studio').inert = false;
      buttons.forEach(b => { b.disabled = false; });
    }
  }
}

async function enterStudio() {
  await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'booksmith-web', version: '1.0.0' } });
  await api('/mcp/booksmith', { method: 'POST', body: { jsonrpc: '2.0', method: 'notifications/initialized' } });
  $('auth').hidden = true; $('welcome').hidden = true; $('studio').hidden = false; $('who').hidden = false; $('focus-toggle').hidden = false;
  document.body.dataset.view = 'studio'; document.title = 'Booksmith AI — the author’s studio';
  $('who-name').textContent = `Signed in as ${state.user}`;
  await loadBooks();
  setRoom(state.chapter ? 'desk' : 'library');
  if (!$('chat-log').children.length) say('ai', 'Hello, I am Aetherion. Open a book and tell me what you would like to do, or say "help" to see what I can do with your books.');
}

// ---------------------------------------------------------------- library
async function loadBooks(selectSlug) {
  const { books } = await tool('booksmith.list_books', {});
  const ul = $('books'); ul.replaceChildren();
  for (const b of books) {
    const btn = el('button', { type: 'button' }, el('span', { className: 't', textContent: b.title }), el('span', { className: 'n', textContent: plural(b.chapters.length, 'chapter') }));
    btn.dataset.slug = b.slug;
    if (state.book?.slug === b.slug) btn.setAttribute('aria-current', 'true');
    btn.addEventListener('click', () => selectBook(b.slug));
    ul.append(el('li', {}, btn));
  }
  if (!books.length) ul.append(el('li', { className: 'muted', textContent: 'No books yet. Your shelf is waiting: give your first book a title below.' }));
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
  $('book-meta').textContent = `${plural(book.chapters.length, 'chapter')} · ${plural(words, 'word')} · ${plural(book.figures, 'illustration')}`;
  const ul = $('chapters'); ul.replaceChildren();
  book.chapters.forEach((c, i) => {
    const btn = el('button', { type: 'button' }, el('span', { className: 'no', textContent: String(i + 1).padStart(2, '0') }), el('span', { className: 't', textContent: c.title }), el('span', { className: 'w', textContent: plural(c.words, 'word') }));
    btn.dataset.slug = c.slug;
    if (state.chapter?.chapterSlug === c.slug) btn.setAttribute('aria-current', 'true');
    btn.addEventListener('click', async () => { await selectChapter(c.slug); setRoom('desk'); if (narrow()) scrollTo({ top: 0 }); });
    ul.append(el('li', {}, btn));
  });
  numberChapter();
  if (!quiet || !state.chapter || !book.chapters.some((c) => c.slug === state.chapter.chapterSlug)) {
    if (book.chapters.length) await selectChapter(state.chapter && book.chapters.some((c) => c.slug === state.chapter.chapterSlug) ? state.chapter.chapterSlug : book.chapters[0].slug);
    else { state.chapter = null; $('editor').hidden = true; $('illustrations').hidden = true; $('editor-hint').hidden = false; }
  }
}

// Chapter loads can overlap (creating a chapter reloads the book, which opens a
// chapter, and then opens the new one). Only the newest load may update the
// editor, and a late load never overwrites unsaved edits to the same chapter:
// the editor keeps the author's text and the hash it was based on, so saving
// still detects a real concurrent change through expectedHash.
let chapterLoadSeq = 0;
async function selectChapter(slug) {
  const seq = ++chapterLoadSeq;
  const c = await tool('booksmith.get_chapter', { bookSlug: state.book.slug, chapterSlug: slug });
  if (seq !== chapterLoadSeq) return;
  if (state.chapter && state.chapter.chapterSlug === slug && !$('editor').hidden && isDirty()) return;
  state.chapter = c;
  for (const b of $('chapters').querySelectorAll('button')) b.toggleAttribute('aria-current', b.dataset.slug === slug);
  $('editor-hint').hidden = true; $('editor').hidden = false; $('illustrations').hidden = false;
  $('chapter-title').value = c.title; $('chapter-text').value = c.text;
  $('save-state').textContent = `Saved · ${c.words} words`; $('save-state').classList.remove('dirty');
  numberChapter(); liveCount();
  await loadFigures();
}

function numberChapter() {
  if (!state.book || !state.chapter) return;
  const i = state.book.chapters.findIndex((c) => c.slug === state.chapter.chapterSlug);
  $('chapter-no').textContent = i < 0 ? '' : `Chapter ${i + 1} of ${state.book.chapters.length}`;
}

// Live word count and an honest unsaved marker while the author types.
function liveCount() {
  const text = $('chapter-text').value; const n = countWords(text);
  $('live-count').textContent = n ? `${plural(n, 'word')} · about ${Math.max(1, Math.round(n / 230))} min read` : 'A blank page';
  const dirty = !!state.chapter && (text !== state.chapter.text || $('chapter-title').value.trim() !== state.chapter.title);
  if (dirty) { $('save-state').textContent = 'Unsaved changes'; $('save-state').classList.add('dirty'); }
  else if ($('save-state').classList.contains('dirty')) { $('save-state').textContent = `Saved · ${state.chapter.words} words`; $('save-state').classList.remove('dirty'); }
}
const isDirty = () => $('save-state').classList.contains('dirty');

async function onSave(e) {
  e.preventDefault();
  const btn = $('save'); btn.disabled = true;
  try {
    const out = await tool('booksmith.save_chapter', { bookSlug: state.book.slug, chapterSlug: state.chapter.chapterSlug, text: $('chapter-text').value, title: $('chapter-title').value.trim() || state.chapter.title, expectedHash: state.chapter.hash });
    state.chapter = { ...state.chapter, title: out.chapter.title, text: $('chapter-text').value, hash: out.chapter.hash, words: out.chapter.words };
    $('save-state').textContent = `Saved · ${out.chapter.words} words · ${new Date().toLocaleTimeString()}`; $('save-state').classList.remove('dirty');
    await selectBook(state.book.slug, true);
  } catch (err) {
    if (err.code === 'BOOKSMITH_CONFLICT' && err.current) {
      $('save-state').textContent = 'This chapter changed elsewhere. The newest saved text is loaded; your unsaved version is appended below it. Merge, then save again.';
      const mine = $('chapter-text').value;
      state.chapter = { ...state.chapter, ...err.current };
      $('chapter-text').value = `${err.current.text}\n\n--- your unsaved version ---\n${mine}`;
      $('save-state').classList.add('dirty');
    } else { $('save-state').textContent = `Not saved: ${err.message}`; $('save-state').classList.add('dirty'); }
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
  let n = 0;
  for (const f of figures.filter((x) => !x.chapterSlug || x.chapterSlug === state.chapter?.chapterSlug)) {
    const fig = el('figure', {}, el('figcaption', {}, el('b', { textContent: `Plate ${++n}` }), f.caption));
    if (f.image) {
      const { figure } = await tool('booksmith.get_figure', { bookSlug: state.book.slug, figureId: f.id });
      if (figure.base64) fig.prepend(el('img', { src: `data:image/jpeg;base64,${figure.base64}`, alt: f.caption }));
    } else fig.prepend(el('div', { className: 'brief', textContent: 'A brief from Aetherion: attach your picture with the form below' }));
    ul.append(el('li', {}, fig));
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
function say(who, text, { draft = false, source = '' } = {}) {
  const li = el('li', { className: draft ? `${who} draft` : who, textContent: text });
  if (source) li.append(el('span', { className: 'src', textContent: source }));
  $('chat-log').append(li); scrollLog();
  return li;
}
function scrollLog() { const log = $('chat-log'); log.scrollTop = log.scrollHeight; if (narrow()) log.lastElementChild?.scrollIntoView({ block: 'nearest' }); }

// A hosted draft is a proposed revision: it stays out of the manuscript until
// the author accepts it. The buttons simply send Aetherion's own commands.
function offerDecision(li) {
  const accept = el('button', { type: 'button', className: 'primary', textContent: 'Accept the draft' });
  const reject = el('button', { type: 'button', textContent: 'Reject the draft' });
  const decide = (text) => { accept.disabled = true; reject.disabled = true; sendChat(text); };
  accept.addEventListener('click', () => decide('accept the draft'));
  reject.addEventListener('click', () => decide('reject the draft'));
  li.append(el('div', { className: 'decide' }, accept, reject));
  scrollLog();
}

async function onChat(e) {
  e.preventDefault();
  const text = $('chat-input').value.trim();
  if (!text) return;
  $('chat-input').value = '';
  await sendChat(text);
}

async function sendChat(text) {
  say('me', text);
  try {
    const r = await api('/aetherion/v1/message', { method: 'POST', body: { message: text, context: state.chatCtx } });
    const li = say('ai', r.reply, { draft: !!r.revisionId, source: r.engine?.llm ? `Drafted by ${r.engine.model || 'a hosted model'} on Cloudflare Workers AI` : '' });
    if (r.revisionId) offerDecision(li);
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
  document.querySelector('#auth .tabs').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 'signin' : e.key === 'End' ? 'signup' : (state.mode === 'signin' ? 'signup' : 'signin');
    setMode(next); $(next === 'signin' ? 'tab-signin' : 'tab-signup').focus();
  });
  $('auth-form').addEventListener('submit', onAuth);
  $('password-visibility').addEventListener('click', () => setReveal($('password').type === 'password'));
  $('password-generate').addEventListener('click', () => {
    if (state.mode !== 'signup') return;
    try {
      // 24 random bytes = 192 bits of entropy; no network or persistent storage.
      const bytes = crypto.getRandomValues(new Uint8Array(24));
      const field = $('password');
      field.value = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_');
      setReveal(false);
      $('password-help').textContent = 'Strong password suggested. Save it in your password manager before you create the account.';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.focus();
    } catch {
      $('password-help').textContent = 'Secure password generation is unavailable. Use your password manager instead.';
    }
  });
  setMode('signup');
  if ((location.pathname.replace(/\/+$/, '') || '/') === '/login') setMode('signin');
  // Fragments only choose a panel; they never carry credentials.
  const panelFromHash = () => {
    if ($('auth').hidden) return;
    if (location.hash === '#recover') setMode('recover');
    else if (location.hash === '#create') setMode('signup');
    else if (location.hash === '#signin') setMode('signin');
  };
  panelFromHash();
  addEventListener('hashchange', panelFromHash);
  // Booksmith's own front door: visitors arriving at / without a session see the
  // studio first; the Federation sign-in lives at /login.
  if (!state.token && (location.pathname.replace(/\/+$/, '') || '/') === '/' && !location.hash) {
    $('auth').hidden = true; $('welcome').hidden = false;
    document.body.dataset.view = 'welcome'; document.title = 'Booksmith AI — write the book only you can write';
  }
  const logoutWarning = sessionStorage.getItem('bs.logoutWarning');
  if (logoutWarning) { msg($('auth-msg'), logoutWarning, 'err'); sessionStorage.removeItem('bs.logoutWarning'); }
  $('security-open').addEventListener('click', openSecurity);
  const keyStillShown = () => !$('recovery-reveal').hidden;
  const guardKey = () => { msg($('security-message'), 'Save your recovery key first, then choose “I have saved it”.', 'err'); $('recovery-done').focus(); };
  $('security-close').addEventListener('click', () => { if (securityPending) return; if (keyStillShown()) return guardKey(); $('security-dialog').close(); });
  $('security-dialog').addEventListener('cancel', e => { if (securityPending || keyStillShown()) { e.preventDefault(); if (keyStillShown()) guardKey(); } });
  $('security-dialog').addEventListener('close', () => {
    ++sessionListRequest;
    clearRecoveryReveal();
    for (const f of ['security-revoke', 'security-password', 'recovery-form', 'delete-form']) $(f).reset();
    $('security-sessions').replaceChildren(); $('security-apps').replaceChildren();
  });
  $('recovery-form').addEventListener('submit', onRecoveryKey);
  $('recovery-show').addEventListener('click', () => {
    const show = $('recovery-key').hidden;
    setKeyShown(show);
    if (show) $('recovery-key').focus();
  });
  $('delete-form').addEventListener('submit', onDeleteAccount);
  $('recovery-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('recovery-key').textContent); msg($('security-message'), 'Copied. Paste it into your password manager now, then clear your clipboard.', 'ok'); }
    catch { msg($('security-message'), 'Copying is not available here. Select the key and copy it by hand.', 'err'); }
  });
  $('recovery-done').addEventListener('click', () => { clearRecoveryReveal(); $('recovery-form').hidden = false; msg($('security-message'), 'Recovery key set up. Keep it somewhere safe.', 'ok'); });
  $('recover-form').addEventListener('submit', onRecover);
  $('recover-open').addEventListener('click', () => { setMode('recover'); msg($('auth-msg'), ''); $('recover-key').focus(); });
  $('recover-cancel').addEventListener('click', () => { history.replaceState(null, '', location.pathname); setMode('signin'); $('username').focus(); });
  for (const b of document.querySelectorAll('[data-reveal]')) b.addEventListener('click', () => {
    const f = $(b.dataset.reveal); const show = f.type === 'password';
    f.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show';
    b.setAttribute('aria-pressed', String(show)); b.setAttribute('aria-label', `${show ? 'Hide' : 'Show'} ${b.dataset.revealLabel || 'password'}`);
  });
  // Pages restored from the back/forward cache come back masked too.
  addEventListener('pageshow', () => { resetReveals(document); setReveal(false); });
  $('security-revoke').addEventListener('submit', e => securitySubmit(e, false));
  $('security-password').addEventListener('submit', e => securitySubmit(e, true));
  $('signout').addEventListener('click', () => {
    if (isDirty() && !confirm('Your manuscript has unsaved edits. Sign out anyway?')) return;
    signOut(false);
  });
  $('new-book').addEventListener('submit', async (e) => {
    e.preventDefault();
    msg($('library-msg'), '');
    try { const b = await tool('booksmith.create_book', { title: $('new-book-title').value.trim() }); $('new-book-title').value = ''; state.chapter = null; await loadBooks(b.slug); }
    catch (err) { msg($('library-msg'), err.message, 'err'); }
  });
  $('new-chapter').addEventListener('submit', async (e) => {
    e.preventDefault();
    msg($('chapter-msg'), '');
    try { const c = await tool('booksmith.create_chapter', { bookSlug: state.book.slug, title: $('new-chapter-title').value.trim() }); $('new-chapter-title').value = ''; await loadBooks(state.book.slug); await selectChapter(c.chapterSlug); setRoom('desk'); }
    catch (err) { msg($('chapter-msg'), err.message, 'err'); }
  });
  $('editor').addEventListener('submit', onSave);
  $('figure-form').addEventListener('submit', onFigure);
  for (const b of document.querySelectorAll('[data-export]')) b.addEventListener('click', () => onExport(b.dataset.export));
  $('chat-form').addEventListener('submit', onChat);
  $('chapter-text').addEventListener('input', liveCount);
  $('chapter-title').addEventListener('input', liveCount);
  for (const b of document.querySelectorAll('[data-say]')) b.addEventListener('click', () => sendChat(b.dataset.say));
  for (const b of document.querySelectorAll('[data-fill]')) b.addEventListener('click', () => {
    const slug = state.chapter?.chapterSlug;
    if (b.dataset.fill === 'read' && slug) return sendChat(`read chapter ${slug}`);
    $('chat-input').value = b.dataset.fill === 'read' ? 'read chapter ' : `develop ${slug || '<chapter>'}: `;
    $('chat-input').focus();
  });
  for (const b of document.querySelectorAll('[data-room-tab]')) b.addEventListener('click', () => setRoom(b.dataset.roomTab));
  $('focus-toggle').addEventListener('click', () => setFocus(!$('studio').hasAttribute('data-focus')));
  $('appearance-toggle').addEventListener('click', toggleAppearance);
  try { applyAppearance(sessionStorage.getItem('bs.appearance')); } catch { applyAppearance(); }
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => applyAppearance());
  document.addEventListener('keydown', (e) => {
    if (!securityPending && !signingOut && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !$('editor').hidden && !$('studio').hidden) { e.preventDefault(); $('editor').requestSubmit(); }
    if (e.key === 'Escape' && $('studio').hasAttribute('data-focus')) setFocus(false);
  });
  addEventListener('beforeunload', (e) => { if (state.token && isDirty()) e.preventDefault(); });
  $('mcp-url').textContent = `${location.origin}/mcp/booksmith`;
  api('/health').then((h) => { $('build').textContent = `Build ${String(h.sourceCommit).slice(0, 12)} · ${h.mcp.tools} MCP tools · ${h.protocol}`; }).catch(() => {});
  initHumanCheck();
  if (state.token) { try { await enterStudio(); } catch { signOut(true); } }
}
boot();
