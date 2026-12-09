// The Booksmith MCP tool registry for the Federation MCP gateway.
// Every tool is typed (JSON Schema subset validated by policy.mjs), narrowly
// scoped (scope ids checked against the token on every call) and structurally
// tenant-isolated: handlers receive the caller's own workspace object and can
// only ever touch that author's data.
//
// Boundaries (never crossed here): no shell, no git, no filesystem paths, no
// arbitrary HTTP fetching, no access to Federation-owned manuscripts, no
// publication — request_export produces author-owned artifacts only.
import { PolicyError, sha256Hex, validateArgs } from './policy.mjs';
import { exportArtifact } from './exports.mjs';
import { MAX_IMAGE_BYTES } from './images.mjs';

const SLUG_HINT = 'lowercase letters, digits and hyphens';
const UUID_HINT = 'an id returned by a previous tool call';

// Handlers return the workspace result directly: executeTool puts it into
// both content (JSON text) and structuredContent. (A historical ok() wrapper
// double-wrapped results; removed for a flat, predictable shape.)

// tools/list inputSchema fragments are reused for validation.
const TOOLS = [
  {
    name: 'booksmith.list_books', title: 'List your books', scopes: ['booksmith:read'], readOnly: true,
    description: 'List every book in your private Booksmith workspace, with each book\u2019s chapters, word counts and content hashes. Only your own workspace is ever visible.',
    input: { type: 'object', properties: {}, required: [], additionalProperties: false },
    run: (ws) => ws.listBooks(),
  },
  {
    name: 'booksmith.create_book', title: 'Create a private book', scopes: ['booksmith:write'], readOnly: false,
    description: 'Create a new private book in your workspace. The slug is derived from the title unless you provide one. Creating a book never publishes anything.',
    input: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 200 },
        description: { type: 'string', maxLength: 1000 },
        slug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$', maxLength: 64 },
      },
      required: ['title'], additionalProperties: false,
    },
    run: (ws, args) => ws.createBook(args),
  },
  {
    name: 'booksmith.get_book', title: 'Get one book', scopes: ['booksmith:read'], readOnly: true,
    description: 'Get one book\u2019s metadata, chapters, source/citation/figure counts and pending revision count.',
    input: {
      type: 'object',
      properties: { bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' } },
      required: ['bookSlug'], additionalProperties: false,
    },
    run: (ws, args) => ws.getBook(args),
  },
  {
    name: 'booksmith.get_chapter', title: 'Read a chapter', scopes: ['booksmith:read'], readOnly: true,
    description: 'Read one chapter\u2019s full text with its sha256 content hash and word count (the same contract as the local Booksmith Runtime manuscript read).',
    input: {
      type: 'object',
      properties: {
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        chapterSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,63}$' },
      },
      required: ['bookSlug', 'chapterSlug'], additionalProperties: false,
    },
    run: (ws, args) => ws.getChapter(args),
  },
  {
    name: 'booksmith.create_chapter', title: 'Create a chapter', scopes: ['booksmith:write'], readOnly: false,
    description: 'Create a new chapter in one of your books, optionally with initial text. The chapter is private until you publish it yourself.',
    input: {
      type: 'object',
      properties: {
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        title: { type: 'string', minLength: 1, maxLength: 200 },
        text: { type: 'string', maxLengthBytes: 524288 },
        slug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,63}$' },
      },
      required: ['bookSlug', 'title'], additionalProperties: false,
    },
    run: (ws, args) => ws.createChapter(args),
  },
  {
    name: 'booksmith.propose_revision', title: 'Propose a chapter revision', scopes: ['booksmith:write'], readOnly: false,
    description: 'Stage a proposed new text for an existing chapter. A proposal changes nothing until you explicitly accept it. The proposal records the chapter hash it was based on.',
    input: {
      type: 'object',
      properties: {
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        chapterSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,63}$' },
        text: { type: 'string', maxLengthBytes: 524288 },
        note: { type: 'string', maxLength: 500 },
      },
      required: ['bookSlug', 'chapterSlug', 'text'], additionalProperties: false,
    },
    run: (ws, args) => ws.proposeRevision(args),
  },
  {
    name: 'booksmith.save_chapter', title: 'Save a chapter (author edit)', scopes: ['booksmith:write'], readOnly: false,
    description: 'Save your edited chapter text (and optionally its title) directly. expectedHash must be the hash you loaded: if the chapter changed meanwhile you get BOOKSMITH_CONFLICT with the fresh current record, exactly like the Booksmith Runtime manuscript save.',
    input: {
      type: 'object',
      properties: {
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        chapterSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,63}$' },
        text: { type: 'string', maxLengthBytes: 524288 },
        expectedHash: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        title: { type: 'string', minLength: 1, maxLength: 200 },
      },
      required: ['bookSlug', 'chapterSlug', 'text', 'expectedHash'], additionalProperties: false,
    },
    run: (ws, args) => ws.saveChapter(args),
  },
  {
    name: 'booksmith.review_revision', title: 'Review a proposed revision', scopes: ['booksmith:read'], readOnly: true,
    description: 'Inspect a proposed revision: diff statistics, whether the chapter changed since the proposal (baseChanged), and its status. Nothing is applied.',
    input: {
      type: 'object',
      properties: {
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        revisionId: { type: 'string', minLength: 16, maxLength: 64 },
      },
      required: ['bookSlug', 'revisionId'], additionalProperties: false,
    },
    run: (ws, args) => ws.reviewRevision(args),
  },
  {
    name: 'booksmith.accept_revision', title: 'Accept a revision (author consent)', scopes: ['booksmith:write'], readOnly: false,
    description: 'Apply a proposed revision to the chapter. Acceptance re-verifies the base hash: if the chapter changed since the proposal you get a BOOKSMITH_CONFLICT error with the fresh current record — the author-sovereignty check of the canonical Booksmith Runtime. Only the author can accept.',
    input: {
      type: 'object',
      properties: {
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        revisionId: { type: 'string', minLength: 16, maxLength: 64 },
        expectedBaseHash: { type: 'string', pattern: '^[0-9a-f]{64}$', description: 'Optional sha256 the chapter must still have (defaults to the proposal\u2019s base hash).' },
      },
      required: ['bookSlug', 'revisionId'], additionalProperties: false,
    },
    run: (ws, args) => ws.acceptRevision(args),
  },
  {
    name: 'booksmith.reject_revision', title: 'Reject a proposed revision', scopes: ['booksmith:write'], readOnly: false,
    description: 'Reject a proposed revision without applying it. The proposal text stays in your history with status rejected.',
    input: {
      type: 'object',
      properties: {
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        revisionId: { type: 'string', minLength: 16, maxLength: 64 },
      },
      required: ['bookSlug', 'revisionId'], additionalProperties: false,
    },
    run: (ws, args) => ws.rejectRevision(args),
  },
  {
    name: 'booksmith.search_sources', title: 'Search your sources', scopes: ['booksmith:read'], readOnly: true,
    description: 'Full-text search over the sources you added to your books. Only your own sources are searched.',
    input: {
      type: 'object',
      properties: {
        q: { type: 'string', minLength: 2, maxLength: 200 },
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
      required: ['q'], additionalProperties: false,
    },
    run: (ws, args) => ws.searchSources(args),
  },
  {
    name: 'booksmith.add_source', title: 'Add a source', scopes: ['booksmith:write'], readOnly: false,
    description: 'Add a research source (text you paste) to one of your books. A URL is stored as reference metadata only — the gateway never fetches it. Use the local Booksmith Runtime for URL/file imports.',
    input: {
      type: 'object',
      properties: {
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        title: { type: 'string', minLength: 1, maxLength: 300 },
        text: { type: 'string', minLength: 1, maxLengthBytes: 524288 },
        url: { type: 'string', maxLength: 2000 },
        rightsStatus: { type: 'string', maxLength: 200 },
        notes: { type: 'string', maxLength: 2000 },
      },
      required: ['bookSlug', 'title', 'text'], additionalProperties: false,
    },
    run: (ws, args) => ws.addSource(args),
  },
  {
    name: 'booksmith.manage_citations', title: 'Manage citations', scopes: ['booksmith:write'], readOnly: false,
    description: 'List, add or remove citation keys in one of your books. Keys can reference one of your sources.',
    input: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'remove'] },
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        key: { type: 'string', maxLength: 200 },
        sourceId: { type: 'string', minLength: 16, maxLength: 64 },
        note: { type: 'string', maxLength: 1000 },
      },
      required: ['action', 'bookSlug'], additionalProperties: false,
    },
    run: (ws, args) => ws.manageCitations(args),
  },
  {
    name: 'booksmith.prepare_figure', title: 'Prepare a figure (illustration brief)', scopes: ['booksmith:write'], readOnly: false,
    description: 'Store an illustration brief (caption + description) with your book, optionally placed after a chapter. Attach the picture itself with booksmith.attach_figure_image; no hosted image-generation provider is commissioned, so the gateway never invents images.',
    input: {
      type: 'object',
      properties: {
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        caption: { type: 'string', minLength: 1, maxLength: 300 },
        description: { type: 'string', minLength: 1, maxLength: 2000 },
        chapterSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,63}$' },
      },
      required: ['bookSlug', 'caption', 'description'], additionalProperties: false,
    },
    run: (ws, args) => ws.prepareFigure(args),
  },
  {
    name: 'booksmith.attach_figure_image', title: 'Attach an illustration image', scopes: ['booksmith:write'], readOnly: false,
    description: `Attach your own illustration to a prepared figure as base64 JPEG (8-bit grayscale or colour, at most ${MAX_IMAGE_BYTES} bytes; 900 KiB per book). The image is embedded in every export format. Optionally (re)place the figure after a chapter.`,
    input: {
      type: 'object',
      properties: {
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        figureId: { type: 'string', minLength: 16, maxLength: 64 },
        imageBase64: { type: 'string', minLength: 64, maxLength: 560000 },
        chapterSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,63}$' },
      },
      required: ['bookSlug', 'figureId', 'imageBase64'], additionalProperties: false,
    },
    run: (ws, args) => ws.attachFigureImage(args),
  },
  {
    name: 'booksmith.list_figures', title: 'List a book\u2019s figures', scopes: ['booksmith:read'], readOnly: true,
    description: 'List the figures of one of your books: caption, brief, placement, status and image metadata (no image bytes).',
    input: {
      type: 'object',
      properties: { bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' } },
      required: ['bookSlug'], additionalProperties: false,
    },
    run: (ws, args) => ws.listFigures(args),
  },
  {
    name: 'booksmith.get_figure', title: 'Get one figure with its image', scopes: ['booksmith:read'], readOnly: true,
    description: 'Get one figure of your book including the attached JPEG as base64 (null when no image is attached yet).',
    input: {
      type: 'object',
      properties: {
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        figureId: { type: 'string', minLength: 16, maxLength: 64 },
      },
      required: ['bookSlug', 'figureId'], additionalProperties: false,
    },
    run: (ws, args) => ws.getFigure(args),
  },
  {
    name: 'booksmith.request_export', title: 'Export a book', scopes: ['booksmith:export'], readOnly: false,
    description: 'Export one of your books as markdown, epub, docx or pdf. Every format is produced by the gateway as a deterministic, verifiable job (sha256 + size) with your illustrations embedded. The PDF is a portable reading/printing PDF (US Letter, Helvetica); professional LaTeX typesetting remains the local Booksmith Runtime.',
    input: {
      type: 'object',
      properties: {
        bookSlug: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,63}$' },
        format: { type: 'string', enum: ['markdown', 'epub', 'docx', 'pdf'] },
      },
      required: ['bookSlug', 'format'], additionalProperties: false,
    },
    run: async (ws, args) => {
      const { bookSlug, format } = args;
      const book = ws.getBook({ bookSlug }).book;
      const chapters = [];
      for (const c of book.chapters) chapters.push(ws.getChapter({ bookSlug, chapterSlug: c.slug }));
      const figures = ws.figuresForExport(book);
      const artifact = exportArtifact(format, book, chapters, figures);
      const sha = await sha256Hex(artifact.bytes);
      const id = ws.createJob(book, artifact.kind, 'succeeded',
        { requestedFormat: format, chapters: chapters.length, illustrations: figures.length, deterministic: true },
        { name: artifact.filename, mimeType: artifact.mimeType, sha256: sha, sizeBytes: artifact.bytes.length, b64: base64(artifact.bytes) });
      ws._log('export.completed', { book: bookSlug, format, sha256: sha, bytes: artifact.bytes.length });
      return ws.getJobStatus({ jobId: id });
    },
  },
  {
    name: 'booksmith.get_job_status', title: 'Get a job\u2019s status', scopes: ['booksmith:read'], readOnly: true,
    description: `Get the status of a job in your workspace (${UUID_HINT}).`,
    input: {
      type: 'object',
      properties: { jobId: { type: 'string', minLength: 16, maxLength: 64 } },
      required: ['jobId'], additionalProperties: false,
    },
    run: (ws, args) => ws.getJobStatus(args),
  },
  {
    name: 'booksmith.download_export', title: 'Download an export artifact', scopes: ['booksmith:export'], readOnly: true,
    description: 'Fetch the finished export artifact (filename, mime type, sha256, size and base64 bytes) for one of your own completed export jobs.',
    input: {
      type: 'object',
      properties: { jobId: { type: 'string', minLength: 16, maxLength: 64 } },
      required: ['jobId'], additionalProperties: false,
    },
    run: (ws, args) => ws.downloadExport(args),
  },
];

