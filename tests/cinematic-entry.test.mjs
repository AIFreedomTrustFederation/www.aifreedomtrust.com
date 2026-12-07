import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const index=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const css=readFileSync(new URL('../cinematic-entry.css',import.meta.url),'utf8');
const world=readFileSync(new URL('../cinematic-world.html',import.meta.url),'utf8');
test('homepage opens with a plain-language hero before any interactive experience',()=>{
 const main=index.indexOf('<main id="main">');
 const hero=index.indexOf('<section class="home-hero"');
 assert.ok(main>0&&hero>main);
 for(const later of ['id="umbrella"','id="fruit-atlas"','id="living-universe-journey"','href="cinematic-world.html"'])assert.ok(hero<index.indexOf(later),later);
 assert.match(index.slice(hero,hero+1500),/<h1 id="hero-title">AI Freedom Trust Federation<\/h1>/);
 assert.doesNotMatch(index,/<iframe/,'no heavy embeds on the homepage');
 assert.match(index,/href="#umbrella"/);
});
test('cinematic embed keeps source-backed runtime and preserves original content',()=>{
 assert.match(world,/src="lineage-data.js"/);
 assert.match(world,/src="cinematic-source-projection.js"/);
 assert.match(index,/id="fruit-atlas"/);
 assert.match(index,/id="living-universe-journey"/);
});
test('mobile, reduced motion and keyboard access are supported',()=>{
 assert.match(css,/100dvh/);
 assert.match(css,/max-width:600px/);
 assert.match(css,/prefers-reduced-motion:reduce/);
 assert.match(css,/:focus-visible/);
});
