// Biozoe on the Federation website: first-level menu link, homepage door,
// canonical landing page, honest status, and the shared design system.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const home = read('index.html');
const page = read('biozoe/index.html');
const APP = 'https://aifreedomtrustfederation.github.io/biozone-harmony-boost/';

test('homepage menu and doors link to Biozoe', () => {
  const nav = home.match(/<nav aria-label="Main">[\s\S]*?<\/nav>/)[0];
  assert.match(nav, /class="nav-biozoe" href="biozoe\/index\.html">Biozoe<\/a>/);
  assert.match(home, /href="biozoe\/index\.html"><strong>Biozoe<\/strong>/);
});

test('landing page is canonical, uses the Federation design system and opens the app', () => {
  assert.match(page, /rel="canonical" href="https:\/\/aifreedomtrust\.com\/biozoe\/"/);
  assert.match(page, /href="\.\.\/assets\/living-spectrum\/federation\.css"/);
  assert.match(page, new RegExp(`class="bz-button" href="${APP.replace(/[.]/g, '\\.')}">Open Biozoe</a>`));
  assert.ok(existsSync(new URL('../assets/biozoe/icon.svg', import.meta.url)));
  assert.match(page, /<body class="bz" data-phase="greenshift">/);
});

test('money is never presented as live', () => {
  assert.match(page, /holds no money, wallets or balances/);
  assert.match(page, /Real coins, wallets and a treasury[\s\S]*?data-status="planned">Planned/);
  assert.match(page, /coin concepts[\s\S]*?Preview · concept only/);
  assert.doesNotMatch(page, /data-status="live">Live<\/span>\s*Research/);
  const liveTags = [...page.matchAll(/data-status="live"/g)].length;
  assert.equal(liveTags, 1, 'Live appears only in the legend that explains the labels');
});

test('install section is honest about the permanent address', () => {
  assert.match(page, /biozoe\.aifreedomtrust\.com/);
  assert.match(page, /it switches on with the permanent address/);
  for (const heading of ['Android, Chrome or Edge', 'iPhone and iPad', 'Mac with Safari']) assert.ok(page.includes(heading), heading);
});

test('every status tag on the page shows its word', () => {
  for (const [, status, word] of page.matchAll(/class="fed-status" data-status="([a-z]+)">([^<]*)</g)) {
    assert.ok(word.trim().length > 0, `${status} tag has no word`);
  }
});
