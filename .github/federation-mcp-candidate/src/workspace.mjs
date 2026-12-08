// Per-author Booksmith workspace for the Federation MCP gateway (aift-mcp/0.1).
// One WorkspaceLogic instance == one author's data, isolated inside its own
// Durable Object namespace (idFromName('author:<accountId>')). No method ever
// receives or considers an account parameter: tenant isolation is structural.
//
// The manuscript contract deliberately mirrors the canonical Booksmith Runtime
// (booksmith-ai scripts/booksmith-runtime.ts, docs/booksmith-app-runtime-v1.md):
// * Chapter text is stored with sha256 `hash` and word counts, exactly like
//   GET /v1/manuscript returns {text, hash, words}.
// * Revisions are proposals against a chapter. Accepting requires the expected
//   base hash to match the chapter's current hash; on mismatch the caller gets
//   HTTP 409 with code BOOKSMITH_CONFLICT and a fresh `current` record — the
//   same semantics as POST /v1/manuscript/save with expectedHash.
// * Exports are recorded as jobs with allowlisted kinds, like the Runtime's
//   POST /v1/jobs; the difference is stated honestly in exports.mjs: the hosted
//   gateway performs deterministic in-process serializations (markdown, epub,
//   docx) and reports pdf as blocked until a commissioned Booksmith execution
//   backend exists.
import {
  PolicyError, sha256Hex, nowIso, slugify, validateBookSlug, validateChapterSlug,
  boundedText, boundedOptional, countWords, diffStats,
} from './policy.mjs';

