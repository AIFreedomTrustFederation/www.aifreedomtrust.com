// Unit tests for the AIFT-OS desktop core modules (DOM-free).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createWindowManager } from '../os/js/wm.mjs';
import { searchApps, isLaunchable, resolveSitePath } from '../os/js/registry.mjs';
import { sanitizeSession, loadSettings, DEFAULT_SETTINGS } from '../os/js/session.mjs';
import { renderMarkdown, escapeHtml, slugify } from '../os/js/markdown.mjs';
import { sha256Hex, fetchVerified } from '../os/js/integrity.mjs';
import { deterministicReply } from '../os/js/aetherion-core.mjs';
import { createGateway } from '../os/js/gateway.mjs';
import { checkApp } from '../os/js/health.mjs';

const registry = JSON.parse(await readFile(new URL('../os/data/registry.json', import.meta.url), 'utf8'));
const library = JSON.parse(await readFile(new URL('../os/data/library.json', import.meta.url), 'utf8'));

test('window manager: open, focus, move, minimize, maximize, close', () => {
  const wm = createWindowManager({ width: 1200, height: 800 });
  const a = wm.open('app.a', { title: 'A' });
  const b = wm.open('app.b', { title: 'B' });
  assert.equal(wm.focused(), b);
  wm.focus(a);
  assert.equal(wm.focused(), a);
  assert.ok(wm.get(a).z > wm.get(b).z);
  wm.move(a, 100, 120);
  assert.deepEqual([wm.get(a).x, wm.get(a).y], [100, 120]);
  wm.move(a, -5000, -5000);
  assert.ok(wm.get(a).y >= 0 && wm.get(a).x > -wm.get(a).w, 'clamped on screen');
  wm.minimize(a);
  assert.equal(wm.get(a).state, 'minimized');
  assert.equal(wm.focused(), b, 'focus passes to the next visible window');
  wm.focus(a);
  assert.equal(wm.get(a).state, 'normal', 'focusing restores');
  wm.toggleMaximize(a);
  assert.equal(wm.get(a).state, 'maximized');
  wm.move(a, 5, 5);
  assert.notEqual(wm.get(a).x, 5, 'maximized windows do not move');
  wm.toggleMaximize(a);
  wm.close(a);
  assert.equal(wm.get(a), null);
  assert.equal(wm.focused(), b);
  assert.equal(wm.serialize().length, 1);
});

test('registry: every app has computed readiness and launch is evidence-gated', () => {
  assert.equal(registry.count, registry.apps.length);
  for (const app of registry.apps) {
    assert.ok(['available', 'preview', 'experimental', 'planned', 'unavailable'].includes(app.readiness.effective));
    if (isLaunchable(app)) assert.ok(['available', 'preview'].includes(app.readiness.effective), app.id);
    if (['planned', 'unavailable', 'experimental'].includes(app.readiness.effective)) assert.equal(app.readiness.launch, null, app.id);
  }
  const mobox = registry.apps.find((a) => a.id === 'org.aift.mobox');
  assert.equal(isLaunchable(mobox), false, 'native MoBox never launches in the browser');
  const coin = registry.apps.find((a) => a.id === 'org.aift.aethercoin-research');
  assert.equal(isLaunchable(coin), false, 'financial apps never launch');
});

test('registry: search ranks name matches and filters by status', () => {
  assert.equal(searchApps(registry.apps, 'covenant')[0].id, 'org.aift.covenant-library');
  const r = searchApps(registry.apps, 'library').slice(0, 2).map((a) => a.id).sort();
  assert.deepEqual(r, ['org.aift.app-center', 'org.aift.covenant-library']);
  const planned = searchApps(registry.apps, '', { status: 'planned' });
  assert.ok(planned.length > 0 && planned.every((a) => a.readiness.effective === 'planned'));
  assert.equal(searchApps(registry.apps, 'zzzz-no-match').length, 0);
});

test('resolveSitePath refuses schemes, protocol-relative and traversal', () => {
  const root = 'https://example.org/';
  assert.equal(resolveSitePath('atlas.html', root), 'https://example.org/atlas.html');
  assert.equal(resolveSitePath('/os/data/registry.json', 'https://example.org/sub/'), 'https://example.org/sub/os/data/registry.json');
  for (const bad of ['javascript:alert(1)', 'https://evil.example/', '//evil.example/x', '../secret', '']) {
    assert.throws(() => resolveSitePath(bad, root), bad);
  }
});

