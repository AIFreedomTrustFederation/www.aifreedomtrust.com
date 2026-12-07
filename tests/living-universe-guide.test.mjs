// "On this page" guide on living-universe.html: every link targets an existing id,
// and each link's text is that section's own heading, word for word.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
const html = readFileSync(new URL('../living-universe.html', import.meta.url), 'utf8');

test('guide is present once, before the map toolbar, with its stylesheet', () => {
  assert.equal(html.split('class="lu-guide"').length - 1, 1);
  assert.ok(html.indexOf('class="lu-guide"') < html.indexOf('<div class="toolbar">'));
  assert.match(html, /<link rel="stylesheet" href="living-universe-guide\.css">/);
});

test('every guide link points at an existing id and uses that section heading verbatim', () => {
  const navStart = html.indexOf('class="lu-guide"');
  const navEnd = html.indexOf('</nav>', navStart);
  const nav = html.slice(navStart, navEnd);
  const rest = html.slice(0, navStart) + html.slice(navEnd);
  const scripts = readdirSync(new URL('..', import.meta.url)).filter(f => /\.(m?js)$/.test(f))
    .map(f => readFileSync(new URL('../' + f, import.meta.url), 'utf8')).join('\n');
  const links = [...nav.matchAll(/<a href="#([^"]+)">([^<]+)<\/a>/g)];
  assert.equal(links.length, 17);
  for (const [, id, text] of links) {
    assert.equal(rest.split(`id="${id}"`).length - 1, 1, `id ${id} exists once`);
    // Heading written in the page itself, or by the module that renders the section.
    assert.ok(rest.includes(`>${text}</h`) || scripts.includes(`>${text}</h`) || scripts.includes(`'${text}'`), `heading text for #${id}`);
  }
});
