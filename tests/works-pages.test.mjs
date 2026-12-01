// Generated "Our works" pages (/works/) stay faithful to each repository's own README and aift.repo.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { build, works, WORKS, PRIVATE, plain, anchor } from '../scripts/build-works-pages.mjs';
import { build as buildAtlas } from '../scripts/build-atlas-pages.mjs';

const files = build();
const onDisk = readdirSync(new URL('../works/', import.meta.url)).filter(f => f.endsWith('.html'));
const vendored = readdirSync(new URL('../data/our-works/', import.meta.url), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
const text = html => html.replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

test('one page per vendored public repository plus the hub, and works/ is current', () => {
  assert.deepEqual(vendored.sort(), WORKS.map(w => w.repo).sort(), 'every vendored repo is listed in WORKS and vice versa');
  assert.equal(Object.keys(files).length, works.length + 1);
  assert.deepEqual(onDisk.sort(), Object.keys(files).sort());
  for (const [name, html] of Object.entries(files)) assert.equal(readFileSync(new URL(`../works/${name}`, import.meta.url), 'utf8'), html, name);
});

test('no private repository is vendored, listed or mentioned', () => {
  for (const p of PRIVATE) {
    assert.ok(!vendored.includes(p), p);
    for (const [name, html] of Object.entries(files)) assert.doesNotMatch(html, new RegExp(p, 'i'), `${name} mentions ${p}`);
  }
});

test('each page carries the README title, summary, table, opening and sections verbatim', () => {
  for (const w of works) {
    const html = files[`${w.slug}.html`];
    const body = text(html);
    assert.ok(w.title && w.summary && w.table.length && w.intro.length && w.sections.length, `${w.repo} README parsed`);
    assert.ok(body.includes(plain(w.title)), `${w.repo} title`);
    assert.ok(body.includes(plain(w.summary)), `${w.repo} summary`);
    for (const p of w.intro) assert.ok(body.includes(plain(p)), `${w.repo} paragraph: ${p.slice(0, 50)}`);
    for (const [k, v] of w.table) assert.ok(body.includes(`${plain(k)}${plain(v)}`), `${w.repo} row ${k}`);
    for (const s of w.sections) assert.ok(html.includes(`README.md#${anchor(s)}`), `${w.repo} section ${s}`);
    assert.ok(html.includes(`<code>${w.meta.layer}</code>`), `${w.repo} layer`);
    const layerRow = w.table.find(([k]) => k === 'Layer');
    assert.equal(layerRow?.[1], `\`${w.meta.layer}\``, `${w.repo} README and aift.repo.json agree on layer`);
    assert.equal(w.meta.name, w.repo, `${w.repo} aift.repo.json name`);
    assert.ok(html.includes(`https://github.com/AIFreedomTrustFederation/${w.repo}/blob/${w.commit}/README.md`), `${w.repo} source link at commit`);
    assert.doesNotMatch(html, /undefined|\[object Object\]|NaN|href="(?!https?:|\.\.\/|[a-z0-9-]+\.(?:html|css)|#)/, w.repo);
  }
});

test('relative README links resolve into the repository at its commit', () => {
  const genesis = files['aift-genesis.html'];
  assert.ok(genesis.includes('href="https://github.com/AIFreedomTrustFederation/AI-Freedom-Trust/blob/main/SOP-ALOHA-001.md"'));
  const doctrine = files['ai-freedom-trust.html'];
  assert.ok(doctrine.includes('href="https://github.com/AIFreedomTrustFederation/AI-Freedom-Trust/blob/dc2acf6/SOP-ALOHA-001.md"'));
  assert.equal(anchor("Book I — ALO'ha and the Constitutional Covenant"), 'book-i--aloha-and-the-constitutional-covenant');
});

test('hub lists every project and points to the full project map; Atlas and works link both ways', () => {
  const hub = files['index.html'];
  for (const w of works) assert.ok(hub.includes(`href="${w.slug}.html"`), w.repo);
  assert.ok(hub.includes('href="../index.html#projects"'));
  const atlas = buildAtlas();
  for (const w of works.filter(w => w.atlasEntity)) {
    const slug = w.atlasEntity.id.replace(/[^a-z0-9-]/g, '-');
    assert.ok(files[`${w.slug}.html`].includes(`href="../living-atlas/${slug}.html"`), `${w.repo} → Atlas`);
    assert.ok(atlas[`${slug}.html`].includes(`href="../works/${w.slug}.html"`), `Atlas → ${w.repo}`);
  }
});

test('newcomer framing avoids internal jargon and maturity claims', () => {
  const framing = files['index.html'].replace(/<li><a href="[a-z0-9-]+\.html">[\s\S]*?<\/li>/g, '').replace(/<link[^>]+>|<meta[^>]+>|<a [^>]+>/g, '');
  for (const word of ['manifest', 'provenance', 'schema', 'canonical', 'production', 'live', 'launched', 'deployed']) {
    assert.doesNotMatch(framing, new RegExp(`\\b${word}\\b`, 'i'), word);
  }
});
