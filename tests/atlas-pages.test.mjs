// Generated Living Atlas pages (/living-atlas/) stay faithful to the canonical Genesis manifest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { build, entitySlug, refUrl, mappingsFor } from '../scripts/build-atlas-pages.mjs';
import { build as buildTree } from '../scripts/build-tree-pages.mjs';

const atlas = JSON.parse(readFileSync(new URL('../data/living-atlas/living-atlas.manifest.json', import.meta.url), 'utf8'));
const tree = JSON.parse(readFileSync(new URL('../data/tree-of-emergence/tree.manifest.json', import.meta.url), 'utf8'));
const files = build();
const onDisk = readdirSync(new URL('../living-atlas/', import.meta.url)).filter(f => f.endsWith('.html'));
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const PRIVATE = ['tastycutz', 'repo-brainstorm-backend-forge', 'c-848263'];

test('one page per Atlas entity plus the hub, and living-atlas/ is current', () => {
  assert.equal(Object.keys(files).length, atlas.entities.length + 1);
  assert.equal(new Set(atlas.entities.map(e => entitySlug(e.id))).size, atlas.entities.length, 'slugs are unique');
  assert.deepEqual(onDisk.sort(), Object.keys(files).sort());
  for (const [name, html] of Object.entries(files)) assert.equal(readFileSync(new URL(`../living-atlas/${name}`, import.meta.url), 'utf8'), html, name);
});

test('every entity is public and every mapping points at a real Tree stage and entity', () => {
  const nodes = new Set(tree.nodes.map(n => n.id));
  const ids = new Set(atlas.entities.map(e => e.id));
  for (const e of atlas.entities) {
    assert.equal(e.visibility, 'public', e.id);
    assert.ok(atlas.entityTypes[e.type], e.type);
    for (const p of PRIVATE) assert.doesNotMatch(JSON.stringify(e), new RegExp(p), `${e.id} mentions private ${p}`);
  }
  for (const m of atlas.treeMappings) {
    assert.ok(nodes.has(m.treeNodeId), m.id);
    assert.ok(ids.has(m.atlasEntityId), m.id);
    assert.ok(atlas.mappingRelations[m.relation], m.relation);
  }
});

test('each entity page carries its description, status labels, claim boundary, mappings, links and sources verbatim', () => {
  const refs = Object.fromEntries(atlas.sourceRefs.map(r => [r.id, r]));
  for (const e of atlas.entities) {
    const html = files[`${entitySlug(e.id)}.html`];
    assert.ok(html.includes(esc(e.description)), `${e.id} description`);
    for (const k of ['status', 'evidenceStatus', 'visibility']) assert.ok(html.includes(`<code>${esc(e[k])}</code>`), `${e.id} ${k}`);
    if (e.metadata?.claimBoundary) assert.ok(html.includes(esc(e.metadata.claimBoundary)), `${e.id} boundary`);
    assert.ok(html.includes(esc(atlas.entityTypes[e.type].definition)), `${e.id} type`);
    for (const m of mappingsFor(e.id)) {
      assert.ok(html.includes(esc(m.description)), `${m.id} description`);
      assert.ok(html.includes(`href="../tree/${m.treeNodeId}.html"`), `${m.id} stage link`);
    }
    for (const l of e.links) assert.ok(html.includes(`href="${esc(l.uri)}"`), `${e.id} link ${l.uri}`);
    for (const id of e.sourceRefs) assert.ok(html.includes(esc(refUrl(refs[id].uri))), `${e.id} source ${id}`);
    assert.doesNotMatch(html, /undefined|\[object Object\]|NaN/, e.id);
  }
});

test('hub lists every entity with the three Atlas boundaries; Tree stages link back', () => {
  const hub = files['index.html'];
  for (const e of atlas.entities) assert.ok(hub.includes(`href="${entitySlug(e.id)}.html"`), e.id);
  for (const b of Object.values(atlas.boundaries)) assert.ok(hub.includes(esc(b)), b);
  assert.ok(hub.includes(`<code>${atlas.status}</code>`));
  const stages = buildTree();
  for (const m of atlas.treeMappings) {
    const html = stages[`${m.treeNodeId}.html`];
    assert.ok(html.includes(`href="../living-atlas/${entitySlug(m.atlasEntityId)}.html"`), `${m.treeNodeId} → ${m.atlasEntityId}`);
    assert.ok(html.includes(esc(m.description)), `${m.id} on stage page`);
  }
  assert.ok(stages['index.html'].includes('href="../living-atlas/index.html"'));
});

test('newcomer framing avoids internal jargon', () => {
  const framing = files['index.html'].replace(/<li data-type[\s\S]*?<\/li>/g, '').replace(/<dd>[\s\S]*?<\/dd>/g, '').replace(/<code>[\s\S]*?<\/code>/g, '').replace(/<link[^>]+>|<meta[^>]+>|<a [^>]+>/g, '');
  for (const word of ['manifest', 'provenance', 'schema', 'entity', 'canonical', 'instantiat']) {
    assert.doesNotMatch(framing, new RegExp(`\\b${word}`, 'i'), word);
  }
});
