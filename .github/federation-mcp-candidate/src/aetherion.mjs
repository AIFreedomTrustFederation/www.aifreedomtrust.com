// Aetherion conversational layer for the hosted Booksmith workspace.
//
// Aetherion turns an author's plain-language messages into Booksmith MCP tool
// calls and answers in prose. Every action runs through the SAME scoped tool
// path as an MCP client (the caller's bearer scopes, inside the caller's own
// workspace Durable Object), so the conversation can never do more than the
// author's token allows.
//
// Honest engine statement: commands ("create a book", "write in", "export")
// are handled by a deterministic intent engine ("aetherion-intent/0.1") and
// report `engine.llm: false`. Drafting ("develop <chapter>") and open-ended
// questions use the hosted model (Cloudflare Workers AI, see inference.mjs)
// when the gateway passes a `generate` function, and those replies report the
// hosted engine (`llm: true`, provider and model). A model draft is NEVER
// written directly: it is staged with booksmith.propose_revision and changes
// nothing until the author says "accept the draft". Without hosted inference
// (or when the author's hourly budget is spent) Aetherion falls back to the
// scripted path and says so.
export const AETHERION_ENGINE = Object.freeze({ id: 'aetherion-intent/0.1', llm: false });
export const MAX_DRAFT_CONTEXT_CHARS = 16000;
const REVISION_ID = /^[0-9a-f-]{16,64}$/i;

const HELP = [
  'I can work on your books with you. Try:',
  '• "list my books"',
  '• "create a book called The River Road"',
  '• "open the-river-road" (then I remember which book we are in)',
  '• "add a chapter called Morning"',
  '• "write in morning: The fog lifted slowly over the water."',
  '• "read chapter morning"',
  '• "illustrate morning: a heron standing in mist" (then attach your picture in the Illustrations panel)',
  '• "how many words" or "outline"',
  '• "export as pdf" (or docx, epub, markdown)',
  '• "develop morning: make the river scene more vivid" (hosted drafting; I propose a revision and you "accept the draft" or "reject the draft")',
].join('\n');

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const unquote = (s) => String(s).trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim();
const countWords = (s) => (String(s).match(/\S+/g) || []).length;
const fallbackNote = (code) => ({
  ai_unavailable: 'hosted drafting is not available on this server',
  ai_rate_limited: 'your hourly drafting budget is used up',
  ai_timeout: 'the hosted model did not answer in time',
}[code] ?? 'the hosted model is unavailable right now');

