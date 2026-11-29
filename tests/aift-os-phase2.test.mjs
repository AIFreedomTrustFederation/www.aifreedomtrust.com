// Phase II unit, integration and negative security tests (DOM-free).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createBroker, classifyUrl, sandboxFor, validateFrameMessage, loadGrants, CapabilityError } from '../os/js/broker.mjs';
import { createVfs, normalizePath, MAX_FILE } from '../os/js/vfs.mjs';
import { createWindowManager } from '../os/js/wm.mjs';
import { validate, outline } from '../os/js/jsonschema.mjs';
import { runScenario, format } from '../os/js/aethercoin-sim-core.mjs';
import { createCompanion, normalizeStatus, validToken, PROTOCOL } from '../os/js/companion.mjs';
import { evaluateDevice } from '../os/js/webgpu-eval.mjs';
import { buildGraph } from '../os/js/apps/mysterion.mjs';
import { probe } from '../os/js/aetherion-core.mjs';

const read = async (p) => JSON.parse(await readFile(new URL(`../${p}`, import.meta.url), 'utf8'));
const registry = await read('os/data/registry.json');
const SITE = 'https://www.aifreedomtrust.com';
const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), get length() { return m.size; }, key: (i) => [...m.keys()][i], m }; };
const app = (id, perms, origins = [], extra = {}) => ({ id, permissions: perms.map((p) => ({ id: p, reason: 'x', required: true })), network: { origins }, readiness: { launch: 'builtin' }, source: { commit: 'self' }, ...extra });
const apps = {
  a: app('a', ['network.same-origin', 'storage.local', 'messaging'], ['self']),
  b: app('b', ['messaging']),
  ai: app('ai', ['network.loopback-ai'], ['http://127.0.0.1:8794', 'http://127.0.0.1:8080']),
  evil: app('evil', ['financial', 'admin', 'device.actuators', 'identity.write', 'network.external'], ['https://example.org']),
  planned: app('planned', ['network.same-origin'], ['self'], { readiness: { launch: null } }),
};
const mkBroker = (storage = memStore()) => createBroker({ getApp: (id) => apps[id] || null, siteOrigin: SITE, storage });
const okFetch = async (url, init) => ({ ok: true, status: 200, url, init });

test('broker: declared same-origin fetch is allowed and sends no cross-origin credentials', async () => {
  const b = mkBroker();
  const r = await b.fetch('a', `${SITE}/os/data/registry.json`, {}, okFetch);
  assert.equal(r.init.credentials, 'same-origin');
});

test('negative: undeclared permission, unlisted origin and non-launchable apps are denied and logged', async () => {
  const b = mkBroker();
  await assert.rejects(b.fetch('b', `${SITE}/x`, {}, okFetch), CapabilityError);
  await assert.rejects(b.fetch('a', 'https://raw.githubusercontent.com/x', {}, okFetch), /not declared/);
  await assert.rejects(b.fetch('evil', 'https://attacker.example/x', {}, okFetch), /not listed/);
  await assert.rejects(b.fetch('planned', `${SITE}/x`, {}, okFetch), /not launchable/);
  await assert.rejects(b.fetch('a', 'javascript:alert(1)', {}, okFetch), /scheme/);
  await assert.rejects(b.fetch('a', 'https://user:pw@www.aifreedomtrust.com/x', {}, okFetch), /credentials/);
  await assert.rejects(b.fetch('ghost', `${SITE}/x`, {}, okFetch), /unknown app/);
  assert.ok(b.log.filter((e) => e.kind === 'deny').length >= 7);
});

test('negative: privilege escalation — financial/admin/actuators are never granted, even when declared', () => {
  const b = mkBroker();
  for (const p of ['financial', 'admin', 'device.actuators']) assert.equal(b.can('evil', p).ok, false);
  assert.match(b.can('evil', 'identity.write').reason, /no implementation/);
  assert.throws(() => b.grant('evil', 'financial'), /cannot be granted/);
  assert.throws(() => b.grant('a', 'network.loopback-ai'), /not declared/);
});

test('broker: loopback needs an explicit revocable grant and uses targetAddressSpace loopback', async () => {
  const s = memStore(); const b = mkBroker(s);
  await assert.rejects(b.fetch('ai', 'http://127.0.0.1:8080/health', {}, okFetch), /explicit permission/);
  b.grant('ai', 'network.loopback-ai');
  const r = await b.fetch('ai', 'http://127.0.0.1:8080/health', {}, okFetch);
  assert.equal(r.init.targetAddressSpace, 'loopback');
  assert.equal(r.init.credentials, 'omit');
  await assert.rejects(b.fetch('ai', 'http://127.0.0.1:9999/', {}, okFetch), /not listed/);
  assert.ok(mkBroker(s).hasGrant('ai', 'network.loopback-ai'), 'grant persists');
  b.revoke('ai', 'network.loopback-ai');
  await assert.rejects(b.fetch('ai', 'http://127.0.0.1:8080/health', {}, okFetch), /explicit permission/);
});

