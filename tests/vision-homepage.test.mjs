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