export const TOOL_CALLS_PER_WINDOW = 1000;
export const TOOL_WINDOW_MS = 10 * 60 * 1000;
export const MAX_CHAPTERS_PER_BOOK = 500;
export const MAX_BOOKS_PER_AUTHOR = 200;
export const MAX_SOURCES_PER_BOOK = 500;
export const MAX_REVISIONS_PER_CHAPTER = 200;
export const EXPORT_KINDS = new Set(['markdown', 'epub', 'docx', 'pdf']);

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS books_v1 (
    id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS chapters_v1 (
    id TEXT PRIMARY KEY, book_id TEXT NOT NULL, slug TEXT NOT NULL, title TEXT NOT NULL,
    text TEXT NOT NULL, hash TEXT NOT NULL, words INTEGER NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(book_id, slug))`,
  `CREATE TABLE IF NOT EXISTS revisions_v1 (
    id TEXT PRIMARY KEY, chapter_id TEXT NOT NULL, base_hash TEXT NOT NULL,
    proposed_text TEXT NOT NULL, note TEXT, status TEXT NOT NULL,
    created_at TEXT NOT NULL, decided_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS sources_v1 (
    id TEXT PRIMARY KEY, book_id TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL,
    url TEXT, rights_status TEXT, notes TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS citations_v1 (
    id TEXT PRIMARY KEY, book_id TEXT NOT NULL, source_id TEXT NOT NULL,
    key TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL, UNIQUE(book_id, key))`,
  `CREATE TABLE IF NOT EXISTS figures_v1 (
    id TEXT PRIMARY KEY, book_id TEXT NOT NULL, caption TEXT NOT NULL,
    description TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS jobs_v1 (
    id TEXT PRIMARY KEY, book_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL,
    detail TEXT, artifact_name TEXT, artifact_type TEXT, artifact_sha256 TEXT,
    artifact_bytes INTEGER, artifact_b64 TEXT,
    created_at TEXT NOT NULL, finished_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS events_v1 (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS rate_v1 (
    window TEXT PRIMARY KEY, n INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS chapters_v1_book ON chapters_v1(book_id, slug)`,
  `CREATE INDEX IF NOT EXISTS jobs_v1_book ON jobs_v1(book_id, created_at)`,
];

export class WorkspaceLogic {
  constructor(storage, { clock = Date.now, uuid = () => crypto.randomUUID() } = {}) {
    this.storage = storage;
    this.sql = storage.sql;
    this.clock = clock;
    this.uuid = uuid;
    for (const stmt of SCHEMA_STATEMENTS) this.sql.exec(stmt);
  }

  _log(kind, detail) {
    this.sql.exec('INSERT INTO events_v1(at, kind, detail) VALUES(?,?,?)',
      nowIso(this.clock()), kind, JSON.stringify(detail).slice(0, 2000));
  }

  // Per-workspace tool budget: bounded calls per rolling window.
  spendToolBudget() {
    const w = `w:${Math.floor(this.clock() / TOOL_WINDOW_MS)}`;
    this.sql.exec('INSERT INTO rate_v1(window, n) VALUES(?, 1) ON CONFLICT(window) DO UPDATE SET n = n + 1', w);
    const row = this.sql.exec('SELECT n FROM rate_v1 WHERE window = ?', w).toArray()[0];
    this.sql.exec("DELETE FROM rate_v1 WHERE window < ?", `w:${Math.floor((this.clock() - 7 * 24 * 3600000) / TOOL_WINDOW_MS)}`);
    if (row && row.n > TOOL_CALLS_PER_WINDOW) {
      throw new PolicyError(429, 'rate_limited', `tool call budget exceeded (${TOOL_CALLS_PER_WINDOW} per 10 minutes); retry shortly`);
    }
  }

  _book(slug) {
    return this.sql.exec('SELECT id, slug, title, description, created_at, updated_at FROM books_v1 WHERE slug = ?', slug).toArray()[0] ?? null;
  }

  _bookOr404(slug) {
    const b = this._book(slug);
    if (!b) throw new PolicyError(404, 'book_not_found', `no book "${slug}" in your workspace`);
    return b;
  }

  _chapter(bookId, slug) {
    return this.sql.exec('SELECT id, slug, title, text, hash, words, created_at, updated_at FROM chapters_v1 WHERE book_id = ? AND slug = ?', bookId, slug).toArray()[0] ?? null;
  }

  _chapterOr404(bookId, slug) {
    const c = this._chapter(bookId, slug);
    if (!c) throw new PolicyError(404, 'chapter_not_found', `no chapter "${slug}" in book`);
    return c;
  }

  listBooks() {
    const books = this.sql.exec('SELECT slug, title, description, created_at, updated_at FROM books_v1 ORDER BY created_at, slug').toArray();
    for (const b of books) {
      b.chapters = this.sql.exec(
        'SELECT slug, title, words, hash, updated_at FROM chapters_v1 WHERE book_id = (SELECT id FROM books_v1 WHERE slug = ?) ORDER BY created_at, slug', b.slug).toArray();
    }
    return { books };
  }

  async createBook({ title, description = null, slug = null }) {
    const t = boundedText(title, 'title', 200);
    const desc = boundedOptional(description, 'description', 1000) ?? '';
    if (slug != null) validateBookSlug(slug);
    const chosen = slug ?? slugify(t);
    validateBookSlug(chosen);
    if (this._book(chosen)) {
      throw new PolicyError(409, 'book_slug_taken', `a book with slug "${chosen}" already exists in your workspace`);
    }
    const count = this.sql.exec('SELECT COUNT(*) AS n FROM books_v1').toArray()[0]?.n ?? 0;
    if (count >= MAX_BOOKS_PER_AUTHOR) {
      throw new PolicyError(409, 'workspace_full', `workspace book limit reached (${MAX_BOOKS_PER_AUTHOR})`);
    }
    const id = this.uuid();
    const now = nowIso(this.clock());
    this.sql.exec('INSERT INTO books_v1(id, slug, title, description, created_at, updated_at) VALUES(?,?,?,?,?,?)',
      id, chosen, t, desc, now, now);
    this._log('book.created', { slug: chosen, title: t });
    return { slug: chosen, title: t, description: desc, createdAt: now, updatedAt: now };
  }

  getBook({ bookSlug }) {
    const b = this._bookOr404(validateBookSlug(bookSlug));
    b.chapters = this.sql.exec('SELECT slug, title, words, hash, created_at, updated_at FROM chapters_v1 WHERE book_id = ? ORDER BY created_at, slug', b.id).toArray();
    const counts = this.sql.exec(
      'SELECT (SELECT COUNT(*) FROM sources_v1 WHERE book_id = ?1) AS sources, (SELECT COUNT(*) FROM citations_v1 WHERE book_id = ?1) AS citations, (SELECT COUNT(*) FROM figures_v1 WHERE book_id = ?1) AS figures, (SELECT COUNT(*) FROM revisions_v1 WHERE status = \'proposed\') AS proposedRevisions',
      b.id).toArray()[0];
    return { book: { ...b, ...counts } };
  }

  getChapter({ bookSlug, chapterSlug }) {
    const book = this._bookOr404(validateBookSlug(bookSlug));
    const c = this._chapterOr404(book.id, validateChapterSlug(chapterSlug));
    return { bookSlug: book.slug, chapterSlug: c.slug, title: c.title, text: c.text, hash: c.hash, words: c.words, updatedAt: c.updated_at };
  }

  async createChapter({ bookSlug, title, text = '', slug = null }) {
    const book = this._bookOr404(validateBookSlug(bookSlug));
    const t = boundedText(title, 'title', 200);
    const body = typeof text === 'string' && text.length ? boundedText(text, 'text') : '';
    if (slug != null) validateChapterSlug(slug);
    const chosen = slug ?? slugify(t);
    validateChapterSlug(chosen);
    if (this._chapter(book.id, chosen)) {
      throw new PolicyError(409, 'chapter_slug_taken', `chapter "${chosen}" already exists in this book`);
    }
    const n = this.sql.exec('SELECT COUNT(*) AS n FROM chapters_v1 WHERE book_id = ?', book.id).toArray()[0]?.n ?? 0;
    if (n >= MAX_CHAPTERS_PER_BOOK) throw new PolicyError(409, 'book_full', `chapter limit reached (${MAX_CHAPTERS_PER_BOOK})`);
    const id = this.uuid();
    const now = nowIso(this.clock());
    const hash = await sha256Hex(body);
    const words = countWords(body);
    this.sql.exec('INSERT INTO chapters_v1(id, book_id, slug, title, text, hash, words, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
      id, book.id, chosen, t, body, hash, words, now, now);
    this.sql.exec('UPDATE books_v1 SET updated_at = ? WHERE id = ?', now, book.id);
    this._log('chapter.created', { book: book.slug, chapter: chosen, words });
    return { bookSlug: book.slug, chapterSlug: chosen, title: t, hash, words, createdAt: now };
  }

  async proposeRevision({ bookSlug, chapterSlug, text, note = null }) {
    const book = this._bookOr404(validateBookSlug(bookSlug));
    const chapter = this._chapterOr404(book.id, validateChapterSlug(chapterSlug));
    const proposed = boundedText(text, 'text');
    const noteText = boundedOptional(note, 'note', 500);
    const n = this.sql.exec('SELECT COUNT(*) AS n FROM revisions_v1 WHERE chapter_id = ?', chapter.id).toArray()[0]?.n ?? 0;
    if (n >= MAX_REVISIONS_PER_CHAPTER) throw new PolicyError(409, 'revision_limit', `revision limit reached for this chapter (${MAX_REVISIONS_PER_CHAPTER})`);
    const id = this.uuid();
    const now = nowIso(this.clock());
    const diff = diffStats(chapter.text, proposed);
    this.sql.exec("INSERT INTO revisions_v1(id, chapter_id, base_hash, proposed_text, note, status, created_at) VALUES(?,?,?,?,?,'proposed',?)",
      id, chapter.id, chapter.hash, proposed, noteText, now);
    this._log('revision.proposed', { book: book.slug, chapter: chapter.slug, revision: id, ...diff });
    return {
      revision: {
        id, bookSlug: book.slug, chapterSlug: chapter.slug, status: 'proposed', note: noteText,
        baseHash: chapter.hash, baseWords: chapter.words, proposedWords: countWords(proposed),
        diff, createdAt: now,
      },
    };
  }

  _revision(book, id) {
    const r = this.sql.exec(
      `SELECT r.id, r.chapter_id, r.base_hash, r.proposed_text, r.note, r.status, r.created_at, r.decided_at,
              c.slug AS chapter_slug, c.text AS chapter_text, c.hash AS current_hash, c.words AS current_words
       FROM revisions_v1 r JOIN chapters_v1 c ON c.id = r.chapter_id WHERE r.id = ? AND c.book_id = ?`,
      id, book.id).toArray()[0];
    if (!r) throw new PolicyError(404, 'revision_not_found', 'no such revision for this book in your workspace');
    return r;
  }

  reviewRevision({ bookSlug, revisionId }) {
    const book = this._bookOr404(validateBookSlug(bookSlug));
    if (typeof revisionId !== 'string' || !/^[0-9a-f-]{16,64}$/i.test(revisionId)) {
      throw new PolicyError(400, 'invalid_revision_id', 'revisionId must be an id returned by propose_revision');
    }
    const r = this._revision(book, revisionId);
    const diff = diffStats(r.chapter_text, r.proposed_text);
    return {
      revision: {
        id: r.id, bookSlug: book.slug, chapterSlug: r.chapter_slug, status: r.status, note: r.note,
        baseHash: r.base_hash, currentHash: r.current_hash, baseChanged: r.base_hash !== r.current_hash,
        proposedWords: countWords(r.proposed_text), diff, createdAt: r.created_at, decidedAt: r.decided_at,
      },
    };
  }

  // Author acceptance with the optimistic hash check. When expectedBaseHash is
  // supplied it MUST equal the chapter's current hash; a mismatch is a 409
  // BOOKSMITH_CONFLICT carrying a fresh `current` record (Runtime semantics).
  async acceptRevision({ bookSlug, revisionId, expectedBaseHash = null }) {
    const book = this._bookOr404(validateBookSlug(bookSlug));
    if (typeof revisionId !== 'string' || !/^[0-9a-f-]{16,64}$/i.test(revisionId)) {
      throw new PolicyError(400, 'invalid_revision_id', 'revisionId must be an id returned by propose_revision');
    }
    if (expectedBaseHash != null && !/^[0-9a-f]{64}$/.test(expectedBaseHash)) {
      throw new PolicyError(400, 'invalid_hash', 'expectedBaseHash must be a 64-hex sha256 value');
    }
    const r = this._revision(book, revisionId);
    if (r.status !== 'proposed') {
      throw new PolicyError(409, 'revision_closed', `this revision is already ${r.status}`);
    }
    const expected = expectedBaseHash ?? r.base_hash;
    if (expected !== r.current_hash) {
      const e = new PolicyError(409, 'BOOKSMITH_CONFLICT', 'the chapter changed after this revision was proposed; review again and accept with the fresh hash');
      e.current = {
        bookSlug: book.slug, chapterSlug: r.chapter_slug, text: r.chapter_text,
        hash: r.current_hash, words: r.current_words, updatedAt: nowIso(this.clock()),
      };
      throw e;
    }
    const now = nowIso(this.clock());
    const previousHash = r.current_hash;
    const newHash = await sha256Hex(r.proposed_text);
    const words = countWords(r.proposed_text);
    this.storage.transactionSync(() => {
      this.sql.exec('UPDATE chapters_v1 SET text = ?, hash = ?, words = ?, updated_at = ? WHERE id = ?',
        r.proposed_text, newHash, words, now, r.chapter_id);
      this.sql.exec("UPDATE revisions_v1 SET status = 'accepted', decided_at = ? WHERE id = ?", now, revisionId);
      this.sql.exec('UPDATE books_v1 SET updated_at = ? WHERE id = ?', now, book.id);
      this._log('revision.accepted', { book: book.slug, chapter: r.chapter_slug, revision: revisionId, previousHash, newHash, words, authority: 'explicit-author-acceptance' });
    });
    return {
      revision: { id: revisionId, bookSlug: book.slug, chapterSlug: r.chapter_slug, status: 'accepted', previousHash, newHash, words, decidedAt: now },
      chapter: { bookSlug: book.slug, chapterSlug: r.chapter_slug, hash: newHash, words, updatedAt: now },
    };
  }

  rejectRevision({ bookSlug, revisionId }) {
    const book = this._bookOr404(validateBookSlug(bookSlug));
    if (typeof revisionId !== 'string' || !/^[0-9a-f-]{16,64}$/i.test(revisionId)) {
      throw new PolicyError(400, 'invalid_revision_id', 'revisionId must be an id returned by propose_revision');
    }
    const r = this._revision(book, revisionId);
    if (r.status !== 'proposed') throw new PolicyError(409, 'revision_closed', `this revision is already ${r.status}`);
    const now = nowIso(this.clock());
    this.sql.exec("UPDATE revisions_v1 SET status = 'rejected', decided_at = ? WHERE id = ?", now, revisionId);
    this._log('revision.rejected', { book: book.slug, chapter: r.chapter_slug, revision: revisionId });
    return { revision: { id: revisionId, bookSlug: book.slug, chapterSlug: r.chapter_slug, status: 'rejected', decidedAt: now } };
  }

  addSource({ bookSlug, title, text, url = null, rightsStatus = null, notes = null }) {
    const book = this._bookOr404(validateBookSlug(bookSlug));
    const t = boundedText(title, 'title', 300);
    const body = boundedText(text, 'text');
    const u = boundedOptional(url, 'url', 2000);
    const rights = boundedOptional(rightsStatus, 'rightsStatus', 200);
    const n = boundedOptional(notes, 'notes', 2000);
    if (u != null && !/^https:\/\/[^\s"<>]+$/.test(u)) {
      throw new PolicyError(400, 'invalid_url', 'url must be an https URL and is stored as reference data only (never fetched)');
    }
    const count = this.sql.exec('SELECT COUNT(*) AS n FROM sources_v1 WHERE book_id = ?', book.id).toArray()[0]?.n ?? 0;
    if (count >= MAX_SOURCES_PER_BOOK) throw new PolicyError(409, 'source_limit', `source limit reached (${MAX_SOURCES_PER_BOOK})`);
    const id = this.uuid();
    const now = nowIso(this.clock());
    this.sql.exec('INSERT INTO sources_v1(id, book_id, title, text, url, rights_status, notes, created_at) VALUES(?,?,?,?,?,?,?,?)',
      id, book.id, t, body, u, rights, n, now);
    this._log('source.added', { book: book.slug, source: id });
    return { source: { id, bookSlug: book.slug, title: t, words: countWords(body), url: u, rightsStatus: rights, createdAt: now } };
  }

  searchSources({ q, bookSlug = null, limit = 20 }) {
    if (typeof q !== 'string' || q.length < 2 || q.length > 200) {
      throw new PolicyError(400, 'invalid_query', 'q must be 2-200 characters');
    }
    const lim = Math.min(Math.max(Number.isSafeInteger(limit) ? limit : 20, 1), 50);
    const pattern = `%${q.replace(/[%_]/g, (c) => `\\${c}`)}%`;
    const rows = bookSlug == null
      ? this.sql.exec("SELECT s.id, b.slug AS book_slug, s.title, s.text FROM sources_v1 s JOIN books_v1 b ON b.id = s.book_id WHERE s.text LIKE ? ESCAPE '\\' OR s.title LIKE ? ESCAPE '\\' ORDER BY s.created_at LIMIT ?", pattern, pattern, lim).toArray()
      : (() => {
        const book = this._bookOr404(validateBookSlug(bookSlug));
        return this.sql.exec("SELECT s.id, b.slug AS book_slug, s.title, s.text FROM sources_v1 s JOIN books_v1 b ON b.id = s.book_id WHERE s.book_id = ? AND (s.text LIKE ? ESCAPE '\\' OR s.title LIKE ? ESCAPE '\\') ORDER BY s.created_at LIMIT ?", book.id, pattern, pattern, lim).toArray();
      })();
    const results = rows.map((r) => {
      const idx = r.text.toLowerCase().indexOf(q.toLowerCase());
      const start = idx < 0 ? 0 : Math.max(0, idx - 80);
      return { id: r.id, bookSlug: r.book_slug, title: r.title, snippet: r.text.slice(start, start + 200) };
    });
    return { results, query: q, limit: lim };
  }

  manageCitations({ action, bookSlug, key = null, sourceId = null, note = null }) {
    const book = this._bookOr404(validateBookSlug(bookSlug));
    if (action === 'list') {
      const rows = this.sql.exec(
        `SELECT c.id, c.key, c.note, c.created_at, s.title AS source_title
         FROM citations_v1 c LEFT JOIN sources_v1 s ON s.id = c.source_id
         WHERE c.book_id = ? ORDER BY c.key`, book.id).toArray();
      return { citations: rows.map((r) => ({ id: r.id, key: r.key, note: r.note, sourceTitle: r.source_title, createdAt: r.created_at })) };
    }
    if (action === 'add') {
      const k = boundedText(key, 'key', 200);
      if (!/^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,199}$/.test(k)) throw new PolicyError(400, 'invalid_citation_key', 'citation key must be identifier-like');
      const noteText = boundedOptional(note, 'note', 1000);
      let source = null;
      if (sourceId != null) {
        source = this.sql.exec('SELECT id, title FROM sources_v1 WHERE id = ? AND book_id = ?', sourceId, book.id).toArray()[0];
        if (!source) throw new PolicyError(404, 'source_not_found', 'no such source in this book');
      }
      const existing = this.sql.exec('SELECT id FROM citations_v1 WHERE book_id = ? AND key = ?', book.id, k).toArray()[0];
      if (existing) throw new PolicyError(409, 'citation_key_taken', `citation key "${k}" already exists in this book`);
      const id = this.uuid();
      const now = nowIso(this.clock());
      this.sql.exec('INSERT INTO citations_v1(id, book_id, source_id, key, note, created_at) VALUES(?,?,?,?,?,?)',
        id, book.id, source?.id ?? null, k, noteText, now);
      this._log('citation.added', { book: book.slug, key: k });
      return { citation: { id, key: k, note: noteText, sourceId: source?.id ?? null, sourceTitle: source?.title ?? null, createdAt: now } };
    }
    if (action === 'remove') {
      const k = boundedText(key, 'key', 200);
      const row = this.sql.exec('SELECT id FROM citations_v1 WHERE book_id = ? AND key = ?', book.id, k).toArray()[0];
      if (!row) throw new PolicyError(404, 'citation_not_found', `no citation key "${k}" in this book`);
      this.sql.exec('DELETE FROM citations_v1 WHERE id = ?', row.id);
      this._log('citation.removed', { book: book.slug, key: k });
      return { removed: true, key: k };
    }
    throw new PolicyError(400, 'invalid_action', 'action must be "list", "add" or "remove"');
  }

  prepareFigure({ bookSlug, caption, description }) {
    const book = this._bookOr404(validateBookSlug(bookSlug));
    const cap = boundedText(caption, 'caption', 300);
    const desc = boundedText(description, 'description', 2000);
    const id = this.uuid();
    const now = nowIso(this.clock());
    // Honest status: no hosted illustration provider is commissioned yet.
    this.sql.exec("INSERT INTO figures_v1(id, book_id, caption, description, status, created_at) VALUES(?,?,?,?, 'pending-provider', ?)",
      id, book.id, cap, desc, now);
    this._log('figure.prepared', { book: book.slug, figure: id });
    return {
      figure: {
        id, bookSlug: book.slug, caption: cap, brief: desc, status: 'pending-provider',
        createdAt: now,
        note: 'The figure brief is stored with your book. No hosted illustration provider is commissioned yet; generation remains a local Booksmith Studio capability today.',
      },
    };
  }

  _job(id) {
    const j = this.sql.exec(
      'SELECT id, book_id, kind, status, detail, artifact_name, artifact_type, artifact_sha256, artifact_bytes, created_at, finished_at FROM jobs_v1 WHERE id = ?',
      id).toArray()[0];
    if (!j) return null;
    return {
      id: j.id, bookSlug: this.sql.exec('SELECT slug FROM books_v1 WHERE id = ?', j.book_id).toArray()[0]?.slug ?? null,
      kind: j.kind, status: j.status, detail: j.detail ? JSON.parse(j.detail) : null,
      artifact: j.artifact_name ? { name: j.artifact_name, mimeType: j.artifact_type, sha256: j.artifact_sha256, sizeBytes: j.artifact_bytes } : null,
      createdAt: j.created_at, finishedAt: j.finished_at,
    };
  }

  createJob(book, kind, status, detail, artifact = null) {
    const id = this.uuid();
    const now = nowIso(this.clock());
    this.sql.exec(
      'INSERT INTO jobs_v1(id, book_id, kind, status, detail, artifact_name, artifact_type, artifact_sha256, artifact_bytes, artifact_b64, created_at, finished_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      id, book.id, kind, status, JSON.stringify(detail ?? null),
      artifact?.name ?? null, artifact?.mimeType ?? null, artifact?.sha256 ?? null, artifact?.sizeBytes ?? null, artifact?.b64 ?? null,
      now, now);
    return id;
  }

  getJobStatus({ jobId }) {
    if (typeof jobId !== 'string' || !/^[0-9a-f-]{16,64}$/i.test(jobId)) {
      throw new PolicyError(400, 'invalid_job_id', 'jobId must be an id returned by request_export');
    }
    const job = this._job(jobId);
    if (!job) throw new PolicyError(404, 'job_not_found', 'no such job in your workspace');
    return { job };
  }

  downloadExport({ jobId }) {
    if (typeof jobId !== 'string' || !/^[0-9a-f-]{16,64}$/i.test(jobId)) {
      throw new PolicyError(400, 'invalid_job_id', 'jobId must be an id returned by request_export');
    }
    const row = this.sql.exec('SELECT id, book_id, kind, status, artifact_name, artifact_type, artifact_sha256, artifact_bytes, artifact_b64 FROM jobs_v1 WHERE id = ?', jobId).toArray()[0];
    if (!row) throw new PolicyError(404, 'job_not_found', 'no such job in your workspace');
    if (row.kind !== 'export-markdown' && row.kind !== 'export-epub' && row.kind !== 'export-docx') {
      throw new PolicyError(409, 'not_an_export', 'this job is not a downloadable export');
    }
    if (row.status !== 'succeeded') throw new PolicyError(409, 'export_not_ready', `export job status is "${row.status}"`);
    return {
      file: {
        jobId: row.id, filename: row.artifact_name, mimeType: row.artifact_type,
        sha256: row.artifact_sha256, sizeBytes: row.artifact_bytes, base64: row.artifact_b64,
      },
    };
  }

  // Purge everything (account deletion). Returns a summary first; the DO
  // wrapper calls storage.deleteAll() afterwards.
  purgeSummary() {
    const count = (t) => this.sql.exec(`SELECT COUNT(*) AS n FROM ${t}`).toArray()[0]?.n ?? 0;
    return {
      books: count('books_v1'), chapters: count('chapters_v1'), revisions: count('revisions_v1'),
      sources: count('sources_v1'), citations: count('citations_v1'), figures: count('figures_v1'), jobs: count('jobs_v1'),
    };
  }
}