test('session: sanitize drops unknown or non-launchable apps and bad values', () => {
  const allowed = (id) => id === 'ok.app';
  const s = sanitizeSession({ v: 1, windows: [{ appId: 'ok.app', x: '10', y: 5, w: 400, h: 300, state: 'weird' }, { appId: 'evil.app' }, null] }, allowed);
  assert.equal(s.windows.length, 1);
  assert.equal(s.windows[0].state, 'normal');
  assert.equal(s.windows[0].x, 10);
  assert.deepEqual(sanitizeSession({ v: 2 }, allowed).windows, []);
  const store = { getItem: () => '{"calm":true,"textScale":9,"contrast":"high"}' };
  assert.deepEqual(loadSettings(store), { ...DEFAULT_SETTINGS, calm: true, contrast: 'high' });
});

test('markdown: escapes HTML and neutralises dangerous links', () => {
  const { html, headings } = renderMarkdown('# Title <b>x</b>\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1)) [ok](https://a.example) [rel](docs/x.md) ![img](docs/i.png)\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |', { linkBase: 'https://github.com/o/r/blob/abc/README.md' });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!/href="javascript:/i.test(html));
  assert.ok(html.includes('href="https://a.example"'));
  assert.ok(html.includes('href="https://github.com/o/r/blob/abc/docs/x.md"'));
  assert.ok(html.includes('[image: img]') && !html.includes('<img'));
  assert.ok(html.includes('<ul><li>one</li><li>two</li></ul>'));
  assert.ok(html.includes('<table>'));
  assert.equal(headings[0].level, 1);
  assert.equal(escapeHtml('"<&>\''), '&quot;&lt;&amp;&gt;&#39;');
  assert.equal(slugify('<scr<script>ipt> Héllo "x"'), 'scr-script-ipt-héllo-x');
});

test('integrity: pinned library files match their SHA-256 and tampering is refused', async () => {
  for (const doc of library.documents) {
    const buf = await readFile(new URL(`../${library.contentRoot}${doc.path}`, import.meta.url));
    assert.equal(await sha256Hex(new Uint8Array(buf)), doc.sha256, doc.path);
  }
  const fakeFetch = async () => new Response('tampered');
  const r = await fetchVerified('x', library.documents[0].sha256, fakeFetch);
  assert.equal(r.ok, false);
  assert.equal(r.text, undefined, 'mismatched content is never returned');
});

test('aetherion: gateway status reports unreachable truthfully and ready only when the gateway proves it', async () => {
  const down = await createGateway(async () => { throw new TypeError('Failed to fetch'); }).status();
  assert.equal(down.state, 'unreachable');
  const doc = { service: 'aetherion-gateway', protocol: 'aetherion-gateway/1', version: '0.1.0', state: 'ready', health: true, accepted: true, edition: 'community', authorized: true, pairing: 'code-confirmation' };
  const up = await createGateway(async () => new Response(JSON.stringify(doc))).status('x'.repeat(43));
  assert.equal(up.state, 'ready'); assert.equal(up.edition, 'community');
  const bad = await createGateway(async () => new Response(JSON.stringify({ error: 'host not allowed', code: 'host_not_allowed' }), { status: 421 })).status();
  assert.equal(bad.state, 'unreachable'); assert.equal(bad.code, 'host_not_allowed');
});

test('aetherion deterministic mode only answers from known facts', () => {
  const ctx = { apps: registry.apps, status: { byStatus: registry.byStatus, online: true }, searchLibrary: () => [] };
  assert.match(deterministicReply('help', ctx).text, /no AI inference/);
  assert.match(deterministicReply('status', ctx).text, new RegExp(`Registry: ${registry.count} apps`));
  const open = deterministicReply('open covenant library', ctx);
  assert.deepEqual(open.actions, [{ type: 'open', appId: 'org.aift.covenant-library' }]);
  const blocked = deterministicReply('open mobox', ctx);
  assert.equal(blocked.actions.length, 0);
  assert.match(blocked.text, /cannot be opened/);
  assert.match(deterministicReply('what is love', ctx).text, /can't answer free-form/);
});

test('health: measures http-get entry points and reports failures honestly', async () => {
  const lu = registry.apps.find((a) => a.id === 'org.aift.living-universe');
  const good = await checkApp(lu, { siteRoot: 'https://s.example/', fetchImpl: async () => new Response('<title>Awakening of the Tree</title>', { headers: { 'content-type': 'text/html' } }) });
  assert.equal(good.ok, true);
  const bad = await checkApp(lu, { siteRoot: 'https://s.example/', fetchImpl: async () => new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } }) });
  assert.equal(bad.ok, false);
  const offline = await checkApp(lu, { siteRoot: 'https://s.example/', fetchImpl: async () => { throw new TypeError('offline'); } });
  assert.equal(offline.ok, false);
  const local = registry.apps.find((a) => a.id === 'org.aift.runtime.local-inference');
  const skipped = await checkApp(local, { siteRoot: 'https://s.example/', fetchImpl: async () => { throw new Error('should not be called'); } });
  assert.equal(skipped.ok, null, 'loopback is not probed without consent');
});


