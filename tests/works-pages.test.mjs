// Generated "Our works" pages (/works/) stay faithful to each repository's own README and aift.repo.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { build, works, WORKS, PRIVATE, plain, anchor, parseForkReadme } from '../scripts/build-works-pages.mjs';
import { verify, records, blobId, PRIVATE as EVIDENCE_PRIVATE } from '../scripts/verify-works-evidence.mjs';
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

test('each Federation page carries the README title, summary, table, opening and sections verbatim', () => {
  for (const w of works.filter(w => !w.fork)) {
    const html = files[`${w.slug}.html`];
    const body = text(html);
    assert.ok(w.title && (w.table.length || w.meta) && w.intro.length && w.sections.length, `${w.repo} README parsed`);
    assert.ok(body.includes(plain(w.title)), `${w.repo} title`);
    if (w.summary) assert.ok(body.includes(plain(w.summary)), `${w.repo} summary`);
    for (const p of w.intro) assert.ok(body.includes(plain(p.replace(/(^|\s)> /g, '$1').trim())), `${w.repo} paragraph: ${p.slice(0, 50)}`);
    for (const [k, v] of w.table) assert.ok(body.includes(`${plain(k)}${plain(v)}`), `${w.repo} row ${k}`);
    for (const s of w.sections) assert.ok(html.includes(`${w.readmePath}#${anchor(s)}`), `${w.repo} section ${s}`);
    if (w.meta) {
      assert.ok(html.includes(`<code>${w.meta.layer}</code>`), `${w.repo} layer`);
      const layerRow = w.table.find(([k]) => k === 'Layer');
      if (layerRow) assert.equal(layerRow[1], `\`${w.meta.layer}\``, `${w.repo} README and aift.repo.json agree on layer`);
      assert.equal(w.meta.name, w.repo, `${w.repo} aift.repo.json name`);
    } else {
      assert.match(body, /has no Federation registration file \(aift\.repo\.json\)\. The details above come only from its README\./, `${w.repo} says it has no aift.repo.json`);
    }
    assert.ok(html.includes(`https://github.com/AIFreedomTrustFederation/${w.repo}/blob/${w.commit}/${w.readmePath}`), `${w.repo} source link at commit`);
    assert.doesNotMatch(html, /undefined|\[object Object\]|NaN|href="(?!https?:|\.\.\/|[a-z0-9-]+\.(?:html|css|js)|#)/, w.repo);
  }
});

test('a README without a metadata table shows the aift.repo.json layer and role instead', () => {
  const w = works.find(w => w.repo === 'Aether_Coin_biozonecurrency');
  assert.equal(w.table.length, 0);
  const body = text(files[`${w.slug}.html`]);
  assert.ok(body.includes(`Role${w.meta.role}`));
  assert.ok(files[`${w.slug}.html`].includes('<blockquote>'), 'quoted principle kept as a quote');
});

test('forks say they are forks and quote only their README, never Federation claims', () => {
  const forks = works.filter(w => w.fork);
  assert.deepEqual(forks.map(w => w.repo).sort(), ['OpenMontage', 'chktex', 'mobox']);
  for (const w of forks) {
    const html = files[`${w.slug}.html`];
    const body = text(html);
    assert.match(body, /A fork kept in the Federation/, w.repo);
    assert.equal(w.intro.length, 1, `${w.repo} first paragraph`);
    assert.ok(body.includes(plain(w.intro[0]).replace(/\s+/g, ' ')), `${w.repo} paragraph verbatim`);
    assert.ok(body.includes(`Layer${w.meta.layer}`) && body.includes(`Role${w.meta.role}`), `${w.repo} registration`);
    assert.doesNotMatch(html, /undefined|\[object Object\]|NaN/, w.repo);
  }
  assert.equal(works.find(w => w.repo === 'mobox').title, 'mobox', 'a later "# Installation" is not the title');
  assert.equal(works.find(w => w.repo === 'chktex').sections.length, 0, 'plain-text README: no anchors to link');
  assert.ok(files['openmontage.html'].includes('href="https://github.com/calesthio/OpenMontage"'));
  const om = readFileSync(new URL('../data/our-works/OpenMontage/README.md', import.meta.url), 'utf8');
  assert.ok(om.includes('[upstream OpenMontage repository](https://github.com/calesthio/OpenMontage)'), 'upstream link is the README\'s own');
  assert.deepEqual(parseForkReadme('<p>x</p>\n\n![img](a.png)\n\nHello `tool` [x](y).\n\n# Use\n', true), { title: null, summary: null, table: [], intro: ['Hello `tool` [x](y).'], sections: ['Use'] });
});

test('every vendored file matches the blob recorded at its source commit', () => {
  assert.deepEqual(verify(), []);
  assert.equal(records().length, WORKS.length);
  for (const { dir, record } of records()) {
    assert.match(record.commit, /^[0-9a-f]{40}$/, dir);
    assert.equal(record.visibility, 'public', dir);
    for (const f of record.files) assert.equal(blobId(readFileSync(new URL(`../data/our-works/${dir}/${f.path}`, import.meta.url))), f.blob, `${dir}/${f.path}`);
  }
  assert.equal(blobId(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a', 'git blob id');
  assert.deepEqual(EVIDENCE_PRIVATE, PRIVATE);
});

test('pages link the license file or say there is none at that commit', () => {
  for (const w of works) {
    const html = files[`${w.slug}.html`];
    if (w.licenses.length) for (const l of w.licenses) assert.ok(html.includes(`/blob/${w.commit}/${l.path}"`), `${w.repo} ${l.path}`);
    else assert.ok(html.includes('No license file at the top of the repository at this commit.'), w.repo);
    assert.deepEqual(w.licenses.length ? [] : ['license'], w.source.missing.filter(m => m === 'license'), w.repo);
  }
});

test('hub finder lists every project with its kind', () => {
  const hub = files['index.html'];
  assert.equal((hub.match(/<li data-type="(federation|fork)"/g) ?? []).length, works.length);
  assert.ok(hub.includes(`>${works.length} projects</p>`));
  assert.ok(hub.includes('src="works.js"'));
});

test('relative README links resolve into the repository at its commit', () => {
  const genesis = files['aift-genesis.html'];
  assert.ok(files['chktex.html'].includes('href="https://github.com/AIFreedomTrustFederation/chktex/blob/ddc2666/README"'));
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
  const framing = files['index.html'].replace(/<li[^>]*><a href="[a-z0-9-]+\.html">[\s\S]*?<\/li>/g, '').replace(/<link[^>]+>|<meta[^>]+>|<a [^>]+>|aria-live="[^"]*"/g, '');
  for (const word of ['manifest', 'provenance', 'schema', 'canonical', 'production', 'live', 'launched', 'deployed']) {
    assert.doesNotMatch(framing, new RegExp(`\\b${word}\\b`, 'i'), word);
  }
});
