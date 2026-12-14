// Unit tests for the MCP JSON-RPC protocol layer (Streamable HTTP semantics).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handleRpcMessage, MCP_SERVER } from '../src/mcp.mjs';
import { WorkspaceLogic } from '../src/workspace.mjs';
import { findTool, executeTool, toolsList } from '../src/tools.mjs';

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
  const logic = new WorkspaceLogic(makeStorage(), {});
  const ALL = ['booksmith:read', 'booksmith:write', 'booksmith:export'];
  const ctx = {
    auth: { accountId: 'author-1', username: 'test-author', scopes: ALL },
    callTool: async (name, args, auth) => {
      const tool = findTool(name);
      // scope source of truth is the auth handle passed by the RPC layer
      return executeTool(tool, logic, args, (auth ?? ctx.auth).scopes);
    },
  };
  const send = (msg) => handleRpcMessage(msg, ctx);
  return { logic, ctx, send, ALL };
}

test('initialize negotiates the protocol version and reports capabilities', async () => {
  const s = setup();
  const out = await s.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test' } } });
  assert.equal(out.status, 200);
  assert.equal(out.body.result.protocolVersion, '2025-06-18');
  assert.equal(out.body.result.serverInfo.name, 'aift-mcp-gateway');
  assert.deepEqual(out.body.result.capabilities, { tools: { listChanged: false } });
  assert.ok(out.body.result.instructions.length > 20);
  // Unknown requested version falls back to the server's version.
  const old = await s.send({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
  assert.equal(old.body.result.protocolVersion, MCP_SERVER.versions[0]);
});

test('ping answers, notifications get 202 with no body, unknown methods are -32601', async () => {
  const s = setup();
  assert.deepEqual((await s.send({ jsonrpc: '2.0', id: 7, method: 'ping' })).body.result, {});
  const note = await s.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(note.status, 202);
  assert.equal(note.body, null);
  const bad = await s.send({ jsonrpc: '2.0', id: 8, method: 'resources/list' });
  assert.equal(bad.body.error.code, -32601);
  assert.equal(bad.status, 400);
});

test('protocol violations: batches, non-objects, bad jsonrpc, bad ids', async () => {
  const s = setup();
  for (const [msg, why] of [
    [null, 'null'],
    ['x', 'primitive'],
    [[{ jsonrpc: '2.0', id: 1, method: 'ping' }], 'batch'],
  ]) {
    const out = await s.send(msg);
    assert.equal(out.body.error.code, -32600, why);
  }
  const notRpc = await s.send({ id: 3, method: 'ping' });
  assert.equal(notRpc.body.error.code, -32600);
  const badId = await s.send({ jsonrpc: '2.0', id: { obj: true }, method: 'ping' });
  assert.equal(badId.body.error.code, -32600);
});

test('tools/list exposes all 20 typed tools with scopes', async () => {
  const s = setup();
  const out = await s.send({ jsonrpc: '2.0', id: 10, method: 'tools/list' });
  assert.equal(out.body.result.tools.length, 20);
  assert.equal(MCP_SERVER.tools, 20);
  const names = out.body.result.tools.map((t) => t.name);
  assert.ok(names.includes('booksmith.accept_revision'));
  for (const t of out.body.result.tools) {
    assert.equal(typeof t.inputSchema.type, 'string');
    assert.ok(Array.isArray(t.annotations.requiredScopes) && t.annotations.requiredScopes.length >= 1);
    assert.equal(typeof t.description, 'string');
  }
});

test('tools/call end-to-end over JSON-RPC, including structured errors', async () => {
  const s = setup();
  const created = await s.send({ jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'booksmith.create_book', arguments: { title: 'Rpc Book' } } });
  assert.equal(created.status, 200);
  assert.equal(created.body.result.isError, false);
  assert.equal(created.body.result.structuredContent.slug, 'rpc-book');
  assert.ok(created.body.result.content[0].type === 'text');

  // Unknown tool name is a protocol-level error.
  const unknown = await s.send({ jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'booksmith.format_c_drive', arguments: {} } });
  assert.equal(unknown.body.error.code, -32602);

  // Tool-level failure (missing book) is an isError result, not an RPC error.
  const missing = await s.send({ jsonrpc: '2.0', id: 22, method: 'tools/call', params: { name: 'booksmith.get_book', arguments: { bookSlug: 'not-there' } } });
  assert.equal(missing.status, 200);
  assert.equal(missing.body.result.isError, true);
  assert.equal(missing.body.result.structuredContent.code, 'book_not_found');

  // Invalid arguments are a protocol-level error (bad shape), while a
  // well-formed call to a missing object stays an isError result.
  const badArgs = await s.send({ jsonrpc: '2.0', id: 23, method: 'tools/call', params: { name: 'booksmith.get_book', arguments: 'nope' } });
  assert.equal(badArgs.body.error.code, -32602);
  // Missing `arguments` defaults to {}: the tool's own validation then reports
  // a structured isError result (spec-aligned), not a protocol error.
  const noArgs = await s.send({ jsonrpc: '2.0', id: 24, method: 'tools/call', params: { name: 'booksmith.get_book' } });
  assert.equal(noArgs.status, 200);
  assert.equal(noArgs.body.result.isError, true);
  assert.equal(noArgs.body.result.structuredContent.code, 'invalid_arguments');

  // Scope failures surface as structured tool errors with insufficient_scope.
  const scoped = { ...s.ctx, auth: { ...s.ctx.auth, scopes: ['booksmith:read'] } };
  const denied = await handleRpcMessage({ jsonrpc: '2.0', id: 25, method: 'tools/call', params: { name: 'booksmith.create_book', arguments: { title: 'Nope' } } }, scoped);
  assert.equal(denied.body.result.isError, true);
  assert.equal(denied.body.result.structuredContent.code, 'insufficient_scope');
});

test('conflict results carry the fresh current record through JSON-RPC', async () => {
  const s = setup();
  await s.send({ jsonrpc: '2.0', id: 30, method: 'tools/call', params: { name: 'booksmith.create_book', arguments: { title: 'Conflict Rpc' } } });
  await s.send({ jsonrpc: '2.0', id: 31, method: 'tools/call', params: { name: 'booksmith.create_chapter', arguments: { bookSlug: 'conflict-rpc', title: 'Ch', text: 'base' } } });
  const a = await s.send({ jsonrpc: '2.0', id: 32, method: 'tools/call', params: { name: 'booksmith.propose_revision', arguments: { bookSlug: 'conflict-rpc', chapterSlug: 'ch', text: 'A' } } });
  const b = await s.send({ jsonrpc: '2.0', id: 33, method: 'tools/call', params: { name: 'booksmith.propose_revision', arguments: { bookSlug: 'conflict-rpc', chapterSlug: 'ch', text: 'B' } } });
  await s.send({ jsonrpc: '2.0', id: 34, method: 'tools/call', params: { name: 'booksmith.accept_revision', arguments: { bookSlug: 'conflict-rpc', revisionId: a.body.result.structuredContent.revision.id } } });
  const clash = await s.send({ jsonrpc: '2.0', id: 35, method: 'tools/call', params: { name: 'booksmith.accept_revision', arguments: { bookSlug: 'conflict-rpc', revisionId: b.body.result.structuredContent.revision.id } } });
  assert.equal(clash.body.result.isError, true);
  assert.equal(clash.body.result.structuredContent.code, 'BOOKSMITH_CONFLICT');
  assert.equal(clash.body.result.structuredContent.current.text, 'A');
});
