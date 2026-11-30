// Contract tests for the AIFT Living Spectrum design system.
// Run: node --test tests/living-spectrum.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOKENS, PHASES, spectrumAt, rgbToOklab, contrastRatio, awakeningRank } from '../assets/living-spectrum/spectrum.mjs';
import { generateTree, geometryDigest, createField, TIERS, PHI, DEFAULT_SEED } from '../assets/living-spectrum/tree-engine.mjs';
import { createAwakening, STAGES } from '../assets/living-spectrum/awakening-controller.mjs';
import { buildParity } from '../scripts/generate-living-spectrum-parity.mjs';

const json = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const FIB = new Set([1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233, 377]);

test('spectrum.mjs mirrors tokens.json exactly', () => {
  assert.deepEqual(TOKENS, json('../assets/living-spectrum/tokens.json'));
});

test('phase order: violet between blue and white, cyan transitional, ids match Aetherion SpectralPhase', () => {
  const ids = PHASES.map(p => p.id);
  assert.deepEqual(ids, ['blackshift', 'redshift', 'sacral', 'solar', 'greenshift', 'cyan', 'blueshift', 'indigo', 'violet', 'whiteshift']);
  assert.ok(ids.indexOf('blueshift') < ids.indexOf('violet') && ids.indexOf('violet') < ids.indexOf('whiteshift'));
  assert.equal(PHASES.find(p => p.id === 'cyan').transitional, true);
  // Pigments must equal AIFT-Runtime SpectralPhase.java (PR #31/#37) for shared vocabulary.
  const runtime = { blackshift: '#000000', redshift: '#B00020', sacral: '#D94A00', solar: '#E5B900', greenshift: '#00852C', blueshift: '#0047CC', indigo: '#24118F', violet: '#800080', whiteshift: '#FFFFFF' };
  for (const [id, hex] of Object.entries(runtime)) assert.equal(PHASES.find(p => p.id === id).pigment, hex, id);
});

test('circulation spectrum is continuous (no abrupt stripes) and lands on its landmarks', () => {
  const lab = u => rgbToOklab(spectrumAt(u));
  let worst = 0;
  for (let i = 0; i < 2000; i++) {
    const a = lab(i / 2000), b = lab((i + 1) / 2000);
    worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
  }
  assert.ok(worst < 0.02, `max OKLab step ${worst}`);
  const close = (u, hex) => {
    const want = hex.match(/\w\w/g).map(h => parseInt(h, 16));
    spectrumAt(u).forEach((c, i) => assert.ok(Math.abs(c * 255 - want[i]) <= 1.5, `${u}`));
  };
  close(0, '00C853'); close(0.5, 'F5F8FF'); close(0.235, 'A12BF0'); close(0.11, '2F6BFF');
});

test('text tokens meet WCAG AA contrast on the obsidian surface', () => {
  assert.ok(contrastRatio(TOKENS.surface.ink, TOKENS.surface.obsidian) >= 4.5);
  assert.ok(contrastRatio(TOKENS.surface.inkMuted, TOKENS.surface.obsidian) >= 4.5);
});

test('quality tiers use Fibonacci counts', () => {
  for (const tier of TIERS) for (const [k, v] of Object.entries(TOKENS.quality[tier])) if (v && k !== 'maxDepth') assert.ok(FIB.has(v), `${tier}.${k}=${v}`);
});

