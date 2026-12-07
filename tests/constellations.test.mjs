// constellations.html: groups, routes and caveats kept through the 2026-12-01 redesign.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';

const html=readFileSync(new URL('../constellations.html',import.meta.url),'utf8');
const data=JSON.parse(html.match(/const data=(\{.*?\]\}\]\})/s)[1]);
const desc=JSON.parse(html.match(/desc=(\{[^}]*\})/)[1]);

test('six groups keep their hash routes (the homepage fruit ids)',()=>{
  assert.deepEqual(data.fruits.map(f=>f.id),['umbrella','tree-explorer','projects','structure','roadmap','docs-title']);
});

test('every project has a description and an existing /works/ page',()=>{
  for(const r of new Set(data.fruits.flatMap(f=>f.repos))){
    assert.ok(desc[r],r);
    const page='works/'+r.toLowerCase().replace(/[._]/g,'-')+'.html';
    assert.ok(existsSync(new URL('../'+page,import.meta.url)),page);
  }
  assert.match(html,/const works=r=>'works\/'\+r\.toLowerCase\(\)\.replace\(\/\[\._\]\/g,'-'\)\+'\.html'/);
});

test('Tree counts come from the copy kept on this site, not a live fetch',()=>{
  const graph=data.fruits.find(f=>f.graph).graph;
  assert.ok(existsSync(new URL('../'+graph,import.meta.url)),graph);
  assert.doesNotMatch(html,/raw\.githubusercontent\.com/);
});

test('the lines are described as listing only, not integration or Tree connections',()=>{
  assert.match(html,/A line only shows that the Federation lists a project in that group\. It is not a checked link between running systems\./);
  assert.match(html,/It is not one of the connections of the Tree of Emergence/);
});

test('accessible tabs, keyboard stars and the shared site bar',()=>{
  assert.match(html,/role="tablist"/);
  assert.match(html,/role="tabpanel"/);
  assert.match(html,/ArrowRight/);
  assert.match(html,/e\.key==='Enter'\|\|e\.key===' '/);
  assert.match(html,/<!-- aift:site-bar -->/);
  assert.match(html,/class="skip" href="#main"/);
});
