import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PAGES, apply } from '../scripts/site-bar.mjs';
import { MENU } from '../scripts/site-shell.mjs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('every older root page carries the current shared site bar', () => {
  const listed = new Set(PAGES.map(([f]) => f));
  // login.html is a deliberately isolated public authentication entry, not an older World page.
  const preserved = new Set(['index.html', 'pages.html', 'living-universe-full.html', 'login.html']);
  for (const f of readdirSync(new URL('../', import.meta.url)).filter(f => f.endsWith('.html')))
    if (!preserved.has(f)) assert.ok(listed.has(f), `${f} has no site bar entry`);
  for (const [file, tag, text] of PAGES) {
    const html = read(file);
    assert.equal(apply(html, file, tag, text), html, `${file} site bar is stale`);
    const bar = html.slice(html.indexOf('<!-- aift:site-bar -->'), html.indexOf('<!-- /aift:site-bar -->'));
    assert.ok(html.indexOf('<!-- aift:site-bar -->') > html.search(/<body[^>]*>/), `${file}: bar is inside body`);
    const depth = file.includes('/') ? '../' : '';
    for (const [label, path] of MENU) assert.ok(bar.includes(`href="${depth}${path}">${label}</a>`), `${file}: menu item ${label}`);
    assert.match(bar, /class="aift-bar__note"/);
  }
});

test('the byte-preserved Living Universe release is left untouched', () => {
  assert.doesNotMatch(read('living-universe-full.html'), /aift:site-bar/);
});

test('pages.html lists every older page and is current', async () => {
  const { render } = await import('../scripts/build-pages-map.mjs');
  const html = read('pages.html');
  assert.equal(render(), html, 'run node scripts/build-pages-map.mjs');
  for (const [file] of PAGES) assert.ok(html.includes(`href="${file}"`), file);
  assert.ok(html.includes('href="living-universe-full.html"'));
  assert.match(html, /<h1>Every page on this site<\/h1>/);
});

test('Federation Identity entry is isolated and provides only approved navigation', () => {
  const html = read('login.html');
  assert.ok(!PAGES.some(([file]) => file === 'login.html'));
  assert.doesNotMatch(html, /<script\b|<form\b|<input\b|<iframe\b|\son[a-z]+\s*=|assets\/world\/|aift:site-bar/i);
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/aifreedomtrust\.com\/login">/);
  // Credentials are entered only on the account service (the gateway), never on this static page.
  assert.match(html, /<a[^>]*href="https:\/\/booksmith\.aifreedomtrust\.com\/login">Sign in<\/a>/);
  assert.match(html, /<a[^>]*href="https:\/\/booksmith\.aifreedomtrust\.com\/#create">Create an account<\/a>/);
  assert.match(html, /<a[^>]*href="https:\/\/booksmith\.aifreedomtrust\.com\/login#recover">Recover your account<\/a>/);
  assert.match(html, /<a[^>]*href="index\.html">Continue as a guest<\/a>/);
  assert.match(html, /<a[^>]*href="index\.html">Federation home<\/a>/);
  const approved = new Set(['#main', 'index.html', 'docs/security-and-privacy.md',
    'https://aifreedomtrust.com/login', 'https://booksmith.aifreedomtrust.com/login',
    'https://booksmith.aifreedomtrust.com/#create', 'https://booksmith.aifreedomtrust.com/login#recover',
    'assets/living-spectrum/icon.svg', 'login.css']);
  for (const [, destination] of html.matchAll(/\b(?:href|src)="([^"]+)"/gi)) assert.ok(approved.has(destination), destination);
  assert.match(read('pages.html'), /href="login\.html"/);
  assert.match(read('sitemap.xml'), /<loc>https:\/\/aifreedomtrust\.com\/login<\/loc>/);
});