test('negative: tampered grant storage cannot grant non-user permissions', () => {
  const s = memStore();
  s.setItem('aift-os.grants.v1', JSON.stringify({ evil: { financial: 'x', admin: 'y' }, ai: { 'network.loopback-ai': 7 } }));
  assert.deepEqual(loadGrants(s), {});
  s.setItem('aift-os.grants.v1', '{not json');
  assert.deepEqual(loadGrants(s), {});
});

test('broker: messaging requires both sides to declare it; payloads are cloned and size-limited', () => {
  const b = mkBroker(); const got = [];
  b.subscribe('a', 'doc.open', (m) => { got.push(m); m.docId = 'mutated'; });
  const payload = { docId: 'x' };
  assert.equal(b.publish('system', 'doc.open', payload), 1);
  assert.equal(payload.docId, 'x', 'handler cannot mutate the sender object');
  assert.throws(() => b.subscribe('ai', 'doc.open', () => {}), /not declared/);
  assert.throws(() => b.publish('ai', 'doc.open', {}), /not declared/);
  assert.throws(() => b.publish('b', 'Bad Topic!', {}), /invalid topic/);
  assert.throws(() => b.publish('b', 'doc.open', { big: 'x'.repeat(70000) }), /larger than/);
  assert.equal(b.publish('b', 'doc.open', { docId: 'y' }, { to: 'nobody' }), 0);
});

test('broker: per-app storage is namespaced', () => {
  const s = memStore(); const b = mkBroker(s);
  b.storage('a').set('k', { v: 1 });
  assert.ok(s.m.has('aift-os.app.a.k'));
  assert.throws(() => b.storage('b'), /not declared/);
});

test('classifyUrl and sandboxFor', () => {
  assert.equal(classifyUrl('/os/x', SITE).perm, 'network.same-origin');
  assert.equal(classifyUrl('http://localhost:8080', SITE).perm, 'network.loopback-ai');
  assert.equal(classifyUrl('http://example.org', SITE).perm, null);
  assert.equal(classifyUrl('https://x.github.io/a', SITE).perm, 'network.github-pages');
  assert.equal(sandboxFor(app('lu', ['network.same-origin'])), 'allow-scripts allow-same-origin');
  assert.equal(sandboxFor(app('ext', ['network.same-origin'], [], { source: { commit: 'a'.repeat(40) } })), 'allow-scripts', 'remote content never gets allow-same-origin');
  assert.ok(!sandboxFor(app('x', ['network.external'])).includes('escape-sandbox'));
});

test('negative: postMessage from unknown windows, wrong origins or malformed data is rejected', () => {
  const win = {}; const opaque = {}; const frames = new Map([[win, { appId: 'a', opaque: false }], [opaque, { appId: 'b', opaque: true }]]);
  const ok = { source: win, origin: SITE, data: { aift: 1, type: 'publish', topic: 'doc.open', data: {} } };
  assert.equal(validateFrameMessage(ok, frames, SITE).ok, true);
  assert.match(validateFrameMessage({ ...ok, source: {} }, frames, SITE).reason, /unknown window/);
  assert.match(validateFrameMessage({ ...ok, origin: 'https://evil.example' }, frames, SITE).reason, /unexpected origin/);
  assert.match(validateFrameMessage({ ...ok, source: opaque }, frames, SITE).reason, /unexpected origin/, 'opaque frames must be "null"');
  assert.equal(validateFrameMessage({ ...ok, source: opaque, origin: 'null' }, frames, SITE).ok, true);
  assert.match(validateFrameMessage({ ...ok, data: 'hello' }, frames, SITE).reason, /malformed/);
  assert.match(validateFrameMessage({ ...ok, data: { aift: 1, type: 'exec' } }, frames, SITE).reason, /unknown message type/);
  assert.match(validateFrameMessage({ ...ok, data: { aift: 1, type: 'publish', topic: '../x' } }, frames, SITE).reason, /invalid topic/);
});

test('vfs: create, read, list, quota and traversal refusal', () => {
  const s = memStore(); const v = createVfs(s);
  v.mkdir('/Notes/a');
  v.write('/Notes/a/x.md', '# hi');
  assert.equal(v.read('/Notes/a/x.md'), '# hi');
  assert.deepEqual(v.list('/Notes').map((e) => e.path), ['/Notes/a']);
  assert.equal(createVfs(s).read('/Notes/a/x.md'), '# hi', 'persists');
  assert.throws(() => normalizePath('/a/../etc'), /invalid path/);
  assert.throws(() => normalizePath('relative'), /absolute/);
  assert.throws(() => v.write('/nope/x', 'y'), /does not exist/);
  assert.throws(() => v.write('/Notes/big', 'x'.repeat(MAX_FILE + 1)), /larger/);
  assert.throws(() => v.remove('/'), /root/);
  v.remove('/Notes/a');
  assert.equal(v.stat('/Notes/a/x.md'), null);
});

