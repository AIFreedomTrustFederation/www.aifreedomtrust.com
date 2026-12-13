// Generated Tree of Emergence pages (/tree/) stay faithful to the canonical manifest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { build, CERTAINTY, PARTS, DOMAINS } from '../scripts/build-tree-pages.mjs';

const manifest = JSON.parse(readFileSync(new URL('../data/tree-of-emergence/tree.manifest.json', import.meta.url), 'utf8'));
const files = build();
const onDisk = readdirSync(new URL('../tree/', import.meta.url)).filter(f => f.endsWith('.html'));

test('one page per manifest stage plus the hub, and tree/ is current', () => {
  assert.equal(Object.keys(files).length, manifest.nodes.length + 1);
  assert.deepEqual(onDisk.sort(), Object.keys(files).sort());
  for (const [name, html] of Object.entries(files)) assert.equal(readFileSync(new URL(`../tree/${name}`, import.meta.url), 'utf8'), html, name);
});

test('every class, part and domain has a plain-language label', () => {
  for (const n of manifest.nodes) {
    assert.ok(CERTAINTY[n.epistemicClass], n.epistemicClass);
    assert.ok(PARTS[n.metadata.part], n.metadata.part);
    assert.ok(DOMAINS[n.domain], n.domain);
  }
});

test('each stage page carries its canonical description, certainty and connections', () => {
  for (const n of manifest.nodes) {
    const html = files[`${n.id}.html`];
    const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    assert.ok(html.includes(esc(n.description)), `${n.id} description`);
    assert.ok(html.includes(CERTAINTY[n.epistemicClass].label.replace(/'/g, '&#39;')), `${n.id} certainty`);
    for (const e of manifest.edges.filter(e => e.from === n.id || e.to === n.id)) {
      const other = e.from === n.id ? e.to : e.from;
      assert.ok(html.includes(`href="${other}.html"`), `${n.id} links ${other}`);
    }
    assert.doesNotMatch(html, /undefined|\[object Object\]/, n.id);
  }
});

test('newcomer pages avoid internal jargon in their own framing', () => {
  const framing = files['index.html'].replace(/<li data-certainty[\s\S]*?<\/li>/g, '');
  for (const word of ['epistemic', 'manifest', 'provenance', 'runtime', 'schema', 'canonical-draft']) {
    assert.doesNotMatch(framing.replace(/<link[^>]+>|<meta[^>]+>/g, ''), new RegExp(word, 'i'), word);
  }
});

test('Mysterion is a living fruit application, not a new canonical stage', () => {
  const hub = files['index.html'];
  assert.match(hub, /href="#living-fruits">Explore a living fruit/);
  assert.match(hub, /id="living-fruits"[\s\S]*?href="https:\/\/mysterion\.aifreedomtrust\.com\/">Open Mysterion Cortex/);
  assert.equal((hub.match(/<li data-certainty=/g) || []).length, manifest.nodes.length);
});