// Strip a code fence or a "Here is…" preface a model may wrap around a draft.
export function cleanDraft(text) {
  let t = String(text ?? '').trim();
  const fence = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(t);
  if (fence) t = fence[1].trim();
  t = t.replace(/^(?:here(?:'s| is)[^\n]{0,120}:\s*\n)/i, '').trim();
  return t;
}

const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);

function resolveChapter(book, ref) {
  const r = unquote(ref).toLowerCase();
  if (!book || !Array.isArray(book.chapters)) return null;
  return book.chapters.find((c) => c.slug === r) || book.chapters.find((c) => c.title.toLowerCase() === r) ||
    book.chapters.find((c) => c.slug === slugify(r)) || null;
}

// callTool(name, args) -> structuredContent (throws PolicyError-like errors with .code/.message)
// generate(messages) -> Promise<string> (optional, hosted inference; may throw {code})
export async function converse({ message, context = {} }, callTool, { generate = null, engine = null } = {}) {
  const text = String(message ?? '').trim();
  const ctx = {
    bookSlug: typeof context.bookSlug === 'string' && SLUG.test(context.bookSlug) ? context.bookSlug : null,
    revisionId: typeof context.revisionId === 'string' && REVISION_ID.test(context.revisionId) ? context.revisionId : null,
  };
  const hosted = engine && engine.llm ? engine : { id: 'aetherion-hosted/0.1', llm: true };
  const actions = [];
  const run = async (tool, args) => {
    try {
      const result = await callTool(tool, args);
      actions.push({ tool, ok: true });
      return result;
    } catch (e) {
      actions.push({ tool, ok: false, code: e?.code ?? 'error' });
      throw e;
    }
  };
  const reply = (r, extra = {}) => ({ reply: r, actions, context: ctx, engine: AETHERION_ENGINE, ...extra });
  const needBook = () => reply('Which book should we work in? Say "open <book>" or "create a book called …" first.');
  const getBook = async () => (await run('booksmith.get_book', { bookSlug: ctx.bookSlug })).book;

  if (!text || text.length > 4000) return reply(text ? 'That message is too long for one turn; please split it.' : HELP);
  let m;
  try {
    if (/^(help|\?|what can you do)/i.test(text) || /^(hi|hello|hey)\b/i.test(text)) return reply(`Hello, I am Aetherion. ${HELP}`);

    if (/\b(list|show)\b.*\bbooks?\b/i.test(text) || /^my books$/i.test(text)) {
      const { books } = await run('booksmith.list_books', {});
      if (!books.length) return reply('Your library is empty. Say "create a book called …" to begin.');
      return reply(`You have ${books.length} book${books.length === 1 ? '' : 's'}:\n` + books.map((b) => `• ${b.title} (${b.slug}) — ${b.chapters.length} chapter${b.chapters.length === 1 ? '' : 's'}`).join('\n'));
    }

    if ((m = /^(?:please\s+)?(?:create|start|begin|new)\s+(?:a\s+|my\s+)?(?:new\s+)?book(?:\s+(?:called|titled|named))?\s*[:\-]?\s*(.+)$/i.exec(text))) {
      const title = unquote(m[1]).slice(0, 200);
      if (!title) return reply('What should the book be called?');
      const book = await run('booksmith.create_book', { title });
      ctx.bookSlug = book.slug;
      return reply(`Created “${book.title}” (${book.slug}). It is private to your account. Next, say "add a chapter called …".`);
    }

    if ((m = /^(?:open|use|switch to|work on)\s+(?:the\s+)?(?:book\s+)?(.+)$/i.exec(text))) {
      const ref = unquote(m[1]);
      const { books } = await run('booksmith.list_books', {});
      const b = books.find((x) => x.slug === ref.toLowerCase()) || books.find((x) => x.title.toLowerCase() === ref.toLowerCase()) || books.find((x) => x.slug === slugify(ref));
      if (!b) return reply(`I could not find a book matching “${ref}”. Say "list my books" to see them.`);
      ctx.bookSlug = b.slug;
      return reply(`Now working in “${b.title}” (${b.chapters.length} chapter${b.chapters.length === 1 ? '' : 's'}).`);
    }

    if ((m = /^(?:add|create|new|start)\s+(?:a\s+)?(?:new\s+)?chapter(?:\s+(?:called|titled|named))?\s*[:\-]?\s*(.+)$/i.exec(text))) {
      if (!ctx.bookSlug) return needBook();
      const title = unquote(m[1]).slice(0, 200);
      const c = await run('booksmith.create_chapter', { bookSlug: ctx.bookSlug, title });
      return reply(`Added chapter “${title}” (${c.chapterSlug}). Say "write in ${c.chapterSlug}: …" to add text.`);
    }

    if ((m = /^(?:write|append|add text)\s+(?:in|to)\s+(?:chapter\s+)?(.+?)\s*:\s*([\s\S]+)$/i.exec(text))) {
      if (!ctx.bookSlug) return needBook();
      const book = await getBook();
      const ch = resolveChapter(book, m[1]);
      if (!ch) return reply(`There is no chapter “${unquote(m[1])}” in this book.`);
      const cur = await run('booksmith.get_chapter', { bookSlug: ctx.bookSlug, chapterSlug: ch.slug });
      const next = cur.text ? `${cur.text}\n\n${m[2].trim()}` : m[2].trim();
      const saved = await run('booksmith.save_chapter', { bookSlug: ctx.bookSlug, chapterSlug: ch.slug, text: next, expectedHash: cur.hash });
      return reply(`Added to “${ch.title}”. It now has ${saved.chapter.words} words (saved, hash ${saved.chapter.hash.slice(0, 12)}…).`);
    }

    if ((m = /^(?:read|show)\s+(?:chapter\s+)?(.+)$/i.exec(text)) && !/\bbooks?\b/i.test(text)) {
      if (!ctx.bookSlug) return needBook();
      const book = await getBook();
      const ch = resolveChapter(book, m[1]);
      if (!ch) return reply(`There is no chapter “${unquote(m[1])}” in this book.`);
      const cur = await run('booksmith.get_chapter', { bookSlug: ctx.bookSlug, chapterSlug: ch.slug });
      const excerpt = cur.text.length > 1200 ? `${cur.text.slice(0, 1200)}…` : cur.text;
      return reply(`“${cur.title}” (${cur.words} words):\n\n${excerpt || '(empty so far)'}`);
    }

    if ((m = /^(?:illustrate|draw|picture)\s+(?:chapter\s+)?(.+?)\s*:\s*([\s\S]+)$/i.exec(text))) {
      if (!ctx.bookSlug) return needBook();
      const book = await getBook();
      const ch = resolveChapter(book, m[1]);
      if (!ch) return reply(`There is no chapter “${unquote(m[1])}” in this book.`);
      const brief = m[2].trim().slice(0, 2000);
      const caption = brief.split(/[.!?\n]/)[0].slice(0, 300) || 'Illustration';
      const f = await run('booksmith.prepare_figure', { bookSlug: ctx.bookSlug, caption, description: brief, chapterSlug: ch.slug });
      return reply(`I stored the illustration brief for “${ch.title}”. Attach your picture in the Illustrations panel (figure ${f.figure.id.slice(0, 8)}); it will appear after that chapter in every export. I do not generate images myself.`, { figureId: f.figure.id });
    }

    if ((m = /^(accept|apply|keep|reject|discard|drop)\s+(?:the\s+)?(?:draft|revision|proposal)\b/i.exec(text))) {
      if (!ctx.bookSlug) return needBook();
      if (!ctx.revisionId) return reply('There is no pending draft. Say "develop <chapter>" first.');
      const accept = /^(accept|apply|keep)$/i.test(m[1]);
      const id = ctx.revisionId;
      ctx.revisionId = null;
      if (!accept) {
        await run('booksmith.reject_revision', { bookSlug: ctx.bookSlug, revisionId: id });
        return reply('Discarded the draft. The chapter is unchanged.');
      }
      const r = await run('booksmith.accept_revision', { bookSlug: ctx.bookSlug, revisionId: id });
      return reply(`Accepted. “${r.revision.chapterSlug}” now holds the draft (${r.revision.words} words, hash ${r.revision.newHash.slice(0, 12)}…).`);
    }

    if ((m = /^(?:develop|draft|continue|expand|revise|rewrite|improve)\s+(?:the\s+)?(?:chapter\s+)?(.+?)(?:\s*:\s*([\s\S]+))?$/i.exec(text))) {
      if (!ctx.bookSlug) return needBook();
      const book = await getBook();
      const ch = resolveChapter(book, m[1]);
      if (!ch) return reply(`There is no chapter “${unquote(m[1])}” in this book.`);
      if (!generate) {
        return reply(`I cannot draft “${ch.title}” right now: ${fallbackNote('ai_unavailable')}. You can still add text yourself with "write in ${ch.slug}: …".`, { fallback: 'ai_unavailable' });
      }
      const cur = await run('booksmith.get_chapter', { bookSlug: ctx.bookSlug, chapterSlug: ch.slug });
      if (cur.text.length > MAX_DRAFT_CONTEXT_CHARS) {
        return reply(`“${ch.title}” is longer than ${MAX_DRAFT_CONTEXT_CHARS} characters, so I would only see part of it. I will not draft from a truncated chapter; split it into smaller chapters first.`, { fallback: 'context_too_long' });
      }
      const instructions = (m[2] || '').trim().slice(0, 2000) || 'Develop and extend this chapter, keeping its events, characters and voice.';
      let draft;
      try {
        draft = cleanDraft(await generate([
          { role: 'system', content: `You are Aetherion, a careful co-author helping an author write the book “${book.title}”. Write in the author's voice and language. Reply with ONLY the complete new text of the chapter: no title, no preface, no notes, no Markdown headings.` },
          { role: 'user', content: `Chapter: “${ch.title}”.\nInstructions: ${instructions}\n\nCurrent chapter text:\n<<<\n${cur.text || '(empty — start the chapter)'}\n>>>` },
        ]));
      } catch (e) {
        const code = e?.code ?? 'ai_error';
        return reply(`I could not draft “${ch.title}” right now: ${fallbackNote(code)}. Nothing changed. You can still add text yourself with "write in ${ch.slug}: …".`, { fallback: code });
      }
      if (!draft) return reply('The hosted model returned an empty draft; nothing changed.', { fallback: 'ai_empty' });
      const p = await run('booksmith.propose_revision', { bookSlug: ctx.bookSlug, chapterSlug: ch.slug, text: draft, note: `Aetherion hosted draft (${hosted.model ?? 'workers-ai'})`.slice(0, 500) });
      ctx.revisionId = p.revision.id;
      const preview = draft.length > 1500 ? `${draft.slice(0, 1500)}…` : draft;
      return reply(`Here is my draft of “${ch.title}” (${countWords(draft)} words). It is saved as a proposed revision; your chapter is unchanged until you say "accept the draft" (or "reject the draft").\n\n${preview}`,
        { engine: hosted, revisionId: p.revision.id });
    }

    if (/\b(how many words|word count|outline|summary|status)\b/i.test(text)) {
      if (!ctx.bookSlug) return needBook();
      const book = await getBook();
      const total = book.chapters.reduce((n, c) => n + c.words, 0);
      return reply(`“${book.title}”: ${book.chapters.length} chapter${book.chapters.length === 1 ? '' : 's'}, ${total} words, ${book.figures} figure${book.figures === 1 ? '' : 's'}.\n` +
        book.chapters.map((c, i) => `${i + 1}. ${c.title} — ${c.words} words`).join('\n'));
    }

    if ((m = /\bexport\b.*?\b(pdf|docx|word|epub|markdown|md)\b/i.exec(text))) {
      if (!ctx.bookSlug) return needBook();
      const fmt = { word: 'docx', md: 'markdown' }[m[1].toLowerCase()] ?? m[1].toLowerCase();
      const out = await run('booksmith.request_export', { bookSlug: ctx.bookSlug, format: fmt });
      const job = out.job;
      return reply(`Your ${fmt.toUpperCase()} export is ready: ${job.artifact.name}, ${job.artifact.sizeBytes} bytes, sha256 ${job.artifact.sha256.slice(0, 16)}…. Use the download button to save it.`, { jobId: job.id });
    }
  } catch (e) {
    const code = e?.code ?? 'error';
    return reply(`That did not work (${code}): ${e?.message ?? 'unexpected error'}`, { error: code });
  }
  if (generate) {
    let outline = '';
    try {
      if (ctx.bookSlug) {
        const book = await getBook();
        outline = `The author is working on “${book.title}” with chapters: ${book.chapters.map((c) => `${c.title} (${c.words} words)`).join('; ') || 'none yet'}.`;
      }
      const answer = await generate([
        { role: 'system', content: `You are Aetherion, a warm, precise writing companion inside Booksmith AI. ${outline} You cannot change the book in this reply. When the author wants text written or changed, tell them to say "develop <chapter>: <instructions>" (you then propose a revision they accept or reject). Answer in at most 250 words.` },
        { role: 'user', content: text },
      ]);
      return reply(answer, { engine: hosted });
    } catch (e) {
      return reply(`I did not understand that yet. ${HELP}`, { fallback: e?.code ?? 'ai_error' });
    }
  }
  return reply(`I did not understand that yet. ${HELP}`);
}
