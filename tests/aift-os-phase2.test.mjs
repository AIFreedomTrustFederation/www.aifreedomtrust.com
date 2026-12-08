// Phase II unit, integration and negative security tests (DOM-free).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createBroker, classifyUrl, sandboxFor, validateFrameMessage, loadGrants, CapabilityError } from '../os/js/broker.mjs';
import { createVfs, normalizePath, MAX_FILE } from '../os/js/vfs.mjs';
import { createWindowManager } from '../os/js/wm.mjs';
import { validate, outline } from '../os/js/jsonschema.mjs';
import { runScenario, format } from '../os/js/aethercoin-sim-core.mjs';
import { createGateway, normalizeStatus, parseSse, validToken, PROTOCOL, GATEWAY_BASE, ERROR_CODES } from '../os/js/gateway.mjs';
import { LOOPBACK_AI_ORIGINS } from '../os/js/broker.mjs';
import { readdir } from 'node:fs/promises';
import { evaluateDevice } from '../os/js/webgpu-eval.mjs';
import { buildGraph } from '../os/js/apps/mysterion.mjs';

const read = async (p) => JSON.parse(await readFile(new URL(`../${p}`, import.meta.url), 'utf8'));
const registry = await read('os/data/registry.json');
const SITE = 'https://www.aifreedomtrust.com';
const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), get length() { return m.size; }, key: (i) => [...m.keys()][i], m }; };
const app = (id, perms, origins = [], extra = {}) => ({ id, permissions: perms.map((p) => ({ id: p, reason: 'x', required: true })), network: { origins }, readiness: { launch: 'builtin' }, source: { commit: 'self' }, ...extra });
const apps = {
  a: app('a', ['network.same-origin', 'storage.local', 'messaging'], ['self']),
  b: app('b', ['messaging']),
  ai: app('ai', ['network.loopback-ai'], ['http://127.0.0.1:8796']),
  // deliberately over-declared: proves the broker refuses legacy loopback ports even if a manifest lists them
  aiLegacy: app('aiLegacy', ['network.loopback-ai'], ['http://127.0.0.1:8796', 'http://127.0.0.1:8794', 'http://127.0.0.1:8080', 'http://127.0.0.1:18080', 'http://localhost:8796']),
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
  await assert.rejects(b.fetch('ai', 'http://127.0.0.1:8796/aetherion/v1/status', {}, okFetch), /explicit permission/);
  b.grant('ai', 'network.loopback-ai');
  const r = await b.fetch('ai', 'http://127.0.0.1:8796/aetherion/v1/status', {}, okFetch);
  assert.equal(r.init.targetAddressSpace, 'loopback');
  assert.equal(r.init.credentials, 'omit');
  await assert.rejects(b.fetch('ai', 'http://127.0.0.1:9999/', {}, okFetch), /not the Aetherion gateway/); // refused before the manifest check: only 8796 is ever a loopback target
  assert.ok(mkBroker(s).hasGrant('ai', 'network.loopback-ai'), 'grant persists');
  b.revoke('ai', 'network.loopback-ai');
  await assert.rejects(b.fetch('ai', 'http://127.0.0.1:8796/aetherion/v1/status', {}, okFetch), /explicit permission/);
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

test('gateway: status is reported truthfully; malformed or over-claiming status is downgraded', () => {
  const ok = { service: 'aetherion-gateway', protocol: PROTOCOL, version: '0.1.0', health: true, accepted: true, edition: 'community', authorized: true, pairing: 'code-confirmation' };
  assert.equal(GATEWAY_BASE, 'http://127.0.0.1:8796');
  assert.equal(normalizeStatus({ ...ok, state: 'ready' }).state, 'ready');
  assert.equal(normalizeStatus({ ...ok, state: 'ready', accepted: false }).state, 'live', 'ready needs acceptance');
  assert.equal(normalizeStatus({ ...ok, state: 'ready', health: false }).state, 'offline', 'ready needs health');
  assert.equal(normalizeStatus({ ...ok, state: 'live', health: false }).state, 'offline');
  assert.equal(normalizeStatus({ ...ok, state: 'offline', health: false }).state, 'offline');
  assert.equal(normalizeStatus({ ...ok, state: 'awesome' }).state, 'error');
  assert.equal(normalizeStatus({ ...ok, protocol: 'aift-companion/0.1', state: 'ready' }).state, 'error');
  assert.equal(normalizeStatus(null).state, 'error');
  assert.equal(normalizeStatus({ ...ok, state: 'ready', edition: 'research' }).edition, 'research');
  assert.equal(normalizeStatus({ ...ok, state: 'ready', edition: '<b>x</b>' }).edition, null);
  assert.equal(normalizeStatus({ ...ok, state: 'ready', authorized: 'yes' }).authorized, false);
  assert.equal(validToken('short'), false);
  assert.equal(validToken('a'.repeat(43)), true);
});

test('gateway: idle (model unloaded by the gateway) is a normal state, not an error or offline', () => {
  const base = { service: 'aetherion-gateway', protocol: PROTOCOL, version: '0.1.0', edition: 'community', authorized: true, pairing: 'code-confirmation' };
  // Exactly what AIFT-Runtime gateway.py sends after idle unload: health false, acceptance retained.
  const s = normalizeStatus({ ...base, state: 'idle', health: false, accepted: true });
  assert.equal(s.state, 'idle');
  assert.equal(s.authorized, true);
  assert.equal(s.edition, 'community');
  assert.match(s.reason, /reloads automatically/);
  assert.equal(normalizeStatus({ ...base, state: 'idle', health: false, accepted: false }).state, 'idle', 'acceptance is re-proven on reload');
  assert.equal(normalizeStatus({ ...base, state: 'idle', health: true, accepted: true }).state, 'idle');
  assert.notEqual(normalizeStatus({ ...base, state: 'idle', health: false }).state, 'error');
});

test('gateway: a refused reload (insufficient_resources) surfaces as a known, human error code', async () => {
  assert.ok(ERROR_CODES.insufficient_resources);
  const fetchImpl = async () => new Response(JSON.stringify({ error: 'aetherion runtime could not be loaded: not enough RAM headroom', code: 'insufficient_resources' }), { status: 503 });
  const gw = createGateway(fetchImpl);
  await assert.rejects(gw.chatStream('a'.repeat(43), null, [{ role: 'user', content: 'hi' }]),
    (e) => e.name === 'GatewayError' && e.code === 'insufficient_resources' && e.status === 503 && /memory/.test(e.message));
});

test('gateway: SSE parsing handles chunks split anywhere and [DONE]', () => {
  const chunk = (c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`;
  const all = chunk('Hel') + chunk('lo') + 'data: [DONE]\n\n';
  let buf = ''; let out = ''; let done = false;
  for (const piece of all.match(/.{1,7}/gs)) { buf += piece; const p = parseSse(buf); buf = p.rest; out += p.tokens.join(''); done ||= p.done; }
  assert.equal(out, 'Hello'); assert.ok(done);
});

test('gateway: pairing, bearer auth, error codes, streaming and Stop over an emulated gateway', async () => {
  const token = 'T'.repeat(43); const calls = [];
  const sse = (parts, hang = false) => new ReadableStream({ start(c) { for (const p of parts) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`)); if (!hang) { c.enqueue(new TextEncoder().encode('data: [DONE]\n\n')); c.close(); } } });
  const gw = async (url, init = {}) => {
    calls.push([url, init]);
    const path = new URL(url).pathname; const j = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
    const authed = init.headers?.authorization === `Bearer ${token}`;
    if (path === '/aetherion/v1/status') return j({ service: 'aetherion-gateway', protocol: PROTOCOL, version: '0.1.0', state: 'ready', health: true, accepted: true, edition: 'community', authorized: authed, pairing: 'code-confirmation' });
    if (path === '/aetherion/v1/pair/start') return calls.filter(([u]) => u.endsWith('/pair/start')).length > 1 ? j({ error: 'pairing temporarily limited', code: 'pairing_rate_limited' }, 429) : j({ pairing_id: 'p1', expires_in: 120 });
    if (path === '/aetherion/v1/pair/complete') { const b = JSON.parse(init.body); return b.pairing_id === 'p1' && b.code === '123456' ? j({ token, expires_in: 2592000 }) : j({ error: 'pairing failed', code: 'pairing_failed' }, 403); }
    if (!authed) return j({ error: 'unauthorized', code: 'unauthorized' }, 401);
    if (path === '/v1/models') return j({ data: [{ id: 'qwen2.5-0.5b-instruct-q4km' }] });
    if (path === '/v1/chat/completions') { const b = JSON.parse(init.body); if (b.stream !== true || !Number.isInteger(b.max_tokens)) return j({ error: 'invalid generation options', code: 'invalid_generation_options' }, 400); return new Response(sse(['Hi', ' there'], b.messages.at(-1).content === 'hang'), { status: 200, headers: { 'content-type': 'text/event-stream' } }); }
    return j({ error: 'not found' }, 404);
  };
  const g = createGateway(gw);
  const s0 = await g.status(); assert.equal(s0.state, 'ready'); assert.equal(s0.authorized, false);
  const { pairingId, expiresIn } = await g.startPairing(); assert.equal(pairingId, 'p1'); assert.equal(expiresIn, 120);
  await assert.rejects(g.startPairing(), (e) => e.code === 'pairing_rate_limited' && e.status === 429);
  await assert.rejects(g.completePairing(pairingId, '000000'), (e) => e.code === 'pairing_failed' && e.status === 403);
  await assert.rejects(g.completePairing(pairingId, '12345'), /exactly 6 digits/);
  const r = await g.completePairing(pairingId, '123456');
  assert.equal((await g.status(r.token)).authorized, true);
  assert.deepEqual(await g.models(r.token), ['qwen2.5-0.5b-instruct-q4km']);
  await assert.rejects(g.models('x'.repeat(40)), (e) => e.code === 'unauthorized');
  const seen = [];
  const out = await g.chatStream(r.token, null, [{ role: 'user', content: 'x' }], { onToken: (t) => seen.push(t) });
  assert.equal(out.text, 'Hi there'); assert.deepEqual(seen, ['Hi', ' there']); assert.equal(out.stopped, false);
  const stop = new AbortController();
  const p = g.chatStream(r.token, null, [{ role: 'user', content: 'hang' }], { signal: stop.signal, onToken: () => stop.abort() });
  const stopped = await p; assert.equal(stopped.stopped, true); assert.equal(stopped.text, 'Hi');
  assert.ok(!calls.some(([, i]) => i.credentials === 'include'), 'no cookies');
  assert.ok(calls.every(([u]) => u.startsWith('http://127.0.0.1:8796/')), 'only the 8796 gateway is called');
  for (const [status, code] of [[400, 'invalid_request'], [400, 'invalid_generation_options'], [400, 'origin_required'], [401, 'unauthorized'], [403, 'origin_not_allowed'], [403, 'pairing_failed'], [404, 'not_found'], [421, 'host_not_allowed'], [429, 'pairing_rate_limited'], [503, 'runtime_offline'], [504, 'runtime_timeout']]) {
    const e = await createGateway(async () => new Response(JSON.stringify({ error: 'misleading text: unauthorized', code }), { status })).status();
    assert.equal(e.state, 'unreachable'); assert.equal(e.code, code, `${status} ${code}`); assert.equal(e.reason, ERROR_CODES[code]);
  }
  // matches on code, never on text; relayed llama-server errors (no code) fall back to the status
  const relayed = await createGateway(async () => new Response(JSON.stringify({ error: { message: 'unauthorized-ish', type: 'invalid_request_error' } }), { status: 400 })).status();
  assert.equal(relayed.code, 'http_400');
  const textOnly = await createGateway(async () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 })).status();
  assert.equal(textOnly.code, 'http_401', 'error text alone is never interpreted');
  // a stream that ends without [DONE] is interrupted, not complete
  const cut = createGateway(async () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'part' } }] })}\n\n`)); c.close(); } }), { status: 200 }));
  const ci = await cut.chatStream(token, null, [{ role: 'user', content: 'x' }]);
  assert.equal(ci.text, 'part'); assert.equal(ci.interrupted, true); assert.equal(ci.stopped, false);
  assert.equal(out.interrupted, false);
  const down = await createGateway(async () => { throw new TypeError('Failed to fetch'); }).status();
  assert.equal(down.state, 'unreachable');
});

test('aetherion: a denied capability is reported as not-permitted, never ready', async () => {
  const b = mkBroker();
  const r = await createGateway((u, i) => b.fetch('ai', u, i, okFetch)).status();
  assert.equal(r.state, 'not-permitted');
});

test('aetherion: the client has no legacy inference path — gateway 8796 only, 8794/8080/18080 never referenced', async () => {
  const dir = new URL('../os/js/', import.meta.url);
  const files = ['apps/', ''].flatMap((d) => [d]);
  const all = [];
  for (const d of files) for (const f of await readdir(new URL(d, dir))) if (f.endsWith('.mjs')) all.push(`${d}${f}`);
  assert.ok(all.includes('apps/aetherion.mjs') && all.includes('gateway.mjs'));
  assert.ok(!all.includes('companion.mjs'), 'the legacy companion connector is removed');
  for (const f of all) {
    const s = await readFile(new URL(f, dir), 'utf8');
    assert.ok(!/(127\.0\.0\.1|localhost|\[::1\]):(8794|8080|18080)\b/.test(s), `os/js/${f} must not address a legacy or internal loopback port`);
  }
  const src = await readFile(new URL('apps/aetherion.mjs', dir), 'utf8');
  for (const gone of ['probeLegacy', 'createCompanion', 'LEGACY_DIRECT_BASE', 'COMPANION_BASE', 'companion.chat', 'ae-legacy-token']) assert.ok(!src.includes(gone), gone);
  const core = await import('../os/js/aetherion-core.mjs');
  assert.deepEqual(Object.keys(core).sort(), ['deterministicReply', 'loopbackPermission']);
  const m = await read('federation/manifests/org.aift.aetherion.aift.app.json');
  assert.deepEqual(m.network.origins.filter((o) => o !== 'self'), ['http://127.0.0.1:8796']);
  assert.ok(m.network.origins.includes('self'), 'same-origin MCP endpoint (/mcp/booksmith)');
  assert.ok(m.permissions.some((p) => p.id === 'network.same-origin'), 'the manifest declares the same-origin MCP permission');
  assert.ok(!m.storage.keys.some((k) => /companion/.test(k)));
  assert.deepEqual([...LOOPBACK_AI_ORIGINS], ['http://127.0.0.1:8796']);
});

test('broker: loopback requests may target only the gateway, even when a manifest over-declares legacy ports', async () => {
  const storage = memStore();
  const b = mkBroker(storage);
  b.grant('aiLegacy', 'network.loopback-ai');
  const seen = [];
  const rec = async (url, init) => { seen.push(url); return { ok: true, status: 200, url, init }; };
  for (const u of ['http://127.0.0.1:8794/aift/v1/companion', 'http://127.0.0.1:8080/health', 'http://127.0.0.1:8080/v1/chat/completions',
    'http://127.0.0.1:18080/v1/models', 'http://localhost:8796/aetherion/v1/status', 'http://[::1]:8796/aetherion/v1/status']) {
    await assert.rejects(b.fetch('aiLegacy', u, {}, rec), (e) => e instanceof CapabilityError && /not the Aetherion gateway/.test(e.message), u);
  }
  assert.deepEqual(seen, [], 'no request reached the network for a legacy or non-gateway loopback origin');
  const ok = await b.fetch('aiLegacy', 'http://127.0.0.1:8796/aetherion/v1/status', {}, rec);
  assert.equal(ok.init.targetAddressSpace, 'loopback');
  assert.equal(ok.init.credentials, 'omit');
  assert.ok(b.log.filter((e) => e.kind === 'deny' && /not the Aetherion gateway/.test(e.reason)).length >= 6, 'every refusal is logged');
});

test('aetherion: registry health never probes the legacy 8080 server', async () => {
  const li = registry.apps.find((a) => a.id === 'org.aift.runtime.local-inference');
  assert.equal(li.health.kind, 'none');
  for (const a of registry.apps) {
    if (a.health?.kind === 'loopback-probe') assert.match(a.health.target, /^http:\/\/127\.0\.0\.1:8796\//, a.id);
  }
});

test('csp: /os/ connect-src allows local inference only via the 8796 gateway', async () => {
  const text = await readFile(new URL('../_headers', import.meta.url), 'utf8');
  const block = text.split(/\n(?=\S)/).find((b) => b.startsWith('/os/*'));
  const csp = block.match(/Content-Security-Policy:\s*(.+)/)[1];
  const connect = csp.split(';').map((d) => d.trim().split(/\s+/)).find((d) => d[0] === 'connect-src').slice(1);
  const loop = connect.filter((x) => /^(https?|wss?):\/\/(127\.|localhost|\[::1\]|0\.0\.0\.0)/.test(x));
  assert.deepEqual(loop, ['http://127.0.0.1:8796']);
  for (const p of ['8794', '8080', '18080']) assert.ok(!new RegExp(`:${p}\\b`).test(csp), p);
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


test('optional desktop OS status: paired GET only, normalized aggregate, no task authority', async () => {
  const calls = [];
  const token = 't'.repeat(40);
  const gateway = createGateway(async (url, init) => {
    calls.push([url, init]);
    return new Response(JSON.stringify({ protocol: 'aift-os-automation/1', automation: {
      state: 'observed', identity_verified: false, paused: false, jobs: {queued: 3}, private: 'discard',
    }}), {status: 200});
  });
  assert.equal((await gateway.automationStatus(null)).state, 'not_paired');
  assert.equal(calls.length, 0);
  const s = await gateway.automationStatus(token);
  assert.equal(s.state, 'observed');
  assert.equal(s.jobs.queued, 3);
  assert.equal(s.jobs.running, 0);
  assert.equal(s.identity_verified, false);
  assert.equal(s.private, undefined);
  assert.equal(calls[0][0], GATEWAY_BASE + '/aetherion/v1/os/automation');
  assert.equal(calls[0][1].method, 'GET');
  assert.equal(calls[0][1].headers.authorization, 'Bearer ' + token);
});

test('optional desktop OS status: disabled, unauthorized, malformed and oversized fail closed', async () => {
  const token = 't'.repeat(40);
  for (const [status, state] of [[404,'disabled_or_unsupported'],[401,'not_paired'],[403,'origin_not_allowed']]) {
    const gateway = createGateway(async () => new Response('{}', {status}));
    assert.equal((await gateway.automationStatus(token)).state, state);
  }
  for (const payload of ['{', 'x'.repeat(16385), JSON.stringify({protocol:'aift-os-automation/1',automation:{state:'observed',identity_verified:true,paused:false,jobs:{}}}), JSON.stringify({protocol:'aift-os-automation/1',automation:{state:'observed',identity_verified:false,paused:false,jobs:{queued:-1}}})]) {
    const gateway = createGateway(async () => new Response(payload));
    assert.equal((await gateway.automationStatus(token)).state, 'invalid_response');
  }
});
