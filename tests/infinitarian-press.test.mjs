// Infinitarian Press public pages: canonical routes, honest brand status,
// real destinations for every catalogue entry, and a shared design system.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const press = read('infinitarian-press/index.html');
const identity = read('infinitarian-press/identity.html');

test('press home: canonical route, motto, proposed-name notice, homepage link', () => {
  assert.match(press, /rel="canonical" href="https:\/\/aifreedomtrust\.com\/infinitarian-press\/"/);
  assert.match(press, /Infinite imagination\. Living knowledge\./);
  assert.match(press, /proposed name pending trademark and business-name clearance; no registration or exclusive rights are claimed/);
  const nav = read('index.html').match(/<nav aria-label="Main">[\s\S]*?<\/nav>/)[0];
  assert.match(nav, /href="infinitarian-press\/index\.html">Infinitarian Press<\/a>/);
});

test('catalogue entries link to real library pages and carry a status', () => {
  const entries = [...press.matchAll(/<a class="ip-book-link" href="\.\.\/(library\/[a-z0-9-]+\.html)"[\s\S]*?<span class="ip-chip" data-status="([a-z]+)">/g)];
  assert.ok(entries.length >= 6);
  for (const [, href, status] of entries) {
    assert.ok(existsSync(new URL('../' + href, import.meta.url)), href);
    assert.ok(['published', 'review'].includes(status), status);
  }
});

test('unpublished collections expose no manuscript content and say where they stand', () => {
  const section = press.match(/<section[^>]+id="collections"[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(section, /href=/);
  for (const name of ['Mysterion: The Living Universe', 'DreamWeaver']) assert.ok(section.includes(name));
  assert.match(section, /data-status="review">Review edition/);
  assert.match(section, /data-status="forthcoming">Forthcoming/);
});

test('publishing with the press is voluntary and no terms are invented', () => {
  assert.match(press, /never a condition of using Booksmith AI/);
  assert.match(press, /Submissions are not open yet/);
});

test('identity page and design system share one stylesheet and both appearances', () => {
  for (const page of [press, identity]) {
    assert.match(page, /href="\.\.\/assets\/infinitarian\/press\.css"/);
    assert.match(page, /data-appearance-toggle/);
  }
  const css = read('assets/infinitarian/press.css');
  assert.match(css, /prefers-color-scheme: light/);
  assert.match(css, /\[data-appearance="paper"\]/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(identity, /sample cover templates with invented sample titles, not real books/);
  for (const svg of ['emblem.svg', 'emblem-mono.svg']) assert.match(read('assets/infinitarian/' + svg), /<title id="t">Infinitarian Press emblem/);
});

test('booksmith page: one design system, honest public preview status and clear limitations', () => {
  const page = read('booksmith/index.html');
  assert.match(page, /href="\.\.\/assets\/infinitarian\/press\.css"/);
  assert.match(page, /data-status="preview">Open · Public Preview/);
  assert.doesNotMatch(page, /Opening soon|Ready at launch/);
  assert.match(page, /Hosted drafting is open as a public preview/);
  assert.match(page, /Full publication-quality acceptance/);
  const table = page.match(/<table class="bs-status">[\s\S]*?<\/table>/)[0];
  const statuses = [...table.matchAll(/data-status="([a-z]+)"/g)].map((m) => m[1]);
  assert.ok(statuses.length >= 10);
  assert.ok(statuses.every((s) => s === 'preview' || s === 'planned'), 'preview and planned status remain distinct');
  assert.match(table, /AI illustration generation<\/th><td><span class="ip-chip" data-status="planned">/);
  assert.match(page, /An example of how drafting works/);
  for (const href of page.matchAll(/href="\.\.\/([a-z-]+\/[a-z0-9-]+\.html)/g)) assert.ok(existsSync(new URL('../' + href[1], import.meta.url)), href[1]);
});
