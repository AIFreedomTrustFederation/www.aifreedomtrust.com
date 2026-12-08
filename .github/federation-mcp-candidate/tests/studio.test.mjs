// Booksmith AI studio: illustrations, direct saves, PDF, Aetherion and the
// served web app. Same node:sqlite mock pattern as workspace.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { WorkspaceLogic } from '../src/workspace.mjs';
import { findTool, executeTool } from '../src/tools.mjs';
import { inspectJpeg, decodeBase64, MAX_IMAGE_BYTES } from '../src/images.mjs';
import { buildPdfFromBlocks, toWinAnsi } from '../src/pdf.mjs';
import { converse, AETHERION_ENGINE } from '../src/aetherion.mjs';
import { UI_ASSETS } from '../src/ui-assets.mjs';
import { renderAssets } from '../scripts/build-ui.mjs';

const JPG = readFileSync(new URL('./fixtures/sun.jpg.b64', import.meta.url), 'utf8').trim();
const ALL = ['booksmith:read', 'booksmith:write', 'booksmith:export'];

function setup() {
  const db = new DatabaseSync(':memory:');
  const storage = {
    sql: { exec(q, ...a) { const st = db.prepare(q); if (/^\s*SELECT/i.test(q)) return { toArray: () => st.all(...a) }; st.run(...a); return { toArray: () => [] }; } },
    transactionSync(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
  let now = 1_765_000_000_000;
  const ws = new WorkspaceLogic(storage, { clock: () => (now += 1000) });
  const call = async (name, args, scopes = ALL) => (await executeTool(findTool(name), ws, args, scopes)).structuredContent;
  return { ws, call };
}

test('JPEG inspection accepts real JPEGs and rejects others', () => {
  const info = inspectJpeg(decodeBase64(JPG));
  assert.deepEqual(info, { width: 64, height: 48, components: 3, mimeType: 'image/jpeg' });
  const png = new Uint8Array(100); png.set([0x89, 0x50, 0x4e, 0x47]);
  assert.throws(() => inspectJpeg(png), (e) => e.code === 'unsupported_image');
  const big = new Uint8Array(MAX_IMAGE_BYTES + 1); big[0] = 0xff; big[1] = 0xd8;
  assert.throws(() => inspectJpeg(big), (e) => e.code === 'image_too_large');
  assert.throws(() => decodeBase64('not base64!'), (e) => e.code === 'invalid_image');
});

test('illustrate: prepare, attach, list, get, cross-book isolation', async () => {
  const s = setup();
  await s.call('booksmith.create_book', { title: 'Heron Book' });
  await s.call('booksmith.create_chapter', { bookSlug: 'heron-book', title: 'Dawn', text: 'Mist on the river.' });
  const { figure } = await s.call('booksmith.prepare_figure', { bookSlug: 'heron-book', caption: 'The heron', description: 'A heron in mist', chapterSlug: 'dawn' });
  assert.equal(figure.status, 'awaiting-image');
  const att = await s.call('booksmith.attach_figure_image', { bookSlug: 'heron-book', figureId: figure.id, imageBase64: JPG });
  assert.equal(att.figure.status, 'illustrated');
  assert.equal(att.figure.chapterSlug, 'dawn');
  assert.equal(att.figure.image.width, 64);
  const list = await s.call('booksmith.list_figures', { bookSlug: 'heron-book' });
  assert.equal(list.figures.length, 1);
  assert.equal(list.figures[0].image.sha256.length, 64);
  const got = await s.call('booksmith.get_figure', { bookSlug: 'heron-book', figureId: figure.id });
  assert.equal(got.figure.base64, JPG);
  await s.call('booksmith.create_book', { title: 'Other Book' });
  await assert.rejects(() => s.call('booksmith.get_figure', { bookSlug: 'other-book', figureId: figure.id }), (e) => e.code === 'figure_not_found');
  await assert.rejects(() => s.call('booksmith.attach_figure_image', { bookSlug: 'heron-book', figureId: figure.id, imageBase64: Buffer.from('GIF89a'.repeat(20)).toString('base64') }), (e) => e.code === 'unsupported_image');
  await assert.rejects(() => s.call('booksmith.attach_figure_image', { bookSlug: 'heron-book', figureId: figure.id, imageBase64: JPG }, ['booksmith:read']), (e) => e.code === 'insufficient_scope');
});

test('save_chapter: optimistic expectedHash, conflict carries the fresh record', async () => {
  const s = setup();
  await s.call('booksmith.create_book', { title: 'Save Book' });
  await s.call('booksmith.create_chapter', { bookSlug: 'save-book', title: 'One', text: 'First draft.' });
  const c = await s.call('booksmith.get_chapter', { bookSlug: 'save-book', chapterSlug: 'one' });
  const saved = await s.call('booksmith.save_chapter', { bookSlug: 'save-book', chapterSlug: 'one', text: 'Second draft, longer now.', expectedHash: c.hash, title: 'Chapter One' });
  assert.equal(saved.chapter.words, 4);
  assert.equal(saved.chapter.title, 'Chapter One');
  assert.equal(saved.chapter.previousHash, c.hash);
  await assert.rejects(() => s.call('booksmith.save_chapter', { bookSlug: 'save-book', chapterSlug: 'one', text: 'stale', expectedHash: c.hash }),
    (e) => e.code === 'BOOKSMITH_CONFLICT' && e.current.text === 'Second draft, longer now.' && e.current.hash === saved.chapter.hash);
});

test('PDF export embeds the illustration and is structurally valid', async () => {
  const s = setup();
  await s.call('booksmith.create_book', { title: 'Pdf Book', description: 'A test (with parens) \\ and “quotes”.' });
  const long = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');
  await s.call('booksmith.create_chapter', { bookSlug: 'pdf-book', title: 'Long', text: `${long}\n\n${long}\n\n${long}` });
  const { figure } = await s.call('booksmith.prepare_figure', { bookSlug: 'pdf-book', caption: 'Sun', description: 'Sun', chapterSlug: 'long' });
  await s.call('booksmith.attach_figure_image', { bookSlug: 'pdf-book', figureId: figure.id, imageBase64: JPG });
  const { job } = await s.call('booksmith.request_export', { bookSlug: 'pdf-book', format: 'pdf' });
  assert.equal(job.status, 'succeeded');
  assert.equal(job.detail.illustrations, 1);
  const file = (await s.call('booksmith.download_export', { jobId: job.id })).file;
  const pdf = Buffer.from(file.base64, 'base64');
  const txt = pdf.toString('latin1');
  assert.ok(txt.startsWith('%PDF-1.4'));
  assert.match(txt, /\/Subtype \/Image \/Width 64 \/Height 48 .*\/Filter \/DCTDecode/);
  assert.ok(pdf.includes(decodeBase64(JPG)), 'exact JPEG bytes embedded');
  const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(txt)[1]);
  assert.equal(txt.slice(xref, xref + 4), 'xref');
  const count = Number(/\/Count (\d+)/.exec(txt)[1]);
  assert.ok(count >= 3, `long chapter paginates (${count} pages)`);
  // every xref offset points at "N 0 obj"
  const entries = txt.slice(xref).split('\n').slice(3).filter((l) => / 00000 n $/.test(l));
  entries.forEach((l, i) => assert.equal(txt.slice(Number(l.slice(0, 10)), Number(l.slice(0, 10)) + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`));
  for (const format of ['epub', 'docx', 'markdown']) {
    const r = await s.call('booksmith.request_export', { bookSlug: 'pdf-book', format });
    const bytes = Buffer.from((await s.call('booksmith.download_export', { jobId: r.job.id })).file.base64, 'base64');
    if (format === 'markdown') assert.ok(bytes.toString().includes('data:image/jpeg;base64,'), 'markdown inlines the image');
    else assert.ok(bytes.includes(decodeBase64(JPG)), `${format} embeds the image`);
  }
  const again = await s.call('booksmith.request_export', { bookSlug: 'pdf-book', format: 'pdf' });
  assert.equal(again.job.artifact.sha256, job.artifact.sha256, 'deterministic');
});

test('PDF writer escapes strings and maps WinAnsi', () => {
  assert.deepEqual(toWinAnsi('a“b”—€'), [0x61, 0x93, 0x62, 0x94, 0x97, 0x80]);
  assert.deepEqual(toWinAnsi('漢'), [0x3f]);
  const { bytes, pages } = buildPdfFromBlocks([{ type: 'p', text: 'x (y) \\ z' }]);
  assert.equal(pages, 1);
  assert.match(Buffer.from(bytes).toString('latin1'), /\(x \\\(y\\\) \\\\ z\) Tj/);
});

test('Aetherion converses through scoped tools and never claims an LLM', async () => {
  const s = setup();
  const callTool = (name, args) => s.call(name, args);
  let ctx = {};
  const say = async (message) => { const r = await converse({ message, context: ctx }, callTool); ctx = r.context; return r; };
  assert.equal(AETHERION_ENGINE.llm, false);
  assert.match((await say('help')).reply, /create a book/);
  const created = await say('create a book called "The River Road"');
  assert.equal(ctx.bookSlug, 'the-river-road');
  assert.deepEqual(created.actions, [{ tool: 'booksmith.create_book', ok: true }]);
  await say('add a chapter called Morning');
  const w = await say('write in morning: The fog lifted slowly over the water.');
  assert.match(w.reply, /now has 7 words/);
  await say('write in Morning: A heron waited.');
  const read = await say('read chapter morning');
  assert.match(read.reply, /fog lifted[\s\S]*heron waited/);
  const ill = await say('illustrate morning: a heron standing in mist');
  assert.ok(ill.figureId);
  const st = await say('how many words');
  assert.match(st.reply, /1 chapter, 10 words, 1 figure/);
  const ex = await say('export as pdf');
  assert.ok(ex.jobId);
  assert.match(ex.reply, /PDF export is ready/);
  const nope = await say('open no-such-book');
  assert.match(nope.reply, /could not find/);
  const bad = await say('write in missing: text');
  assert.match(bad.reply, /no chapter/);
  const ro = await converse({ message: 'create a book called Forbidden', context: {} }, (n, a) => s.call(n, a, ['booksmith:read']));
  assert.equal(ro.error, 'insufficient_scope');
  assert.equal((await s.call('booksmith.list_books', {})).books.length, 1);
});

test('the served web app is current, CSP-safe and uses no innerHTML', () => {
  assert.equal(readFileSync(new URL('../src/ui-assets.mjs', import.meta.url), 'utf8'), renderAssets(), 'run npm run build:ui');
  const html = UI_ASSETS['/'].body;
  assert.match(html, /<script type="module" src="\/app.js"><\/script>/);
  assert.doesNotMatch(html, /<script>(?!<)/, 'no inline scripts');
  assert.doesNotMatch(UI_ASSETS['/app.js'].body, /innerHTML|eval\(|new Function/);
  assert.match(UI_ASSETS['/app.js'].body, /sessionStorage/);
  assert.doesNotMatch(UI_ASSETS['/app.js'].body, /localStorage|document\.cookie/);
});

test('health provenance accepts real git commit ids (40-hex) and rejects junk', async () => {
  const { isGitCommit } = await import('../src/policy.mjs');
  assert.equal(isGitCommit('595d6970d3d6e38c49112158185afce689ea45ea'), true);
  assert.equal(isGitCommit('a'.repeat(64)), true);
  for (const bad of ['UNSET', 'A'.repeat(40), 'a'.repeat(39), 'a'.repeat(41), null, undefined]) assert.equal(isGitCommit(bad), false, String(bad));
});
