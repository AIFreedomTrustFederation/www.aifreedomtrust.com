// Generated Library pages (/library/) show complete original writings, honestly framed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { build, DOCS, markdown } from '../scripts/build-library-pages.mjs';

const files = build();
const onDisk = readdirSync(new URL('../library/', import.meta.url)).filter(f => f.endsWith('.html'));

test('one page per listed writing plus the hub, and library/ is current', () => {
  assert.equal(Object.keys(files).length, DOCS.length + 1);
  assert.deepEqual(onDisk.sort(), Object.keys(files).sort());
  for (const [name, html] of Object.entries(files)) assert.equal(readFileSync(new URL(`../library/${name}`, import.meta.url), 'utf8'), html, name);
});

test('every vendored source exists and every word of its prose reaches the page', () => {
  for (const d of DOCS.filter(d => d.path)) {
    const src = new URL(`../data/library/sources/${d.path}`, import.meta.url);
    assert.ok(existsSync(src), d.path);
    const page = files[`${d.slug}.html`].replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');
    const words = readFileSync(src, 'utf8').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\]\([^)]*\)/g, ' ').replace(/<https?:[^>]+>/g, ' ').replace(/[`*_#>|\[\]()!-]/g, ' ').split(/\s+/).filter(w => /^[A-Za-z]{6,}$/.test(w));
    const pageWords = new Set(page.split(/[^A-Za-z]+/));
    const missing = [...new Set(words)].filter(w => !pageWords.has(w));
    assert.ok(missing.length <= 2, `${d.slug} missing ${missing.slice(0, 8).join(', ')}`);
  }
});

test('research pages state their limits; status lines are shown verbatim', () => {
  for (const d of DOCS) {
    const html = files[`${d.slug}.html`];
    if (d.group === 'research') {
      for (const l of ['No causal proof is claimed.', 'No formal peer review is claimed.', 'No independent replication is claimed.']) assert.ok(html.includes(l), `${d.slug}: ${l}`);
    }
    if (d.path) {
      const status = readFileSync(new URL(`../data/library/sources/${d.path}`, import.meta.url), 'utf8').match(/^\s*(?:\*\*)?Status:?(?:\*\*)?:?\s*(.+)$/mi)?.[1]?.replace(/[*_`]/g, '').trim();
      if (status) assert.ok(html.includes(status.replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')), `${d.slug} status`);
    }
    assert.doesNotMatch(html, /undefined|\[object Object\]/, d.slug);
  }
});

test('markdown renderer escapes raw HTML and rewrites links safely', () => {
  const { html } = markdown('<script>alert(1)</script>\n\n[x](javascript:alert(1)) [y](ECONOMY.md) `<b>`', 'README.md');
  assert.doesNotMatch(html, /<script|href="javascript:/i);
  assert.match(html, /href="economy.html"/);
  assert.match(html, /<code>&lt;b&gt;<\/code>/);
});