test('window manager: workspaces, snapping and tiling', () => {
  const wm = createWindowManager({ width: 1200, height: 800 });
  const a = wm.open('a'); const b = wm.open('b');
  wm.moveToWorkspace(b, 2);
  assert.deepEqual(wm.visible().map((w) => w.id), [a]);
  wm.setWorkspace(2); assert.equal(wm.focused(), b);
  wm.focus(a); assert.equal(wm.workspace(), 1, 'focusing a window switches to its workspace');
  wm.snap(a, 'right'); const w = wm.get(a);
  assert.deepEqual([w.x, w.y, w.w, w.h], [600, 0, 600, 800]);
  const c = wm.open('c'); wm.tile();
  assert.equal(wm.get(c).w, 600); assert.equal(wm.serialize().find((x) => x.id === b).ws, 2);
});

test('json schema: Genesis Trust schema validates and rejects; local $ref resolves', async () => {
  const trust = await read('os/content/genesis/schemas/Trust.schema.json');
  assert.deepEqual(validate({ name: 'Seed', purpose: 'test' }, trust), []);
  assert.ok(validate({ name: 3 }, trust).some((e) => /purpose/.test(e)));
  const tree = await read('os/content/genesis/schemas/Tree.schema.json');
  assert.ok(outline(tree).length > 5);
  assert.deepEqual(validate({ a: 'x' }, { $defs: { s: { type: 'string' } }, properties: { a: { $ref: '#/$defs/s' } } }), []);
  assert.throws(() => validate(1, { $ref: 'https://evil.example/s.json' }), /only local/);
});

test('aethercoin: simulator reproduces the upstream biozoe-sim at the pinned commit exactly', async () => {
  const policy = await import('../os/content/aethercoin/protocol/reference/biozoe-policy.mjs');
  const seed = await read('os/content/aethercoin/protocol/genesis.seed.json');
  const upstream = await import('../os/content/aethercoin/protocol/simulation/biozoe-sim.mjs');
  const mine = runScenario(policy, seed, { years: 10 });
  const theirs = upstream.runScenario({ years: 10 });
  assert.equal(mine.days, theirs.days);
  mine.results.forEach((r, i) => assert.equal(r.balance, theirs.results[i].balance));
  assert.equal(mine.equilibrium, theirs.equilibrium);
  assert.equal(format(mine.results[0].balance, mine.params), '2624.6818');
  assert.throws(() => runScenario(policy, seed, { years: 60 }), /at most/);
});

test('companion: status is reported truthfully; malformed or over-claiming status is downgraded', () => {
  assert.equal(normalizeStatus({ protocol: PROTOCOL, state: 'ready', model: { installed: true }, inference: { ready: true } }).state, 'ready');
  assert.equal(normalizeStatus({ protocol: PROTOCOL, state: 'ready', model: { installed: false }, inference: { ready: true } }).state, 'initializing');
  assert.equal(normalizeStatus({ protocol: PROTOCOL, state: 'awesome' }).state, 'error');
  assert.equal(normalizeStatus({ protocol: 'other/9', state: 'ready' }).state, 'error');
  assert.equal(normalizeStatus(null).state, 'error');
  assert.equal(normalizeStatus({ protocol: PROTOCOL, state: 'installing', progress: 0.4 }).progress, 0.4);
  assert.equal(normalizeStatus({ protocol: PROTOCOL, state: 'installing', progress: 7 }).progress, null);
  assert.equal(validToken('short'), false);
  assert.equal(validToken('a'.repeat(43)), true);
});

