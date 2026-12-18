// Contract tests for The Living Home — Unified Federation UXI (aift.universal.uxi.v1).
// Run: node --test tests/living-home-uxi.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { contrastRatio } from '../assets/living-spectrum/spectrum.mjs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

const spec = JSON.parse(read('assets/living-spectrum/universal-uxi.v1.json'));
const html = read('index.html');
const uxiCss = read('assets/living-spectrum/universal-uxi.css');
const uxiJs = read('assets/living-spectrum/universal-uxi.mjs');

test('Universal UXI v1 spec defines both Darkshift and Lightshift with WCAG AA contrast', () => {
  assert.equal(spec.contract, 'aift.universal.uxi.v1');
  assert.equal(spec.acts.length, 6);
  assert.equal(spec.navigation.destinations.length, 5);

  const dark = spec.shifts.modes.dark.tokens;
  const light = spec.shifts.modes.light.tokens;
  assert.ok(contrastRatio(dark.ink, dark.canvas) >= 7, 'Darkshift primary ink contrast');
  assert.ok(contrastRatio(dark.inkMuted, dark.canvas) >= 4.5, 'Darkshift muted ink contrast');
  assert.ok(contrastRatio(dark.accentOn, dark.accent) >= 4.5, 'Darkshift primary action contrast');
  assert.ok(contrastRatio(light.ink, light.canvas) >= 7, 'Lightshift primary ink contrast');
  assert.ok(contrastRatio(light.inkMuted, light.canvas) >= 4.5, 'Lightshift muted ink contrast');
  assert.ok(contrastRatio(light.accentOn, light.accent) >= 4.5, 'Lightshift primary action contrast');
});

test('homepage implements Five-Destination Navigation, Darkshift/Lightshift toggle, and Federation Identity return link', () => {
  const nav = html.match(/<nav aria-label="Main">[\s\S]*?<\/nav>/)[0];
  const navLinks = [...nav.matchAll(/<a\b[^>]*>/g)];
  assert.equal(navLinks.length, 5, 'Main nav must have exactly 5 destinations');
  assert.match(html, /data-uxi-shift-toggle/);
  assert.match(html, /href="login\.html"[\s\S]*data-uxi-identity-link/);
});

test('homepage implements all Six Acts and preserves legacy anchor deep links', () => {
  const acts = [...html.matchAll(/<section[^>]+data-living-act="[1-6]"[^>]*>/g)];
  assert.equal(acts.length, 6, 'Homepage must contain exactly 6 living acts');
  for (const id of [
    'living-threshold',
    'three-doors',
    'umbrella',
    'living-fruits',
    'fruit-atlas',
    'tree-explorer',
    'living-word',
    'living-roots',
    'downloads',
    'projects',
    'structure',
    'status',
    'roadmap',
    'docs-title',
    'living-universe-journey',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Preserved anchor id="${id}" missing`);
  }
});

test('Act I presents the Living Threshold statement and honest app/game availability', () => {
  assert.ok(html.includes('The Internet of Living Relationships'));
  assert.ok(html.includes('Where intelligence extends our reach, life remains sovereign, and humanity remains the author.'));
  assert.ok(html.includes('Download the App'));
  assert.ok(html.includes('Download the Game'));
  assert.match(html, /Native desktop and Android binaries are in development and not yet published/);
  assert.match(html, /The whole exists in every part as structure, not as surveillance\./);
});

test('Act V integrates Booksmith six-stage workflow, reading controls, and Source Provenance Drawer', () => {
  assert.ok(html.includes('Import → Develop → Illustrate → Design → Review → Publish'));
  assert.ok(html.includes('AI image generation is not yet available on the hosted portal'));
  assert.match(html, /data-uxi-reading-scale/);
  assert.match(html, /data-uxi-contemplative/);
  assert.match(html, /id="uxi-provenance-drawer"/);
  assert.match(html, /data-provenance-open="second-genesis"/);
  assert.match(html, /data-provenance-open="flight-paper"/);
});

test('Universal UXI controller is local-first with zero external network fetches and graceful reduced-motion/WebGL detection', () => {
  assert.doesNotMatch(uxiJs, /fetch\(/, 'Universal UXI controller must not make network calls');
  assert.ok(uxiJs.includes('aift.uxi.shift'));
  assert.ok(uxiJs.includes('detectRenderingCapabilities'));
  assert.ok(uxiCss.includes('html[data-shift="light"]'));
  assert.ok(uxiCss.includes('prefers-reduced-motion: reduce'));
  assert.ok(uxiCss.includes('html[data-calm]'));
  assert.ok(existsSync(new URL('docs/UNIVERSAL_UXI_ARCHITECTURE.md', root)));
});
