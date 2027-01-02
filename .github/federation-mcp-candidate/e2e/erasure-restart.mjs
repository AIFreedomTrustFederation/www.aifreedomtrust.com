// Disposable local workerd acceptance. No production account, token or host.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { openLocalCapture } from './local-email-capture.mjs';

const prefix = process.argv[2];
if (!prefix) throw new Error('supply the isolated Wrangler installation directory');
const require = createRequire(join(prefix, 'package.json'));
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler'))('miniflare');
const root = dirname(dirname(fileURLToPath(import.meta.url)));
// Explicit module graph: Miniflare v5 removed automatic module discovery.
const sourceFiles = (await readdir(join(root, 'src'), { withFileTypes: true }))
  .filter(entry => entry.isFile() && /\.(?:mjs|js)$/.test(entry.name))
  .map(entry => join(root, 'src', entry.name)).sort();
const modules = [join(root, 'e2e/erasure-fixture-worker.mjs'), ...sourceFiles]
  .map(path => ({ type: 'ESModule', path }));
assert.ok(sourceFiles.includes(join(root, 'src/index.js')), 'fixture includes actual Worker entry');
const state = await mkdtemp(join(tmpdir(), 'aift-erasure-'));
const captureToken = crypto.randomUUID() + crypto.randomUUID();
const capturePort = 18788;
const origin = 'http://127.0.0.1:8787';
let mf;
let capture;
const start = async fail => {
  // Use Wrangler's bundled v4-to-v5 compatibility converter (the same
  // entry point used by Wrangler itself), not a guessed v5 worker schema.
  const options = convertV4MiniflareOptions({
    name: 'aift-erasure-local-fixture',
    modules, modulesRoot: root,
    compatibilityDate: '2026-12-08', host: '127.0.0.1', port: 0, cf: false,
    durableObjectsPersist: state,
    durableObjects: {
      ACCOUNTS: { className: 'AccountStore', useSQLite: true },
      WORKSPACE: { className: 'WorkspaceStore', useSQLite: true },
    },
    bindings: {
      TURNSTILE_MODE: 'disabled',
      EMAIL_WEBHOOK_URL: 'http://127.0.0.1:' + capturePort + '/capture',
      EMAIL_WEBHOOK_ALLOW_HTTP: '1', EMAIL_WEBHOOK_TOKEN: captureToken,
      EMAIL_PUBLIC_BASE_URL: origin,
      ERASURE_FIXTURE_FAIL_PURGE: fail ? '1' : '0',
    },
  });
  const runtime = new Miniflare({
    ...options, resourcePersistencePath: state, enableDevRegistry: false,
  });
  mf = runtime;
  await runtime.ready;
};
const request = async (path, body, token) => {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  return mf.dispatchFetch(origin + path, {
    method: body === undefined ? 'GET' : 'POST', headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
};
const post = async (path, body, token, status) => {
  const response = await request(path, body, token);
  assert.equal(response.status, status, path + ' status');
  return response.json();
};
const account = async suffix => {
  const username = 'erase-fixture-' + suffix;
  const email = username + '@example.test';
  const password = 'pw-' + crypto.randomUUID();
  await post('/accounts/v1/register', { username, email, password }, null, 202);
  const link = await capture.takeLink(email, 'verify-email', origin);
  await post('/accounts/v1/verify-email', { token: new URL(link).hash.slice('#verify-email='.length) }, null, 200);
  const session = await post('/accounts/v1/login', { username, password }, null, 200);
  assert.ok(session.token && session.accountId, 'fixture login issued account and bearer');
  return { password, token: session.token, id: session.accountId };
};
const stub = async (binding, name) => {
  const namespace = await mf.getDurableObjectNamespace(binding);
  return namespace.get(namespace.idFromName(name));
};
const rpc = async (target, path, body) => {
  const response = await target.fetch('https://fixture' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.status, 200, 'fixture RPC status');
  return response.json();
};
const workspace = user => stub('WORKSPACE', 'author:' + user.id);
const workspaceState = async user => rpc(await workspace(user), '/fixture-erasure-status', {});
const receipt = async user => rpc(await stub('ACCOUNTS', 'accounts:v1'), '/fixture-erasure-status', { accountId: user.id });

try {
  capture = await openLocalCapture({ token: captureToken, port: capturePort });
  await start(true);
  const a = await account('a');
  const b = await account('b');
  for (const user of [a, b]) {
    await rpc(await workspace(user), '/rpc', {
      method: 'invoke', args: { tool: 'booksmith.create_book', arguments: { title: 'Disposable erasure fixture' }, scopes: ['booksmith:write'] },
    });
    assert.deepEqual(await workspaceState(user), { tombstoned: false, books: 1 });
  }
  const deleted = await post('/accounts/v1/delete', { password: a.password }, a.token, 200);
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.workspacePurge, 'pending', 'injected fault must leave purge pending');
  assert.equal((await request('/accounts/v1/me', undefined, a.token)).status, 401);
  const pending = await receipt(a);
  assert.equal(pending.state, 'pending');
  assert.ok(pending.attempts >= 1);
  assert.deepEqual(await workspaceState(a), { tombstoned: false, books: 1 });
  console.log('[PASS] actual local Worker persisted failed purge and revoked account');

  // Dispose the runtime and instantiate a new workerd process against the same
  // SQLite directory, with the fault removed. Do not contact AccountStore until
  // WorkspaceStore independently shows the alarm has performed the purge.
  await mf.dispose();
  mf = undefined;
  await start(false);
  const deadline = Date.now() + 150000;
  let observed;
  do {
    await sleep(1000);
    observed = await workspaceState(a);
    if (observed.tombstoned) break;
  } while (Date.now() < deadline);
  assert.deepEqual(observed, { tombstoned: true, books: 0 }, 'alarm must erase workspace after restart without account requests');
  // The workspace transaction can commit just before the account receipt.
  // Poll the receipt only after the independent workspace observation above.
  let confirmed;
  for (let i = 0; i < 20; i++) {
    confirmed = await receipt(a);
    if (confirmed?.state === 'purged') break;
    await sleep(250);
  }
  assert.equal(confirmed?.state, 'purged');
  assert.ok(confirmed.confirmed_at);
  assert.equal((await request('/accounts/v1/me', undefined, a.token)).status, 401);
  assert.equal((await request('/accounts/v1/me', undefined, b.token)).status, 200);
  assert.deepEqual(await workspaceState(b), { tombstoned: false, books: 1 });
  const stale = await (await workspace(a)).fetch('https://fixture/rpc', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'invoke', args: { tool: 'booksmith.create_book', arguments: { title: 'Stale write' }, scopes: ['booksmith:write'] } }),
  });
  assert.equal(stale.status, 410, 'stale workspace request must fail closed');
  console.log('[PASS] autonomous restart recovery, receipt, tenant isolation and stale write denial');
} finally {
  try { if (mf) await mf.dispose(); }
  finally {
    try { if (capture) await capture.close(); }
    finally { await rm(state, { recursive: true, force: true }); }
  }
}
