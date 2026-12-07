import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('root-lineage.html', 'utf8');

test('root lineage keeps the shared catalog, modules and their load order', () => {
  const order = ['lineage-data.js', 'evidence-expeditions.js', 'knowledge-observatory.js', 'evidence-journey-board.js', 'root-lineage-guide.js']
    .map(src => html.indexOf(`src="${src}"`));
  assert.ok(order.every(i => i > 0), 'every script is loaded');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'scripts load in order');
  assert.doesNotThrow(() => new vm.Script(fs.readFileSync('root-lineage-guide.js', 'utf8')));
});

test('root lineage has one site header and an on-this-page guide with real targets', () => {
  assert.doesNotMatch(html, /<header[\s>]/, 'the site bar is the only header');
  assert.match(html, /<meta name="description" content="[^"]+">/);
  for (const id of ['explorer', 'quest-title', 'evidence-policy', 'readiness-title', 'tools-title'])
    assert.match(html, new RegExp(`id="${id}"`), id);
  for (const sel of ['.aift-quest-world', '.knowledge-observatory', '.aift-journey-board'])
    assert.ok(html.includes(`data-tool="${sel}"`), sel);
});

test('root lineage keeps every evidence caveat', () => {
  for (const words of [/not a live monitor of builds \(CI\) or deployments/, /does not prove that one system depends on another while running/,
    /A missing fruit is an honest gap in the evidence, not a failing score/, /not live build or deployment statuses/,
    /No points or achievements are given automatically/, /a repository is always a root, never a product/, /Outcomes that are not verified are left out/])
    assert.match(html, words);
  for (const id of ['scene', 'search', 'reset', 'back', 'stages', 'name', 'crumbs', 'description', 'evidence', 'lineage-flow', 'minimap', 'items', 'quest-grid', 'readiness'])
    assert.match(html, new RegExp(`id="${id}"`), id);
});