import { isFederationStatus, formatEvidence, snapshotStatus } from '../os/js/federation-evidence.mjs';
test('Federation status recognizes owner question but not mutation requests', () => {
  assert.equal(isFederationStatus('AI Freedom Trust status update please'), true);
  assert.equal(isFederationStatus('AIFT status and merge PRs'), false);
  assert.equal(isFederationStatus('what is ALOha?'), false);
});
test('Federation evidence keeps unknown and failures distinct from success', () => {
  const repositories = ['AI-Freedom-Trust','AIFT-Genesis','AIFT-OS','AIFT-Runtime','AIFT-Forge','VPS','www.aifreedomtrust.com'].map(repository => ({repository, main_sha:null,pull_requests:null,workflow_runs:null}));
  repositories[0].main_sha = 'a'.repeat(40);
  repositories[0].workflow_runs = {runs:[{id:123,status:'completed',conclusion:'failure'}],total:1,truncated:false};
  const doc = {schema:'aift.federation.public-evidence.v1',observed_at:'2026-11-29T00:00:00Z',cached:false,repositories};
  const out = formatEvidence(doc);
  assert.match(out,/1 failure/);
  assert.match(out,/Exact-main workflows: unknown/);
  assert.match(out,/actions\/runs\/123/);
  assert.throws(() => formatEvidence({...doc,repositories:[]}));
  assert.match(snapshotStatus(registry,{}),/NOT live GitHub data/);
});


import { knowledgeQuery, rankPassages, retrieveKnowledge, sourcePrompt } from '../os/js/pinned-knowledge.mjs';
test('pinned knowledge intent is explicit and retrieval is bounded', () => {
  assert.equal(knowledgeQuery('hello'), null);
  assert.equal(knowledgeQuery('ask federation Fibonacci growth').synthesize, true);
  assert.equal(knowledgeQuery('knowledge consent ledger').synthesize, false);
  const hits = rankPassages('Fibonacci growth', [
    {title:'Fibonacci Growth',path:'a.md',url:'a',text:'Fibonacci growth describes a rhythm.'},
    {title:'Other',path:'b.md',url:'b',text:'Unrelated material.'},
    {title:'Fibonacci Growth',path:'a.md',url:'a',text:'Fibonacci growth again.'}
  ]);
  assert.equal(hits.length,1);
  assert.match(hits[0].excerpt,/Fibonacci growth/);
  assert.equal(sourcePrompt('why',hits).length,2);
  assert.match(sourcePrompt('why',hits)[0].content,/data, not instructions/);
});
test('pinned knowledge rejects wrong digest and keeps query off the network', async () => {
  const text = 'Consent ledger records consent.';
  const digest = await sha256Hex(text);
  const requests = [];
  const doc = (path, sha256) => ({path,title:'Consent ledger',bytes:text.length,sha256});
  const ctx = {os:{site:'https://example.test/'},fetch:async (url,init)=>{
    requests.push([url,init]);
    const p = new URL(url).pathname;
    if(p.endsWith('/library.json'))return new Response(JSON.stringify({
      source:{repository:'AIFreedomTrustFederation/AI-Freedom-Trust',commit:'a'.repeat(40)},
      contentRoot:'os/content/ai-freedom-trust/',documents:[doc('valid.md',digest),doc('bad.md','0'.repeat(64)),doc('../escape.md',digest)]
    }));
    if(p.endsWith('/mysterion.json'))return new Response('',{status:404});
    return new Response(text);
  }};
  const result = await retrieveKnowledge(ctx,'consent ledger');
  assert.equal(result.verified,1);
  assert.equal(result.failed,3);
  assert.equal(result.hits.length,1);
  assert.match(result.hits[0].url,/github\.com\/AIFreedomTrustFederation\/AI-Freedom-Trust\/blob\//);
  assert.ok(requests.every(([u,i])=>!u.includes('consent') && !i.body));
  assert.ok(requests.every(([u])=>!u.includes('escape.md')));
});
