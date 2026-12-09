// The Vision page (/vision/): generated from data/vision/vision.md (founder-approved
// copy, #82 comment 7447883815) and carrying every word of it, in order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { build, source, sections } from '../scripts/build-vision-pages.mjs';
import { MENU } from '../scripts/site-shell.mjs';

const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('vision/index.html', root), 'utf8');

const words = s => s
  .replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .split(/\s+/).filter(Boolean);

test('vision/ is current and has only the one page', () => {
  const files = build();
  assert.deepEqual(readdirSync(new URL('vision/', root)).filter(f => f.endsWith('.html')), Object.keys(files));
  assert.equal(html, files['index.html']);
});

test('every word of the source appears on the page, in order', () => {
  const src = words(source().replace(/^#{1,3} /gm, '').replace(/^- /gm, '').replace(/^---$/gm, '').replace(/\*/g, ''));
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'))
    .replace(/<nav class="vision-contents"[\s\S]*?<\/nav>/, '')
    .replace(/<section class="part also"[\s\S]*?<\/section>/, '')
    .replace(/<\/?(strong|em)>/g, '')
    .replace(/<[^>]+>/g, ' ');
  const page = words(main);
  assert.deepEqual(page, src);
});

test('one section per chapter, each in the contents list, plus the closing', () => {
  const { parts, closing } = sections(source());
  assert.ok(parts.length >= 15, `only ${parts.length} chapters`);
  for (const p of parts) assert.ok(html.includes(`>${p.title.replace(/'/g, '&#39;')}</h2>`), p.title);
  assert.equal((html.match(/<section class="vision-part"/g) || []).length, parts.length);
  assert.equal((html.match(/<nav class="vision-contents"[\s\S]*?<\/nav>/)[0].match(/<li>/g) || []).length, parts.length);
  assert.ok(closing && closing.body.length > 0);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'duplicate id');
});

test('uses the shared site menu, with Our vision current', () => {
  const nav = html.match(/<nav aria-label="Main">([\s\S]*?)<\/nav>/)[1];
  const labels = [...nav.matchAll(/>([^<]+)<\/a>/g)].map(m => m[1]);
  assert.deepEqual(labels, MENU.map(([l]) => l));
  assert.match(nav, /aria-current="page">Our vision</);
});

test('two-column contents leave room for the second column\'s numbers', () => {
  // List markers sit outside each item; in the second column they fall in the column gap,
  // so the gap must include the list's marker indent or long titles run into the numbers.
  const css = readFileSync(new URL('vision/vision.css', root), 'utf8');
  const ol = css.match(/\.vision-contents ol\{([^}]*)\}/)[1];
  const indent = ol.match(/padding-left:([\d.]+em)/)[1];
  assert.match(ol, new RegExp(`column-gap:calc\\(${indent.replace('.', '\\.')} \\+ \\d+px\\)`));
});
