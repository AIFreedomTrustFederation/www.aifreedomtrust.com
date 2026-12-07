// The shared site search index (data/search-index.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { build, OUT, SECTIONS, unescape } from '../scripts/build-search-index.mjs';

const root = new URL('../', import.meta.url);
const index = JSON.parse(build());

test('data/search-index.json is current', () => {
  assert.equal(readFileSync(new URL(OUT, root), 'utf8'), build());
});

test('every generated page is indexed exactly once, and every url exists', () => {
  const expected = SECTIONS.flatMap(([dir]) => readdirSync(new URL(`${dir}/`, root)).filter(f => f.endsWith('.html'))
    .map(f => (f === 'index.html' ? `${dir}/` : `${dir}/${f}`)));
  const urls = index.pages.map(p => p.url);
  assert.equal(new Set(urls).size, urls.length, 'no duplicate urls');
  assert.deepEqual([...urls].sort(), [...expected].sort());
  assert.equal(index.count, urls.length);
  for (const u of urls) assert.ok(existsSync(new URL(u.endsWith('/') ? `${u}index.html` : u, root)), u);
});

test('entries carry exactly title, section, summary and url, all non-empty', () => {
  const names = new Set(SECTIONS.map(([, s]) => s));
  for (const p of index.pages) {
    assert.deepEqual(Object.keys(p), ['title', 'section', 'summary', 'url'], p.url);
    for (const k of Object.keys(p)) assert.ok(p[k].trim(), `${p.url} ${k}`);
    assert.ok(names.has(p.section), p.url);
    assert.ok(!/&(amp|lt|gt|quot|#39);/.test(p.title + p.summary), `${p.url} has no leftover entities`);
  }
});

test('titles and summaries are the page’s own words', () => {
  for (const p of index.pages) {
    const html = readFileSync(new URL(p.url.endsWith('/') ? `${p.url}index.html` : p.url, root), 'utf8');
    assert.equal(p.summary, unescape(html.match(/<meta name="description" content="([^"]*)"/)[1]), p.url);
    assert.ok(unescape(html.match(/<title>([^<]*)<\/title>/)[1]).startsWith(p.title), p.url);
  }
});