test('companion: pairing, bearer auth, unauthorized and chat over a mock daemon', async () => {
  const token = 'T'.repeat(43); const calls = [];
  const daemon = async (url, init = {}) => {
    calls.push([url, init]);
    const path = new URL(url).pathname; const j = (o, s = 200) => ({ ok: s < 300, status: s, text: async () => JSON.stringify(o) });
    if (path === '/aift/v1/companion') return j({ protocol: PROTOCOL, name: 'aiftd', version: '0.1.0', pairing: 'code' });
    if (path === '/aift/v1/pair' && init.method === 'POST') return j({ pairingId: 'p1' });
    if (path === '/aift/v1/pair/confirm') return JSON.parse(init.body).code === '123456' ? j({ token }) : j({ error: 'wrong code' }, 403);
    if (init.headers?.authorization !== `Bearer ${token}`) return j({ error: 'no' }, 401);
    if (path === '/aift/v1/status') return j({ protocol: PROTOCOL, state: 'ready', model: { id: 'aetherion', installed: true, verified: true, sha256: 'a'.repeat(64) }, inference: { ready: true } });
    if (path === '/aift/v1/chat/completions') return j({ model: 'aetherion', choices: [{ message: { content: 'hi' } }] });
    return j({}, 404);
  };
  const c = createCompanion(daemon);
  assert.equal((await c.discover()).present, true);
  const { pairingId } = await c.startPairing();
  await assert.rejects(c.confirmPairing(pairingId, '000000'), /wrong code/);
  await assert.rejects(c.confirmPairing(pairingId, 'abc'), /6–8 digits/);
  const r = await c.confirmPairing(pairingId, '123456');
  assert.equal((await c.status(r.token)).state, 'ready');
  assert.equal((await c.status('x'.repeat(40))).state, 'unauthorized');
  assert.equal((await c.chat(r.token, 'aetherion', [{ role: 'user', content: 'x' }])).text, 'hi');
  assert.ok(!calls.some(([, i]) => i.credentials === 'include'), 'no cookies');
  const down = createCompanion(async () => { throw new TypeError('Failed to fetch'); });
  assert.equal((await down.discover()).present, false);
});

test('aetherion: a denied capability is reported as not-permitted, never reachable', async () => {
  const b = mkBroker();
  const r = await probe((u, i) => b.fetch('ai', u, i, okFetch), 'http://127.0.0.1:8080');
  assert.equal(r.state, 'not-permitted');
});

test('webgpu eval: detection only, works without a GPU', async () => {
  const r = await evaluateDevice({ hardwareConcurrency: 4 }, globalThis);
  assert.equal(r.webgpu.available, false);
  assert.equal(typeof r.wasm.simd, 'boolean');
  assert.match(r.verdict, /WASM|not practical/);
});

test('mysterion: graph is built only from real registry/index/library data', async () => {
  const index = {};
  for (const f of ['concepts', 'agents', 'implementations', 'repositories']) index[f] = await read(`os/content/mysterion/federation/index/${f}.json`);
  const library = await read('os/data/library.json');
  const g = buildGraph({ registry, index, library });
  assert.ok(g.nodes.some((n) => n.id === 'concept:MYSTERION'));
  assert.equal(g.nodes.filter((n) => n.kind === 'app').length, registry.count);
  assert.ok(g.edges.every((e) => g.nodes.some((n) => n.id === e.a) && g.nodes.some((n) => n.id === e.b)));
  assert.ok(g.nodes.every((n) => n.source), 'every node names its source');
});

test('pinned collections: every file matches its SHA-256 pin', async () => {
  const { createHash } = await import('node:crypto');
  for (const c of ['booksmith', 'genesis', 'aethercoin', 'mysterion', 'forge']) {
    const idx = await read(`os/data/${c}.json`);
    assert.match(idx.source.commit, /^[0-9a-f]{40}$/);
    for (const d of idx.documents) {
      const buf = await readFile(new URL(`../${idx.contentRoot}${d.path}`, import.meta.url));
      assert.equal(createHash('sha256').update(buf).digest('hex'), d.sha256, `${c}:${d.path}`);
    }
  }
});

test('security: /os/ CSP is enforced, has no unsafe-* and no wildcard sources', async () => {
  const h = await readFile(new URL('../_headers', import.meta.url), 'utf8');
  const csp = h.split('\n').find((l) => l.trim().startsWith('Content-Security-Policy:'));
  assert.ok(csp, 'CSP present');
  assert.ok(!/Report-Only/.test(h.split('/os/*')[1]));
  assert.ok(!/unsafe-inline|unsafe-eval|\*/.test(csp.replace(/^.*?:/, '')));
  assert.match(csp, /frame-ancestors 'self'/); assert.match(csp, /object-src 'none'/);
});

test('security: no inline scripts or inline style attributes in the desktop', async () => {
  const html = await readFile(new URL('../os/index.html', import.meta.url), 'utf8');
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'no inline <script>');
  assert.ok(!/\sstyle="/i.test(html));
  const { readdir } = await import('node:fs/promises');
  for (const dir of ['os/js', 'os/js/apps']) {
    for (const f of (await readdir(new URL(`../${dir}`, import.meta.url))).filter((x) => x.endsWith('.mjs'))) {
      const src = await readFile(new URL(`../${dir}/${f}`, import.meta.url), 'utf8');
      assert.ok(!/\sstyle="/.test(src), `${dir}/${f} renders an inline style attribute`);
      assert.ok(!/\beval\(|new Function\(/.test(src), `${dir}/${f} uses eval`);
    }
  }
});
