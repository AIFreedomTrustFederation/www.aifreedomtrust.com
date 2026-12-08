// Aetherion conversational layer for the hosted Booksmith workspace.
//
// Aetherion turns an author's plain-language messages into Booksmith MCP tool
// calls and answers in prose. Every action runs through the SAME scoped tool
// path as an MCP client (the caller's bearer scopes, inside the caller's own
// workspace Durable Object), so the conversation can never do more than the
// author's token allows.
//
// Honest engine statement: this is a deterministic intent engine
// ("aetherion-intent/0.1"), not a large language model. No model provider is
// commissioned for the hosted gateway and none is faked; `engine.llm` is
// reported as false on every reply.
export const AETHERION_ENGINE = Object.freeze({ id: 'aetherion-intent/0.1', llm: false });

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
].join('\n');

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const unquote = (s) => String(s).trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim();
const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);

function resolveChapter(book, ref) {
  const r = unquote(ref).toLowerCase();
  if (!book || !Array.isArray(book.chapters)) return null;
  return book.chapters.find((c) => c.slug === r) || book.chapters.find((c) => c.title.toLowerCase() === r) ||
    book.chapters.find((c) => c.slug === slugify(r)) || null;
}

// callTool(name, args) -> structuredContent (throws PolicyError-like errors with .code/.message)
export async function converse({ message, context = {} }, callTool) {
  const text = String(message ?? '').trim();
  const ctx = { bookSlug: typeof context.bookSlug === 'string' && SLUG.test(context.bookSlug) ? context.bookSlug : null };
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
  return reply(`I did not understand that yet. ${HELP}`);
}
