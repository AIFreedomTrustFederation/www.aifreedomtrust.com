// Generated Tree connection pages (/connections/) stay faithful to the canonical manifest edges.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { build, TITLE, KIND, ROLE } from '../scripts/build-connection-pages.mjs';
import { build as buildTree, CERTAINTY, connectionSlug } from '../scripts/build-tree-pages.mjs';

const manifest = JSON.parse(readFileSync(new URL('../data/tree-of-emergence/tree.manifest.json', import.meta.url), 'utf8'));
const files = build();
const onDisk = readdirSync(new URL('../connections/', import.meta.url)).filter(f => f.endsWith('.html'));
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

test('one page per manifest edge plus the hub, and connections/ is current', () => {
  assert.equal(Object.keys(files).length, manifest.edges.length + 1);
  assert.equal(new Set(manifest.edges.map(e => connectionSlug(e.id))).size, manifest.edges.length, 'slugs are unique');
  assert.deepEqual(onDisk.sort(), Object.keys(files).sort());
  for (const [name, html] of Object.entries(files)) assert.equal(readFileSync(new URL(`../connections/${name}`, import.meta.url), 'utf8'), html, name);
});

test('every relation, role and certainty class has plain-language framing', () => {
  for (const e of manifest.edges) {
    assert.ok(TITLE[e.relation] && KIND[e.relation], e.relation);
    assert.ok(ROLE[e.role], e.role);
    assert.ok(CERTAINTY[e.epistemicClass], e.epistemicClass);
  }
});

test('each connection page carries its canonical description, certainty, both stages and sources', () => {
  const refs = Object.fromEntries(manifest.sourceRefs.map(r => [r.id, r]));
  for (const e of manifest.edges) {
    const html = files[`${connectionSlug(e.id)}.html`];
    assert.ok(html.includes(esc(e.description)), `${e.id} description`);
    assert.ok(html.includes(esc(CERTAINTY[e.epistemicClass].label)), `${e.id} certainty`);
    assert.ok(html.includes(`href="../tree/${e.from}.html"`) && html.includes(`href="../tree/${e.to}.html"`), `${e.id} stage links`);
    for (const id of e.sourceRefs) assert.ok(html.includes(esc(refs[id].uri)), `${e.id} source ${id}`);
    assert.doesNotMatch(html, /undefined|\[object Object\]|NaN/, e.id);
  }
});

test('stage pages link to every connection that touches them, and the hub lists all', () => {
  const tree = buildTree();
  for (const e of manifest.edges) {
    const href = `../connections/${connectionSlug(e.id)}.html`;
    assert.ok(tree[`${e.from}.html`].includes(href), `${e.from} → ${e.id}`);
    assert.ok(tree[`${e.to}.html`].includes(href), `${e.to} → ${e.id}`);
    assert.ok(files['index.html'].includes(`href="${connectionSlug(e.id)}.html"`), `hub ${e.id}`);
  }
  assert.ok(tree['index.html'].includes('href="../connections/index.html"'));
});

test('newcomer framing avoids internal jargon', () => {
  const framing = files['index.html'].replace(/<li data-relation[\s\S]*?<\/li>/g, '').replace(/<link[^>]+>|<meta[^>]+>/g, '');
  for (const word of ['epistemic', 'manifest', 'provenance', 'runtime', 'schema', 'cross-link', 'edge']) {
    assert.doesNotMatch(framing, new RegExp(`\\b${word}\\b`, 'i'), word);
  }
});