test('geometry is deterministic per seed and differs across seeds', () => {
  const a = geometryDigest(generateTree({ seed: 'x', tier: 'calm' }));
  const b = geometryDigest(generateTree({ seed: 'x', tier: 'calm' }));
  const c = geometryDigest(generateTree({ seed: 'y', tier: 'calm' }));
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('parity vectors are current', () => {
  assert.deepEqual(json('../assets/living-spectrum/parity-v1.json'), JSON.parse(JSON.stringify(buildParity())));
});

for (const tier of TIERS) {
  test(`${tier}: field lines are closed, continuous and inside the toroidal envelope`, () => {
    const tree = generateTree({ tier });
    const field = createField();
    for (const loop of tree.loops) {
      assert.ok(loop.closure < 1e-3, `closure ${loop.closure}`);
      const m = loop.meridian;
      const seg = m.map((p, i) => Math.hypot(p[0] - m[(i + 1) % m.length][0], p[1] - m[(i + 1) % m.length][1]));
      const mean = seg.reduce((s, v) => s + v, 0) / seg.length;
      assert.ok(Math.max(...seg) < mean * 1.6, 'uniform sampling including the closing segment');
      for (const [r, y] of m) assert.ok(field.psi(r, y) > -1e-6, 'inside envelope');
    }
  });

  test(`${tier}: branches and roots stay within the circulation envelope`, () => {
    const tree = generateTree({ tier });
    const field = createField();
    let outside = 0, total = 0;
    for (const b of tree.branches) for (const [x, y, z] of b.points) { total++; if (field.psi(Math.hypot(x, z), y) < -0.02 * field.psiMax) outside++; }
    assert.ok(outside / total < 0.01, `${outside}/${total} points outside`);
    assert.ok(tree.branches.some(b => b.kind === 'root') && tree.branches.some(b => b.kind === 'branch'));
  });
}

test('branch width scales by the golden ratio per depth', () => {
  const tree = generateTree({ tier: 'calm' });
  for (const b of tree.branches) assert.ok(Math.abs(b.width - PHI ** -b.depth) < 1e-12);
});

test('trunk axis carries the vertical chakra progression from Blackshift to violet', () => {
  const f = createField();
  const [, ye] = f.eye;
  const below = Array.from({ length: 40 }, (_, i) => f.phaseAt(0.01, f.bottom * 0.98 + (ye - 0.01 - f.bottom * 0.98) * (i / 39)));
  const above = Array.from({ length: 40 }, (_, i) => f.phaseAt(0.01, ye + 0.01 + (f.top * 0.98 - ye - 0.01) * (i / 39)));
  below.forEach((u, i) => { assert.ok(u > 0.75 && u < 1); if (i) assert.ok(u > below[i - 1]); });
  above.forEach((u, i) => { assert.ok(u > 0 && u < 0.25); if (i) assert.ok(u > above[i - 1]); });
  assert.ok(awakeningRank(below[0]) < awakeningRank(above[39]));
});

// ------------------------------------------------------------- Awakening
const PASS = {
  'state.discovered': {}, 'device.compatible': {}, 'storage.ready': {},
  'artifacts.verified': { sha256: 'a'.repeat(64) }, 'runtime.started': {},
  'inference.verified': { model: 'm', generatedTokens: 3 }, 'session.restored': {}, 'apps.initialized': {},
};
const run = (aw, checks) => checks.map(c => aw.apply({ check: c, status: 'passed', detail: PASS[c] }));

test('awakening never advances without events', () => {
  const aw = createAwakening();
  assert.equal(aw.snapshot().reachedIndex, -1);
  assert.equal(aw.snapshot().illumination, 0);
});

test('stages are a strict prefix: a later pass cannot skip an earlier check', () => {
  const aw = createAwakening();
  run(aw, ['state.discovered', 'storage.ready', 'runtime.started']);
  assert.equal(aw.snapshot().reached, 'dormancy');
});

test('HTTP-200-style inference without generated tokens or model identity is rejected', () => {
  const aw = createAwakening();
  assert.equal(aw.apply({ check: 'inference.verified', status: 'passed', detail: { http: 200 } }).reason, 'inference-without-generated-tokens');
  assert.equal(aw.apply({ check: 'inference.verified', status: 'passed', detail: { generatedTokens: 0, model: 'm' } }).reason, 'inference-without-generated-tokens');
  assert.equal(aw.apply({ check: 'inference.verified', status: 'passed', detail: { generatedTokens: 2 } }).reason, 'inference-without-model-identity');
  assert.equal(aw.apply({ check: 'artifacts.verified', status: 'passed', detail: {} }).reason, 'artifact-without-sha256');
});

test('Whiteshift only after every required check passes', () => {
  const aw = createAwakening();
  const all = STAGES.filter(s => s.check).map(s => s.check);
  run(aw, all.slice(0, -1));
  assert.equal(aw.snapshot().complete, false);
  run(aw, all.slice(-1));
  const s = aw.snapshot();
  assert.equal(s.complete, true);
  assert.equal(s.illumination, 1);
  assert.equal(s.label, 'Awakening complete');
});

test('session restore is optional only on first awakening', () => {
  const first = createAwakening({ mode: 'first-awakening' });
  assert.equal(first.apply({ check: 'session.restored', status: 'not-applicable' }).accepted, true);
  const ret = createAwakening({ mode: 'returning' });
  assert.equal(ret.apply({ check: 'session.restored', status: 'not-applicable' }).reason, 'not-optional');
});

test('failure blocks at the affected stage; retry clears it and later checks', () => {
  const aw = createAwakening();
  run(aw, ['state.discovered', 'device.compatible', 'storage.ready']);
  aw.apply({ check: 'artifacts.verified', status: 'failed', detail: { reason: 'digest mismatch' } });
  let s = aw.snapshot();
  assert.equal(s.blocked.stage, 'illumination');
  assert.equal(s.reached, 'formation');
  assert.equal(aw.retry('artifacts.verified').accepted, true);
  s = aw.snapshot();
  assert.equal(s.blocked, null);
  assert.equal(s.checks['artifacts.verified'].status, 'pending');
});

test('download progress is validated and exposed as a real fraction', () => {
  const aw = createAwakening();
  assert.equal(aw.apply({ check: 'artifacts.verified', status: 'running', progress: { received: 5, total: 2 } }).reason, 'invalid-progress');
  aw.apply({ check: 'artifacts.verified', status: 'running', progress: { received: 512, total: 2048 } });
  assert.equal(aw.snapshot().checks['artifacts.verified'].progress.fraction, 0.25);
});

test('cancel stops further progress until retry', () => {
  const aw = createAwakening();
  aw.cancel();
  assert.equal(aw.apply({ check: 'state.discovered', status: 'passed' }).reason, 'cancelled');
  assert.equal(aw.snapshot().label, 'Cancelled');
});

test('stage illumination ranks increase monotonically to 1', () => {
  STAGES.forEach((s, i) => { if (i) assert.ok(s.rank > STAGES[i - 1].rank); });
  assert.equal(STAGES.at(-1).rank, 1);
  assert.equal(DEFAULT_SEED, 'aift-tree-of-emergence');
});


test('batched foliage starts and closes an independent subpath for every ellipse', async () => {
  const { readFile } = await import('node:fs/promises');
  const renderer = await readFile(new URL('../assets/living-spectrum/tree-renderer.mjs', import.meta.url), 'utf8');
  assert.match(renderer, /path\.moveTo\(x \+ r\*1\.65\*Math\.cos\(tilt\), y \+ r\*1\.65\*Math\.sin\(tilt\)\);\s*path\.ellipse\([^;]+\);\s*path\.closePath\(\);/);
});


test('fruit colors follow the local spectrum and outer horizon is white', async () => {
  const { fruitSpectrum } = await import('../assets/living-spectrum/tree-renderer.mjs');
  const { spectrumTable } = await import('../assets/living-spectrum/spectrum.mjs');
  for (const u of [0,.05,.11,.17,.235,.5,.7,.75,.86,.93]) {
    assert.deepEqual(fruitSpectrum(u,true),[255,255,255]);
    assert.deepEqual(fruitSpectrum(u,false),spectrumTable(96)[Math.floor((((u%1)+1)%1)*96)%96]);
  }
});
