// Hosted Aetherion drafting (Workers AI): engine wiring, per-author budget,
// proposal-only drafts, author consent and the scripted fallback.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { WorkspaceLogic } from '../src/workspace.mjs';
import { findTool, executeTool } from '../src/tools.mjs';
import { converse, cleanDraft, MAX_DRAFT_CONTEXT_CHARS } from '../src/aetherion.mjs';
import {
  generateText, extractText, hostedEngine, hostedStatus, InferenceError,
  AETHERION_MODEL_DEFAULT, AI_CALLS_PER_HOUR, AI_WINDOW_MS,
} from '../src/inference.mjs';

const ALL = ['booksmith:read', 'booksmith:write', 'booksmith:export'];

function setup() {
  const db = new DatabaseSync(':memory:');
  const storage = {
    sql: { exec(q, ...a) { const st = db.prepare(q); if (/^\s*SELECT/i.test(q)) return { toArray: () => st.all(...a) }; st.run(...a); return { toArray: () => [] }; } },
    transactionSync(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
  const clock = { now: 1_765_000_000_000 };
  const ws = new WorkspaceLogic(storage, { clock: () => (clock.now += 1000) });
  const call = async (name, args, scopes = ALL) => (await executeTool(findTool(name), ws, args, scopes)).structuredContent;
  return { ws, call, clock };
}

const ENGINE = hostedEngine({});

async function bookWithChapter(s, text = 'The fog lifted.') {
  await s.call('booksmith.create_book', { title: 'River' });
  await s.call('booksmith.create_chapter', { bookSlug: 'river', title: 'Morning', text });
}

test('engine and status describe Workers AI honestly', () => {
  assert.deepEqual({ ...ENGINE }, { id: 'aetherion-hosted/0.1', llm: true, provider: 'cloudflare-workers-ai', model: AETHERION_MODEL_DEFAULT });
  assert.equal(hostedStatus({}).available, false);
  assert.equal(hostedStatus({ AI: { run: async () => ({}) } }).available, true);
  assert.equal(hostedStatus({}).perAuthorPerHour, AI_CALLS_PER_HOUR);
  assert.equal(hostedEngine({ AETHERION_MODEL: '@cf/mistralai/mistral-small-3.1-24b-instruct' }).model, '@cf/mistralai/mistral-small-3.1-24b-instruct');
  assert.equal(hostedEngine({ AETHERION_MODEL: 'https://evil.example/model' }).model, AETHERION_MODEL_DEFAULT);
});

test('generateText reads both Workers AI response shapes and maps failures', async () => {
  assert.equal(extractText({ response: 'a' }), 'a');
  assert.equal(extractText({ choices: [{ message: { content: 'b' } }] }), 'b');
  assert.equal(extractText(null), '');
  let seen;
  const env = { AI: { run: async (model, input) => { seen = { model, input }; return { choices: [{ message: { content: '  Draft.  ' } }] }; } } };
  assert.equal(await generateText(env, [{ role: 'user', content: 'x' }]), 'Draft.');
  assert.equal(seen.model, AETHERION_MODEL_DEFAULT);
  assert.ok(seen.input.max_tokens > 0);
  await assert.rejects(generateText({}, []), (e) => e instanceof InferenceError && e.code === 'ai_unavailable');
  await assert.rejects(generateText({ AI: { run: async () => { throw new Error('boom'); } } }, []), (e) => e.code === 'ai_error');
  await assert.rejects(generateText({ AI: { run: async () => ({ response: '   ' }) } }, []), (e) => e.code === 'ai_empty');
  await assert.rejects(generateText({ AI: { run: () => new Promise(() => {}) } }, [], { timeoutMs: 20 }), (e) => e.code === 'ai_timeout');
});

test('per-author hosted budget: limit per hour, resets, survives tool-budget cleanup', () => {
  const s = setup();
  for (let i = 0; i < AI_CALLS_PER_HOUR; i++) s.ws.spendAiBudget(AI_CALLS_PER_HOUR, AI_WINDOW_MS);
  s.ws.spendToolBudget(); // must not wipe the AI window
  assert.throws(() => s.ws.spendAiBudget(AI_CALLS_PER_HOUR, AI_WINDOW_MS), (e) => e.status === 429 && e.code === 'ai_rate_limited');
  s.clock.now += AI_WINDOW_MS;
  assert.equal(s.ws.spendAiBudget(AI_CALLS_PER_HOUR, AI_WINDOW_MS).used, 1);
});

test('develop: hosted draft becomes a proposal; chapter unchanged until the author accepts', async () => {
  const s = setup();
  await bookWithChapter(s);
  const prompts = [];
  const generate = async (messages) => { prompts.push(messages); return '```\nThe fog lifted slowly. A heron waited in the reeds.\n```'; };
  const r = await converse({ message: 'develop morning: add a heron', context: { bookSlug: 'river' } }, s.call, { generate, engine: ENGINE });
  assert.equal(r.engine.llm, true);
  assert.equal(r.engine.provider, 'cloudflare-workers-ai');
  assert.ok(r.revisionId && r.context.revisionId === r.revisionId);
  assert.match(r.reply, /proposed revision/);
  assert.deepEqual(r.actions.map((a) => a.tool), ['booksmith.get_book', 'booksmith.get_chapter', 'booksmith.propose_revision']);
  assert.match(prompts[0][1].content, /add a heron[\s\S]*The fog lifted\./);
  assert.equal((await s.call('booksmith.get_chapter', { bookSlug: 'river', chapterSlug: 'morning' })).text, 'The fog lifted.');
  const a = await converse({ message: 'accept the draft', context: r.context }, s.call, { generate, engine: ENGINE });
  assert.equal(a.engine.llm, false);
  assert.match(a.reply, /Accepted/);
  assert.equal(a.context.revisionId, null);
  assert.equal((await s.call('booksmith.get_chapter', { bookSlug: 'river', chapterSlug: 'morning' })).text, 'The fog lifted slowly. A heron waited in the reeds.');
});

test('reject discards the draft; nothing pending afterwards', async () => {
  const s = setup();
  await bookWithChapter(s);
  const generate = async () => 'Another version.';
  const r = await converse({ message: 'rewrite morning', context: { bookSlug: 'river' } }, s.call, { generate, engine: ENGINE });
  const j = await converse({ message: 'reject the draft', context: r.context }, s.call, { generate, engine: ENGINE });
  assert.match(j.reply, /Discarded/);
  assert.equal((await s.call('booksmith.get_chapter', { bookSlug: 'river', chapterSlug: 'morning' })).text, 'The fog lifted.');
  const none = await converse({ message: 'accept the draft', context: j.context }, s.call, { generate, engine: ENGINE });
  assert.match(none.reply, /no pending draft/);
});

test('fallbacks: no hosted model, budget spent, oversized chapter, read-only scope', async () => {
  const s = setup();
  await bookWithChapter(s);
  const off = await converse({ message: 'develop morning', context: { bookSlug: 'river' } }, s.call);
  assert.equal(off.fallback, 'ai_unavailable');
  assert.equal(off.engine.llm, false);
  const limited = async () => { const e = new Error('budget'); e.code = 'ai_rate_limited'; throw e; };
  const rl = await converse({ message: 'develop morning', context: { bookSlug: 'river' } }, s.call, { generate: limited, engine: ENGINE });
  assert.equal(rl.fallback, 'ai_rate_limited');
  assert.match(rl.reply, /hourly drafting budget[\s\S]*Nothing changed/);
  assert.equal((await s.call('booksmith.get_chapter', { bookSlug: 'river', chapterSlug: 'morning' })).text, 'The fog lifted.');
  await s.call('booksmith.create_chapter', { bookSlug: 'river', title: 'Long', text: 'x '.repeat(MAX_DRAFT_CONTEXT_CHARS) });
  let called = false;
  const long = await converse({ message: 'develop long', context: { bookSlug: 'river' } }, s.call, { generate: async () => { called = true; return 'y'; }, engine: ENGINE });
  assert.equal(long.fallback, 'context_too_long');
  assert.equal(called, false);
  const ro = await converse({ message: 'develop morning', context: { bookSlug: 'river' } }, (n, a) => s.call(n, a, ['booksmith:read']), { generate: async () => 'draft', engine: ENGINE });
  assert.equal(ro.error, 'insufficient_scope');
});

test('open questions use the hosted model; commands stay deterministic', async () => {
  const s = setup();
  await bookWithChapter(s);
  let msgs;
  const generate = async (m) => { msgs = m; return 'Try opening with the sound of the river.'; };
  const q = await converse({ message: 'How could my opening feel more alive?', context: { bookSlug: 'river' } }, s.call, { generate, engine: ENGINE });
  assert.equal(q.engine.llm, true);
  assert.match(q.reply, /sound of the river/);
  assert.match(msgs[0].content, /“River”[\s\S]*Morning/);
  const cmd = await converse({ message: 'how many words', context: { bookSlug: 'river' } }, s.call, { generate, engine: ENGINE });
  assert.equal(cmd.engine.llm, false);
  const failing = await converse({ message: 'Tell me something', context: {} }, s.call, { generate: async () => { throw Object.assign(new Error('x'), { code: 'ai_error' }); }, engine: ENGINE });
  assert.equal(failing.fallback, 'ai_error');
  assert.match(failing.reply, /did not understand/);
  const scripted = await converse({ message: 'Tell me something', context: {} }, s.call);
  assert.match(scripted.reply, /did not understand/);
});

test('cleanDraft strips fences and a preface', () => {
  assert.equal(cleanDraft('```markdown\nText.\n```'), 'Text.');
  assert.equal(cleanDraft("Here's the revised chapter:\nText."), 'Text.');
  assert.equal(cleanDraft('Text.'), 'Text.');
});
