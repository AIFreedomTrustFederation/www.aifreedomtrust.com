// Contract tests for the AIFT Federation design system (aift.federation.design-system.v1).
// Run: node --test tests/federation-design-system.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrastRatio } from '../assets/living-spectrum/spectrum.mjs';
import { buildDesignSystem, renderAll } from '../scripts/generate-federation-design-system.mjs';
import { FEDERATION, phaseFor } from '../assets/living-spectrum/federation.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const system = buildDesignSystem();
const surface = system.tokens.surface;

test('generated web, JavaScript and Android outputs match their sources (no drift)', () => {
  for (const [path, expected] of Object.entries(renderAll())) {
    assert.equal(read(path), expected, `${path} is stale: run node scripts/generate-federation-design-system.mjs`);
  }
});

test('the eight Living Spectrum phases, in order, crown last', () => {
  assert.deepEqual(system.phases.map((p) => p.name), [
    'Blackshift', 'Redshift', 'Orangeshift', 'Yellowshift', 'Greenshift', 'Blueshift', 'Purpleshift', 'Whiteshift',
  ]);
});

test('every phase takes its colour from tokens.json rather than redefining it', () => {
  const ids = new Set(system.tokens.phases.map((p) => p.id));
  for (const p of system.fed.phases) {
    assert.ok(ids.has(p.spectrum), `${p.key} → ${p.spectrum}`);
    assert.equal(JSON.stringify(p).match(/#[0-9A-Fa-f]{6}/), null, `${p.key} must not carry its own colour`);
  }
});

test('Blackshift is the identity entrance and Yellowshift the communications experience', () => {
  assert.equal(phaseFor('identity').name, 'Blackshift');
  assert.equal(phaseFor('communications').name, 'Yellowshift');
  assert.equal(new Set(system.phases.map((p) => p.experience)).size, 8, 'each experience lives in exactly one phase');
});

test('text on every phase colour, and phase accents as text, meet WCAG AA', () => {
  for (const p of system.phases) {
    assert.ok(contrastRatio(p.on, p.fill) >= 4.5, `${p.name} label text ${contrastRatio(p.on, p.fill).toFixed(2)}`);
    assert.ok(contrastRatio(p.onDark, surface.night) >= 4.5, `${p.name} on dark`);
    assert.ok(contrastRatio(p.onLight, '#FFFFFF') >= 4.5, `${p.name} on light`);
  }
  assert.ok(contrastRatio(surface.ink, surface.night) >= 7, 'body text on the Federation night surface');
});

test('Live, Preview and Planned always show their word and read on dark and light surfaces', () => {
  assert.deepEqual(system.statuses.map((s) => s.label), ['Live', 'Preview', 'Planned']);
  for (const s of system.statuses) {
    assert.ok(contrastRatio(s.onDark, surface.night) >= 4.5, `${s.label} on dark`);
    assert.ok(contrastRatio(s.onLight, '#FFFFFF') >= 4.5, `${s.label} on light`);
  }
  const css = read('assets/living-spectrum/federation.css');
  for (const key of ['live', 'preview', 'planned']) assert.match(css, new RegExp(`\\.fed-status\\[data-status="${key}"\\]`));
  assert.match(css, /data-status="planned"\] \{[^}]*border-style: dashed/, 'planned differs by outline as well as colour');
});

test('calm mode and reduced motion stop all phase motion', () => {
  const css = read('assets/living-spectrum/federation.css');
  assert.match(css, /html\[data-calm\] \{[^}]*--fed-dur-3: 0\.001ms/);
  assert.match(css, /html\[data-calm\] \.fed-phase-shift \{ transition: none; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.fed-phase-shift \{ transition: none; \}/);
});

test('Android resources carry the same colours as the web tokens', () => {
  const xml = read('assets/living-spectrum/android/values/federation_colors.xml');
  for (const p of system.phases) {
    assert.match(xml, new RegExp(`<color name="fed_${p.key}">#FF${p.color.slice(1)}</color>`));
  }
  assert.equal(FEDERATION.contract, 'aift.federation.design-system.v1');
});
