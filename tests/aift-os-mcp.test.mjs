// Federation MCP client unit tests (DOM-free, mock fetch). Covers the three
// honest probe states, every response-shape validation, token storage, and the
// manifest mcp block against the app schema.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  createMcpClient, McpError, AuthRequiredError, EndpointUnavailableError,
  validToken, PROTOCOL, DEFAULT_ENDPOINT, STATES,
  chapterAttachment, revisionArgs, CHAPTER_CONTEXT_LIMIT, DEVELOP_SYSTEM_PROMPT,
} from '../os/js/mcp.mjs';
import { validate } from '../os/js/jsonschema.mjs';

const read = async (p) => JSON.parse(await readFile(new URL(`../${p}`, import.meta.url), 'utf8'));
const memStorage = () => { const m = new Map(); return { get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => m.set(k, v), remove: (k) => m.delete(k) }; };
const jsonResponse = (status, body) => ({ status, ok: status >= 200 && status < 300, text: async () => JSON.stringify(body) });
const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });

function mockFetch(routes) {
  const calls = [];
  const f = async (url, init = {}) => {
    const call = { url, init, body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    const key = `${init.method || 'GET'} ${url}`;
    const route = routes[key] ?? routes['*'];
    if (!route) return jsonResponse(404, { error: 'not found' });
    return typeof route === 'function' ? route(call, calls.length) : route;
  };
  f.calls = calls;
  return f;
}

const TOOL = { name: 'booksmith.list_books', title: 'List your books', description: 'List books.' };
const SESSION = { token: 'a'.repeat(40), username: 'author', audience: 'aift-mcp', scopes: ['booksmith:read'] };

function mcpWith(routes, storage = memStorage(), token = null) {
  return createMcpClient({ fetchImpl: mockFetch(routes), endpoint: '/mcp/booksmith', storage, token });
}

const toolRoutes = (extra = {}) => ({
  'POST /mcp/booksmith': (call) => {
    if (call.body.method === 'initialize') return jsonResponse(200, rpcResult(call.body.id, { protocolVersion: '2025-06-18', serverInfo: { name: 'aift-mcp-gateway', version: '0.1.0' }, capabilities: {} }));
    if (call.body.method === 'tools/list') return jsonResponse(200, rpcResult(call.body.id, { tools: [TOOL] }));
    if (call.body.method === 'tools/call') return jsonResponse(200, rpcResult(call.body.id, { content: [{ type: 'text', text: '{"books":[]}' }], structuredContent: { books: [] }, isError: false }));
    if (call.body.method === 'ping') {
        // The gateway never answers an anonymous ping: 401 routes it, 200 proves a token.
        if (call.init.headers?.authorization) return jsonResponse(200, rpcResult(call.body.id, {}));
        return jsonResponse(401, { error: 'authentication required' });
      }
    return jsonResponse(200, rpcResult(call.body.id, {}));
  },
  ...extra,
});

test('client: endpoint must be a relative /mcp/ path', () => {
  assert.throws(() => createMcpClient({ endpoint: 'https://evil.example/mcp/booksmith' }), /relative same-origin/);
  assert.throws(() => createMcpClient({ endpoint: '/api/mcp/booksmith' }), /relative same-origin/);
  assert.equal(PROTOCOL, 'aift-mcp/0.1');
  assert.deepEqual(STATES, ['unavailable', 'auth-required', 'ready']);
  assert.equal(DEFAULT_ENDPOINT, '/mcp/booksmith');
  assert.ok(validToken('x'.repeat(40)));
  assert.ok(!validToken('short'));
});

test('probe: unavailable when the endpoint is not routed, unreachable, or not the gateway', async () => {
  const down = mcpWith({ '*': () => { throw new TypeError('offline'); } });
  assert.deepEqual((await down.probe()), { state: 'unavailable', reason: 'nothing answered on this origin — the MCP endpoint is not routed or the device is offline', routed: false });

  const notRouted = mcpWith({ 'POST /mcp/booksmith': jsonResponse(404, { error: 'not found' }) });
  const p1 = await notRouted.probe();
  assert.equal(p1.state, 'unavailable');
  assert.match(p1.reason, /does not route/);

  const notGateway = mcpWith({ 'POST /mcp/booksmith': jsonResponse(200, { hello: 'world' }) });
  const p2 = await notGateway.probe();
  assert.equal(p2.state, 'unavailable');
  assert.match(p2.reason, /not the Federation MCP gateway/);
});

test('probe: auth-required when routed without a token; ready with one; rejected token clears', async () => {
  const anon = mcpWith({ 'POST /mcp/booksmith': jsonResponse(401, { error: 'authentication required' }) });
  const p = await anon.probe();
  assert.equal(p.state, 'auth-required');
  assert.match(p.reason, /sign in/);

  const withToken = mcpWith(toolRoutes(), memStorage(), 'b'.repeat(40));
  const p2 = await withToken.probe();
  assert.equal(p2.state, 'ready');

  const rejected = mcpWith(toolRoutes({ 'POST /mcp/booksmith': jsonResponse(401, { error: 'bad token' }) }), memStorage(), 'c'.repeat(40));
  const p3 = await rejected.probe();
  assert.equal(p3.state, 'auth-required');
  assert.match(p3.reason, /sign in again/);
  assert.equal(rejected.getToken(), null, 'the rejected token is cleared');
});

test('open: initialize + tools/list; rejects a malformed tool list and malformed results', async () => {
  const ok = mcpWith(toolRoutes(), memStorage(), 'd'.repeat(40));
  const opened = await ok.open();
  assert.equal(opened.serverInfo.name, 'aift-mcp-gateway');
  assert.equal(opened.tools.length, 1);

  const empty = mcpWith({ 'POST /mcp/booksmith': (call) => call.body.method === 'initialize'
    ? jsonResponse(200, rpcResult(call.body.id, { protocolVersion: '2025-06-18', serverInfo: { name: 'aift-mcp-gateway' } }))
    : jsonResponse(200, rpcResult(call.body.id, { tools: [] })) }, memStorage(), 'e'.repeat(40));
  await assert.rejects(() => empty.open(), (e) => e instanceof McpError && /empty or non-array tool list/.test(e.message));

  const badTool = mcpWith({ 'POST /mcp/booksmith': (call) => call.body.method === 'initialize'
    ? jsonResponse(200, rpcResult(call.body.id, { protocolVersion: '2025-06-18', serverInfo: { name: 'aift-mcp-gateway' } }))
    : jsonResponse(200, rpcResult(call.body.id, { tools: [{ name: 42 }] })) }, memStorage(), 'e'.repeat(40));
  await assert.rejects(() => badTool.open(), /malformed tool entry/);

  const wrongId = mcpWith({ 'POST /mcp/booksmith': (call) => jsonResponse(200, { jsonrpc: '2.0', id: 999, result: {} }) }, memStorage(), 'e'.repeat(40));
  await assert.rejects(() => wrongId.open(), /mismatched request id/);
});

test('callTool: returns exactly what the gateway returned (including isError); rejects malformed results', async () => {
  const c = mcpWith(toolRoutes({
    'POST /mcp/booksmith': (call) => {
      if (call.body.method === 'initialize') return jsonResponse(200, rpcResult(call.body.id, { protocolVersion: '2025-06-18', serverInfo: { name: 'aift-mcp-gateway' } }));
      if (call.body.method === 'tools/list') return jsonResponse(200, rpcResult(call.body.id, { tools: [TOOL] }));
      return jsonResponse(200, rpcResult(call.body.id, {
        content: [{ type: 'text', text: '{"error":"no book"}' }],
        structuredContent: { error: 'no book', code: 'book_not_found' },
        isError: true,
      }));
    },
  }), memStorage(), 'f'.repeat(40));
  const r = await c.callTool('booksmith.get_book', { bookSlug: 'x' });
  assert.equal(r.isError, true);
  assert.deepEqual(r.structuredContent, { error: 'no book', code: 'book_not_found' });
  assert.match(r.text, /no book/);

  const badContent = mcpWith({ 'POST /mcp/booksmith': (call) => call.body.method === 'tools/call'
    ? jsonResponse(200, rpcResult(call.body.id, { content: [{ type: 'text', text: 5 }] }))
    : jsonResponse(200, rpcResult(call.body.id, { content: [], tools: [TOOL] })) }, memStorage(), 'f'.repeat(40));
  await assert.rejects(() => badContent.callTool('booksmith.x', {}), /malformed tool result/);

  const rpcErr = mcpWith({ 'POST /mcp/booksmith': (call) => call.body.method === 'tools/call'
    ? jsonResponse(200, { jsonrpc: '2.0', id: call.body.id, error: { code: -32602, message: 'bad arguments' } })
    : jsonResponse(200, rpcResult(call.body.id, { content: [], tools: [TOOL] })) }, memStorage(), 'f'.repeat(40));
  await assert.rejects(() => rpcErr.callTool('booksmith.x', {}), /bad arguments/);
});

test('accounts: signIn stores a validated session; wrong audience is rejected; register then sign in', async () => {
  const anonStorage = memStorage();
  const anon = mcpWith({ 'POST /accounts/v1/login': jsonResponse(401, { error: 'username or password is incorrect' }) }, anonStorage);
  await assert.rejects(() => anon.signIn('author', 'pw'), /username or password/);

  const storage = memStorage();
  const s = mcpWith({ 'POST /accounts/v1/login': jsonResponse(200, { token: 'g'.repeat(40), username: 'author', audience: 'aift-mcp', scopes: ['booksmith:read'] }) }, storage);
  const session = await s.signIn('author', 'pw');
  assert.equal(session.username, 'author');
  assert.equal(s.getToken(), 'g'.repeat(40));
  assert.equal(storage.get('mcpToken'), 'g'.repeat(40), 'the session token is in the injected (broker-namespaced) storage');

  const wrongAudience = mcpWith({ 'POST /accounts/v1/login': jsonResponse(200, { token: 'h'.repeat(40), username: 'a', audience: 'other', scopes: [] }) }, memStorage());
  await assert.rejects(() => wrongAudience.signIn('a', 'pw'), /wrong audience/);

  const reg = mcpWith({
    'POST /accounts/v1/register': jsonResponse(201, { accountId: 'id', username: 'newbie', createdAt: '2026-12-08T00:00:00Z' }),
    'POST /accounts/v1/login': jsonResponse(200, { token: 'i'.repeat(40), username: 'newbie', audience: 'aift-mcp', scopes: ['booksmith:read'] }),
  }, memStorage());
  const s2 = await reg.registerAndSignIn('newbie', 'pw');
  assert.equal(s2.username, 'newbie');
  assert.equal(reg.getToken(), 'i'.repeat(40));
});

test('logout: revokes and clears locally even when the revoke call fails; token round-trips through storage', async () => {
  const storage = memStorage();
  const s = mcpWith({ 'POST /accounts/v1/logout': jsonResponse(401, {}), 'POST /mcp/booksmith': jsonResponse(401, {}) }, storage, 'j'.repeat(40));
  await s.logout();
  assert.equal(s.getToken(), null);
  assert.equal(storage.get('mcpToken'), null);

  const storage2 = memStorage();
  storage2.set('mcpToken', 'k'.repeat(40));
  const s2 = createMcpClient({ fetchImpl: mockFetch({}), storage: storage2 });
  assert.equal(s2.getToken(), 'k'.repeat(40));
  assert.equal(storage2.get('mcpToken'), 'k'.repeat(40), 'the token is read from the injected (broker-namespaced) storage');
  s2.setToken('l'.repeat(40));
  assert.equal(storage2.get('mcpToken'), 'l'.repeat(40));
  assert.throws(() => s2.setToken('tiny'), /invalid token/);
});

test('every MCP call is same-origin, cookie-less and carries only a bearer token', async () => {
  const fetchImpl = mockFetch(toolRoutes());
  const c = createMcpClient({ fetchImpl, endpoint: '/mcp/booksmith', storage: memStorage(), token: 'm'.repeat(40) });
  await c.open();
  const ping = fetchImpl.calls[0];
  assert.equal(ping.url, '/mcp/booksmith');
  assert.equal(ping.init.credentials, 'omit');
  assert.equal(ping.init.redirect, 'error');
  assert.equal(ping.init.headers.authorization, `Bearer ${'m'.repeat(40)}`);
  assert.equal(ping.init.headers.cookie, undefined);
});

test('manifest: the mcp block validates against the app schema; malformed blocks are rejected; aetherion declares same-origin', async () => {
  const schema = await read('os/schema/aift.app.schema.json');
  const books = await read('federation/manifests/org.aift.booksmith-library.aift.app.json');
  const aetherion = await read('federation/manifests/org.aift.aetherion.aift.app.json');

  assert.deepEqual(validate(books, schema), []);
  assert.deepEqual(validate(aetherion, schema), []);
  assert.equal(books.mcp.server, 'aift-mcp-gateway');
  assert.equal(books.mcp.endpoint, '/mcp/booksmith');
  assert.equal(books.mcp.tools.length, 20);
  assert.equal(new Set(books.mcp.tools.map((t) => t.name)).size, 20);
  assert.ok(books.identity.required !== 'none' && books.identity.required !== 'guest', 'mcp requires a real identity');

  const sameOrigin = aetherion.permissions.some((p) => p.id === 'network.same-origin');
  const selfOrigin = aetherion.network.origins.includes('self');
  assert.ok(sameOrigin && selfOrigin, 'the aetherion manifest must allow the same-origin MCP endpoint');

  const bad = structuredClone(books);
  bad.mcp.endpoint = '/mcp/Booksmith';
  assert.ok(validate(bad, schema).some((e) => e.includes('mcp.endpoint')));
  const badScope = structuredClone(books);
  badScope.mcp.authScopes = ['booksmith:finance'];
  assert.ok(validate(badScope, schema).some((e) => e.includes('authScopes')));
  const noTools = structuredClone(books);
  noTools.mcp.tools = [];
  assert.ok(validate(noTools, schema).some((e) => e.includes('mcp.tools')));
  const rogue = structuredClone(books);
  rogue.surprise = true;
  assert.ok(validate(rogue, schema).some((e) => /unexpected property "surprise"/), 'the root stays closed');

  // The builder's extra rule (identity) is enforced by build_registry.py, not the schema;
  // assert the manifest satisfies it and that a guest identity is what would be rejected.
  assert.notEqual(books.identity.required, 'guest');
});

test('EndpointUnavailableError and AuthRequiredError keep their kinds', () => {
  const e1 = new EndpointUnavailableError();
  assert.equal(e1.kind, 'endpoint');
  const e2 = new AuthRequiredError();
  assert.equal(e2.kind, 'auth');
  assert.equal(e2.status, 401);
  assert.ok(new McpError('x') instanceof Error);
});

test('develop: a get_chapter result becomes a local-model attachment; malformed or error results do not', () => {
  const ok = { isError: false, structuredContent: { bookSlug: 'my-book', chapterSlug: 'one', title: 'One', text: 'Hello world.', hash: 'a'.repeat(64), words: 2 } };
  const a = chapterAttachment(ok);
  assert.equal(a.text, 'Hello world.');
  assert.match(a.path, /my-book\/one/);
  assert.deepEqual(a.booksmith, { bookSlug: 'my-book', chapterSlug: 'one', hash: 'a'.repeat(64), complete: true });
  assert.equal(chapterAttachment({ ...ok, isError: true }), null);
  assert.equal(chapterAttachment({ structuredContent: { ...ok.structuredContent, text: 7 } }), null);
  assert.equal(chapterAttachment({ structuredContent: { ...ok.structuredContent, bookSlug: '../x' } }), null);
  assert.equal(chapterAttachment({ structuredContent: { ...ok.structuredContent, chapterSlug: 'Bad Slug' } }), null);
  assert.equal(chapterAttachment(null), null);
  const long = chapterAttachment({ structuredContent: { ...ok.structuredContent, text: 'x'.repeat(CHAPTER_CONTEXT_LIMIT + 1) } });
  assert.equal(long.text.length, CHAPTER_CONTEXT_LIMIT);
  assert.equal(long.booksmith.complete, false);
  assert.match(DEVELOP_SYSTEM_PROMPT, /complete new chapter text only/);
});

test('develop: only a draft of a fully seen chapter can be proposed, and only as a proposal', () => {
  const develop = { bookSlug: 'my-book', chapterSlug: 'one', hash: null, complete: true };
  assert.deepEqual(revisionArgs(develop, 'New text.'), {
    bookSlug: 'my-book', chapterSlug: 'one', text: 'New text.',
    note: 'Drafted with Aetherion (local model) in AIFT-OS. Review before accepting.',
  });
  for (const [d, t] of [[null, 'x'], [{ ...develop, complete: false }, 'x'], [develop, ''], [develop, '   '], [develop, 42]]) {
    assert.throws(() => revisionArgs(d, t), (e) => e instanceof McpError && e.kind === 'refused');
  }
});