export const TOOL_NAMES = Object.freeze(TOOLS.map((t) => t.name));

// Mutations that may overwrite, discard, remove or replace existing information.
// Mixed citation operations use the conservative destructive classification.
const DESTRUCTIVE_TOOLS = new Set([
  'booksmith.save_chapter', 'booksmith.accept_revision', 'booksmith.reject_revision',
  'booksmith.manage_citations', 'booksmith.attach_figure_image',
]);

export function toolsList() {
  return TOOLS.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.input,
    annotations: {
      title: t.title,
      readOnlyHint: t.readOnly === true,
      destructiveHint: DESTRUCTIVE_TOOLS.has(t.name),
      // The handlers are confined to the authenticated workspace and do not
      // fetch external URLs or publish to outside services.
      openWorldHint: false,
      requiredScopes: t.scopes,
    },
  }));
}

export function findTool(name) {
  return TOOLS.find((t) => t.name === name) ?? null;
}

// Execute a tool for one author's workspace. Scope check happens first (the
// caller passes the authenticated scopes); argument validation second; the
// handler last. Returns an MCP tool result payload.
export async function executeTool(tool, ws, args, scopes) {
  const missing = tool.scopes.filter((s) => !scopes.includes(s));
  if (missing.length) {
    throw new PolicyError(403, 'insufficient_scope', `this tool requires ${missing.join(', ')}`);
  }
  validateArgs(tool.input, args ?? {});
  ws.spendToolBudget();
  const value = await tool.run(ws, args ?? {});
  return {
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: value,
    isError: false,
  };
}

function base64(bytes) {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(s);
}
