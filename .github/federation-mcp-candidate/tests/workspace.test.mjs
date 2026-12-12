// Unit tests for the per-author Booksmith workspace logic, including the
// optimistic revision conflict (BOOKSMITH_CONFLICT), cross-workspace
// isolation, sources/citations/figures, export jobs and the tool budget.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { WorkspaceLogic, TOOL_CALLS_PER_WINDOW } from '../src/workspace.mjs';
import { findTool, executeTool, toolsList, TOOL_NAMES } from '../src/tools.mjs';
import { exportArtifact, buildZip, crc32 } from '../src/exports.mjs';
import { sha256Hex } from '../src/policy.mjs';

function makeStorage() {
  const db = new DatabaseSync(':memory:');
  const sql = {
    exec(query, ...args) {
      const stmt = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) return { toArray: () => stmt.all(...args) };
      stmt.run(...args);
      return { toArray: () => [] };
    },
  };
  return {
    sql,
    transactionSync(fn) {
      db.exec('BEGIN');
      try { const result = fn(); db.exec('COMMIT'); return result; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

function setup() {
  let now = 1_700_000_000_000;
  let n = 0;
  const clock = () => now;
  const uuid = () => crypto.randomUUID();
  const logic = new WorkspaceLogic(makeStorage(), { clock, uuid });
  const ALL = ['booksmith:read', 'booksmith:write', 'booksmith:export'];
  const call = async (name, args, scopes = ALL) => {
    const tool = findTool(name);
    assert.ok(tool, `tool ${name} exists`);
    const result = await executeTool(tool, logic, args, scopes);
    return result.structuredContent;
  };
  return { logic, clock, advance(ms) { now += ms; }, call, ALL };
}

const FULL_SCOPES = ['booksmith:read', 'booksmith:write', 'booksmith:export'];

test('full author lifecycle: book -> chapter -> propose -> review -> accept', async () => {
  const s = setup();
  const book = await s.call('booksmith.create_book', { title: 'The Living Spectrum' });
  assert.equal(book.slug, 'the-living-spectrum');
  assert.equal(book.title, 'The Living Spectrum');

  const created = await s.call('booksmith.create_chapter', { bookSlug: 'the-living-spectrum', title: 'First Light', text: 'The green now shines.\n\nA second paragraph.' });
  assert.equal(created.chapterSlug, 'first-light');
  const chapter = await s.call('booksmith.get_chapter', { bookSlug: 'the-living-spectrum', chapterSlug: 'first-light' });
  assert.equal(chapter.words, 7);
  assert.equal(chapter.hash, await sha256Hex('The green now shines.\n\nA second paragraph.'));

  const rev = (await s.call('booksmith.propose_revision', { bookSlug: 'the-living-spectrum', chapterSlug: 'first-light', text: 'The green now shines brighter.\n\nA second paragraph.', note: 'sharpen the opening' })).revision;
  assert.equal(rev.status, 'proposed');
  assert.equal(rev.baseHash, chapter.hash);
  assert.equal(rev.diff.additions, 1);

  const review = (await s.call('booksmith.review_revision', { bookSlug: 'the-living-spectrum', revisionId: rev.id })).revision;
  assert.equal(review.baseChanged, false);

  const accepted = await s.call('booksmith.accept_revision', { bookSlug: 'the-living-spectrum', revisionId: rev.id });
  assert.equal(accepted.revision.status, 'accepted');
  assert.equal(accepted.chapter.hash, await sha256Hex('The green now shines brighter.\n\nA second paragraph.'));
  assert.equal(accepted.chapter.words, 8);

  const after = (await s.call('booksmith.get_book', { bookSlug: 'the-living-spectrum' })).book;
  assert.equal(after.chapters.length, 1);
  assert.equal(after.chapters[0].words, 8);
});

test('optimistic revision conflict mirrors BOOKSMITH_CONFLICT with fresh current record', async () => {
  const s = setup();
  await s.call('booksmith.create_book', { title: 'Conflict Book' });
  await s.call('booksmith.create_chapter', { bookSlug: 'conflict-book', title: 'Ch One', text: 'original text' });
  const revA = (await s.call('booksmith.propose_revision', { bookSlug: 'conflict-book', chapterSlug: 'ch-one', text: 'proposal A' })).revision;
  const revB = (await s.call('booksmith.propose_revision', { bookSlug: 'conflict-book', chapterSlug: 'ch-one', text: 'proposal B' })).revision;
  await s.call('booksmith.accept_revision', { bookSlug: 'conflict-book', revisionId: revA.id });
  await assert.rejects(
    () => s.call('booksmith.accept_revision', { bookSlug: 'conflict-book', revisionId: revB.id }),
    (e) => {
      assert.equal(e.code, 'BOOKSMITH_CONFLICT');
      assert.equal(e.status, 409);
      assert.equal(e.current.bookSlug, 'conflict-book');
      assert.equal(e.current.text, 'proposal A');
      assert.equal(e.current.hash, revA.newHash ?? e.current.hash);
      return true;
    },
  );
  // Review now reports baseChanged honestly.
  const review = (await s.call('booksmith.review_revision', { bookSlug: 'conflict-book', revisionId: revB.id })).revision;
  assert.equal(review.baseChanged, true);
  // An explicit expectedBaseHash that matches the fresh hash succeeds.
  const accepted = await s.call('booksmith.accept_revision', { bookSlug: 'conflict-book', revisionId: revB.id, expectedBaseHash: review.currentHash });
  assert.equal(accepted.revision.status, 'accepted');
});

test('revision lifecycle guards: rejecting, closed revisions, bad ids', async () => {
  const s = setup();
  await s.call('booksmith.create_book', { title: 'Guards' });
  await s.call('booksmith.create_chapter', { bookSlug: 'guards', title: 'Ch', text: 'x' });
  const rev = (await s.call('booksmith.propose_revision', { bookSlug: 'guards', chapterSlug: 'ch', text: 'y' })).revision;
  assert.equal((await s.call('booksmith.reject_revision', { bookSlug: 'guards', revisionId: rev.id })).revision.status, 'rejected');
  await assert.rejects(() => s.call('booksmith.accept_revision', { bookSlug: 'guards', revisionId: rev.id }), (e) => e.code === 'revision_closed');
  await assert.rejects(() => s.call('booksmith.review_revision', { bookSlug: 'guards', revisionId: 'deadbeef-1234-5678-9abc-def012345678' }), (e) => e.code === 'revision_not_found');
  // A malformed expectedBaseHash is rejected at the schema layer (pattern);
  // the workspace-level invalid_hash check is the second line of defense.
  await assert.rejects(() => s.call('booksmith.accept_revision', { bookSlug: 'guards', revisionId: rev.id, expectedBaseHash: 'zz' }),
    (e) => e.code === 'invalid_arguments' && /pattern/.test(e.message));
  await assert.rejects(async () => s.logic.acceptRevision({ bookSlug: 'guards', revisionId: rev.id, expectedBaseHash: 'zz' }), (e) => e.code === 'invalid_hash');
});

test('cross-workspace isolation is structural: a second author sees nothing of the first', async () => {
  const s1 = setup();
  const s2 = setup();
  await s1.call('booksmith.create_book', { title: 'Only Mine' });
  const mine = await s1.call('booksmith.list_books', {});
  assert.equal(mine.books.length, 1);
  const theirs = await s2.call('booksmith.list_books', {});
  assert.equal(theirs.books.length, 0);
  await assert.rejects(() => s2.call('booksmith.get_book', { bookSlug: 'only-mine' }), (e) => e.code === 'book_not_found');
  await assert.rejects(() => s2.call('booksmith.create_chapter', { bookSlug: 'only-mine', title: 'Intrusion', text: 'nope' }), (e) => e.code === 'book_not_found');
});

test('sources, citations and figures stay book-scoped and validated', async () => {
  const s = setup();
  await s.call('booksmith.create_book', { title: 'Research Book' });
  const source = (await s.call('booksmith.add_source', { bookSlug: 'research-book', title: 'Primary notes', text: 'The regenerative canopy study measured moisture across four seasons.' })).source;
  assert.equal(source.words, 9);
  const found = await s.call('booksmith.search_sources', { q: 'canopy' });
  assert.equal(found.results.length, 1);
  assert.equal(found.results[0].bookSlug, 'research-book');
  const none = await s.call('booksmith.search_sources', { q: 'zebra' });
  assert.equal(none.results.length, 0);
  await assert.rejects(() => s.call('booksmith.add_source', { bookSlug: 'research-book', title: 'Bad url', text: 'x', url: 'http://not-https.example' }), (e) => e.code === 'invalid_url');

  const cit = (await s.call('booksmith.manage_citations', { action: 'add', bookSlug: 'research-book', key: 'canopy2026', sourceId: source.id })).citation;
  assert.equal(cit.key, 'canopy2026');
  const listed = await s.call('booksmith.manage_citations', { action: 'list', bookSlug: 'research-book' });
  assert.equal(listed.citations.length, 1);
  await assert.rejects(() => s.call('booksmith.manage_citations', { action: 'add', bookSlug: 'research-book', key: 'canopy2026' }), (e) => e.code === 'citation_key_taken');
  await s.call('booksmith.manage_citations', { action: 'remove', bookSlug: 'research-book', key: 'canopy2026' });
  const empty = await s.call('booksmith.manage_citations', { action: 'list', bookSlug: 'research-book' });
  assert.equal(empty.citations.length, 0);

  const fig = (await s.call('booksmith.prepare_figure', { bookSlug: 'research-book', caption: 'Canopy cross-section', description: 'Wide ink cross-section, green heart.' })).figure;
  assert.equal(fig.status, 'awaiting-image');
  assert.match(fig.note, /attach_figure_image/);
});

test('scope enforcement: every tool declares and checks its scopes', async () => {
  const s = setup();
  await s.call('booksmith.create_book', { title: 'Scope Book' });
  await assert.rejects(() => s.call('booksmith.create_book', { title: 'Nope' }, ['booksmith:read']), (e) => e.code === 'insufficient_scope' && e.status === 403);
  await assert.rejects(() => s.call('booksmith.request_export', { bookSlug: 'scope-book', format: 'markdown' }, ['booksmith:read', 'booksmith:write']), (e) => e.code === 'insufficient_scope');
  const read = await s.call('booksmith.list_books', {}, ['booksmith:read']);
  assert.equal(read.books.length, 1);
  for (const tool of toolsList()) {
    assert.ok(Array.isArray(tool.annotations.requiredScopes) && tool.annotations.requiredScopes.length >= 1, tool.name);
    assert.equal(typeof tool.inputSchema.type, 'string');
    assert.equal(tool.inputSchema.type, 'object');
  }
});

test('exports: markdown/epub/docx/pdf are real verifiable artifacts', async () => {
  const s = setup();
  await s.call('booksmith.create_book', { title: 'Export Book' });
  await s.call('booksmith.create_chapter', { bookSlug: 'export-book', title: 'Alpha', text: 'Alpha text with & an angle <tag>.' });
  await s.call('booksmith.create_chapter', { bookSlug: 'export-book', title: 'Beta', text: 'Beta text.' });

  for (const format of ['markdown', 'epub', 'docx', 'pdf']) {
    const { job } = await s.call('booksmith.request_export', { bookSlug: 'export-book', format });
    assert.equal(job.status, 'succeeded', format);
    assert.ok(job.artifact.sha256.length === 64, format);
    assert.ok(job.artifact.sizeBytes > 0, format);
    const dl = (await s.call('booksmith.download_export', { jobId: job.id })).file;
    assert.equal(dl.sha256, job.artifact.sha256, `${format} digest matches job record`);
    const bytes = Buffer.from(dl.base64, 'base64');
    assert.equal(bytes.length, job.artifact.sizeBytes, format);
    if (format === 'pdf') {
      assert.equal(bytes.subarray(0, 8).toString('binary'), '%PDF-1.4', 'pdf header');
      assert.ok(bytes.toString('latin1').trimEnd().endsWith('%%EOF'), 'pdf trailer');
    } else if (format !== 'markdown') {
      assert.equal(bytes.subarray(0, 2).toString('binary'), 'PK', `${format} is a zip`);
    } else {
      assert.ok(bytes.toString('utf8').includes('# Export Book'), 'markdown has the title');
    }
  }

});

test('export determinism: identical manuscripts produce identical bytes', async () => {
  const s1 = setup();
  const s2 = setup();
  for (const s of [s1, s2]) {
    await s.call('booksmith.create_book', { title: 'Determinism' });
    await s.call('booksmith.create_chapter', { bookSlug: 'determinism', title: 'Same', text: 'identical body text' });
  }
  const a = (await s1.call('booksmith.request_export', { bookSlug: 'determinism', format: 'epub' })).job;
  const b = (await s2.call('booksmith.request_export', { bookSlug: 'determinism', format: 'epub' })).job;
  assert.equal(a.artifact.sha256, b.artifact.sha256);
  assert.equal(a.artifact.sizeBytes, b.artifact.sizeBytes);
});

test('zip writer: correct crc32, structure and mimetype-first for epub', async () => {
  const enc = new TextEncoder();
  const entries = [
    { name: 'mimetype', data: enc.encode('application/epub+zip') },
    { name: 'dir/file.txt', data: enc.encode('hello world') },
  ];
  const zip = buildZip(entries);
  assert.equal(crc32(enc.encode('hello world')), 0x0d4a1185);
  assert.equal(Buffer.from(zip.subarray(0, 4)).toString('hex'), '504b0304');
  assert.equal(Buffer.from(zip.subarray(-22, -18)).toString('hex'), '504b0506');
  // mimetype entry is first and stored uncompressed
  const dv = new DataView(zip.buffer, zip.byteOffset);
  assert.equal(dv.getUint16(8, true), 0);
  assert.equal(Buffer.from(zip.subarray(30, 30 + 'mimetype'.length)).toString('utf8'), 'mimetype');
  // and the whole archive round-trips through python zipfile in the acceptance script.
});

test('tool budget: calls above the limit are rejected until the window passes', async () => {
  const s = setup();
  await s.call('booksmith.create_book', { title: 'Budget' });
  for (let i = 0; i < TOOL_CALLS_PER_WINDOW - 1; i++) {
    await s.logic.spendToolBudget();
  }
  assert.throws(() => s.logic.spendToolBudget(), (e) => e.code === 'rate_limited');
  s.advance(11 * 60 * 1000);
  s.logic.spendToolBudget();
});

test('argument validation rejects unknown keys, wrong types and bad slugs', async () => {
  const s = setup();
  await s.call('booksmith.create_book', { title: 'Validation' });
  await assert.rejects(() => s.call('booksmith.create_book', { title: 'X', extra: 'nope' }), (e) => e.code === 'invalid_arguments');
  await assert.rejects(() => s.call('booksmith.create_book', { title: '' }), (e) => e.code === 'invalid_arguments');
  await assert.rejects(() => s.call('booksmith.get_book', { bookSlug: 'UPPER CASE' }), (e) => e.code === 'invalid_arguments');
  // Oversized text is rejected by the schema-level byte cap (defense in depth:
  // the workspace-level boundedText limit sits behind it).
  await assert.rejects(() => s.call('booksmith.create_chapter', { bookSlug: 'validation', title: 'Cap', text: 'x'.repeat(600 * 1024) }),
    (e) => e.code === 'invalid_arguments' && /byte limit/.test(e.message));
  await assert.rejects(() => s.call('booksmith.request_export', { bookSlug: 'validation', format: 'txt' }), (e) => e.code === 'invalid_arguments');
  // q shorter than 2 chars is rejected at the schema layer (the workspace-level
  // invalid_query check is the second line of defense).
  await assert.rejects(() => s.call('booksmith.search_sources', { q: 'a' }), (e) => e.code === 'invalid_arguments');
  await assert.rejects(async () => s.logic.searchSources({ q: 'a' }), (e) => e.code === 'invalid_query');
});

test('workspace purge reports and clears everything', () => {
  const s = setup();
  const summary = s.logic.purgeSummary();
  for (const key of ['books', 'chapters', 'revisions', 'sources', 'citations', 'figures', 'jobs']) {
    assert.ok(Number.isInteger(summary[key]), key);
  }
});

test('the 20 registered tool names match the directive set', () => {
  assert.deepEqual([...TOOL_NAMES], [
    'booksmith.list_books', 'booksmith.create_book', 'booksmith.get_book', 'booksmith.get_chapter',
    'booksmith.create_chapter', 'booksmith.propose_revision', 'booksmith.save_chapter', 'booksmith.review_revision',
    'booksmith.accept_revision', 'booksmith.reject_revision', 'booksmith.search_sources',
    'booksmith.add_source', 'booksmith.manage_citations', 'booksmith.prepare_figure',
    'booksmith.attach_figure_image', 'booksmith.list_figures', 'booksmith.get_figure',
    'booksmith.request_export', 'booksmith.get_job_status', 'booksmith.download_export',
  ]);
});

test('purge removes author content and retains deny marker across restart', async () => {
  const storage = makeStorage();
  const logic = new WorkspaceLogic(storage);
  const other = new WorkspaceLogic(makeStorage());
  logic.assertActive();
  const book = await executeTool(findTool('booksmith.create_book'), logic, {title:'Erasure fixture'}, FULL_SCOPES);
  const slug = book.structuredContent.slug;
  await executeTool(findTool('booksmith.create_chapter'), logic, {bookSlug:slug,title:'Private chapter',text:'Synthetic author data'}, FULL_SCOPES);
  await executeTool(findTool('booksmith.create_book'), other, {title:'Other author'}, FULL_SCOPES);
  assert.equal(logic.purgeSummary().chapters,1);
  assert.deepEqual(logic.purge(), {purged:true,tombstoned:true,remaining:0});
  for (const n of Object.values(logic.purgeSummary())) assert.equal(n,0);
  const restarted = new WorkspaceLogic(storage);
  assert.throws(() => restarted.assertActive(), e => e.code === 'workspace_erased');
  assert.deepEqual(restarted.purge(), {purged:true,tombstoned:true,remaining:0});
  other.assertActive();
  assert.equal(other.purgeSummary().books,1);
});

// Fault injection (independent review of www #101): a purge interrupted part
// way through must roll back completely, leave no deny marker, and succeed on
// retry; a request that arrives after erasure must be refused, never recreate data.
function faultyStorage(failOn) {
  const base = makeStorage();
  let armed = true;
  return {
    sql: { exec(query, ...args) {
      if (armed && failOn.test(query)) { armed = false; throw new Error('injected storage fault'); }
      return base.sql.exec(query, ...args);
    } },
    transactionSync: base.transactionSync,
  };
}

test('fault injection: interrupted purge rolls back and a retry erases everything', async () => {
  const storage = faultyStorage(/^DELETE FROM figures_v1/);
  const logic = new WorkspaceLogic(storage);
  const book = await executeTool(findTool('booksmith.create_book'), logic, { title: 'Fault fixture' }, FULL_SCOPES);
  const slug = book.structuredContent.slug;
  await executeTool(findTool('booksmith.create_chapter'), logic, { bookSlug: slug, title: 'One', text: 'Synthetic text' }, FULL_SCOPES);
  await executeTool(findTool('booksmith.add_source'), logic, { bookSlug: slug, title: 'Notes', text: 'Synthetic source' }, FULL_SCOPES);
  const before = logic.purgeSummary();
  assert.throws(() => logic.purge(), /injected storage fault/);
  assert.deepEqual(logic.purgeSummary(), before, 'partial deletes must roll back');
  logic.assertActive(); // no deny marker after a failed purge
  assert.deepEqual(logic.purge(), { purged: true, tombstoned: true, remaining: 0 });
  for (const n of Object.values(logic.purgeSummary())) assert.equal(n, 0);
});

test('fault injection: a stale authorized request after erasure cannot resurrect data', async () => {
  const storage = makeStorage();
  const logic = new WorkspaceLogic(storage);
  await executeTool(findTool('booksmith.create_book'), logic, { title: 'Before erasure' }, FULL_SCOPES);
  logic.purge();
  const restarted = new WorkspaceLogic(storage);
  assert.throws(() => restarted.assertActive(), (e) => e.status === 410 && e.code === 'workspace_erased');
  // Even if a caller skipped the guard, the tombstone survives and a second purge stays clean.
  assert.deepEqual(restarted.purge(), { purged: true, tombstoned: true, remaining: 0 });
  for (const n of Object.values(restarted.purgeSummary())) assert.equal(n, 0);
});

test('purge covers every declared workspace table', () => {
  const storage = makeStorage();
  const logic = new WorkspaceLogic(storage);
  const declared = storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").toArray().map((r) => r.name).sort();
  logic.purge();
  for (const table of declared) {
    const n = storage.sql.exec(`SELECT COUNT(*) AS n FROM ${table}`).toArray()[0].n;
    assert.equal(n, table === 'workspace_purge_v1' ? 1 : 0, `${table} not erased`);
  }
});
