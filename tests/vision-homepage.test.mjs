import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const home = read('index.html');
const source = read('data/vision/vision.md');

test('homepage presents only the approved Vision tagline and first paragraph as its Vision excerpt', () => {
  const tagline = source.match(/^\*(Unity Without Erasure\..*)\*$/m)[1];
  const excerpt = source.split('## Why AI Freedom Trust Exists\n\n')[1].split('\n\n')[0];
  const section = home.match(/<section class="section intro" id="umbrella"[\s\S]*?<\/section>/)[0];
  assert.ok(home.includes('<p class="lede">' + tagline + '</p>'));
  assert.ok(section.includes(excerpt));
  assert.match(section, /href="vision\/index.html">Read the full Vision/);
  assert.match(home, /class="begin" href="vision\/index.html"/);
  assert.match(home, /href="library\/founders-covenant.html"/);
  assert.ok(!section.includes('The world is home to countless peoples'));
});

test('Booksmith has a first-level menu link, homepage entry and canonical public landing page', () => {
  const nav = home.match(/<nav aria-label="Main">[\s\S]*?<\/nav>/)[0];
  assert.match(nav, /href="booksmith\/index\.html">Booksmith AI<\/a>/);
  assert.match(home, /href="booksmith\/index\.html"><strong>Booksmith AI<\/strong>/);
  const landing = read('booksmith/index.html');
  assert.match(landing, /rel="canonical" href="https:\/\/aifreedomtrust\.com\/booksmith\/"/);
  assert.match(landing, /href="https:\/\/booksmith\.aifreedomtrust\.com\/">Open Booksmith AI<\/a>/);
  assert.match(landing, /Open · Public Preview/);
  assert.match(landing, /Hosted drafting is open as a public preview/);
  assert.doesNotMatch(landing, /Opening soon|Hosted generative writing is not yet available/);
  assert.match(landing, /AI image generation is not yet available/);
});

test('Mysterion Cortex is directly accessible from the homepage hero and application doors', () => {
  const hero = home.match(/<p class="home-actions">[\s\S]*?<\/p>/)[0];
  const doors = home.match(/<ul class="cards doors">[\s\S]*?<\/ul>/)[0];
  assert.match(hero, /href="https:\/\/mysterion\.aifreedomtrust\.com\/">Open Mysterion Cortex<\/a>/);
  assert.match(doors, /href="https:\/\/mysterion\.aifreedomtrust\.com\/"><strong>Mysterion Cortex<\/strong>/);
  assert.match(home, /href="https:\/\/mysterion\.aifreedomtrust\.com\/" data-fruit="mysterion-cortex"/);
});

test('download entrances precede covenant and Tree and distinguish app and game', () => {
  const nav = home.match(/<nav class="home-downloads"[\s\S]*?<\/nav>/)?.[0];
  assert.ok(nav);
  assert.ok(home.indexOf(nav) < home.indexOf('class="founder-ribbon"'));
  assert.match(nav, /href="https:\/\/mysterion\.aifreedomtrust\.com\/\?install=1"/);
  assert.match(nav, /href="https:\/\/mysterion\.aifreedomtrust\.com\/dreamweaver\?play=1&amp;install=1#awakening-canvas"/);
  assert.match(nav, /Download the App/);
  assert.match(nav, /Download the Game/);
  assert.match(nav, /Native downloads are not yet offered/);
});
