// Contract tests for The Living Home — Unified Federation UXI (aift.universal.uxi.v1)
// and Living Genome Scene Graph (aift.living-genome.scene-graph.v1).
// Run: node --test tests/living-home-uxi.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { contrastRatio } from '../assets/living-spectrum/spectrum.mjs';
import { generateKeyPairSync } from 'node:crypto';
import { sha256File, signObservatoryReceipt, verifyObservatoryReceipt } from '../scripts/visual-observatory.mjs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const tokens = JSON.parse(read('assets/living-spectrum/tokens.json'));
const spec = JSON.parse(read('assets/living-spectrum/universal-uxi.v1.json'));
const sceneGraph = JSON.parse(read('assets/living-spectrum/living-genome-scene-graph.v1.json'));
const html = read('index.html');
const uxiCss = read('assets/living-spectrum/universal-uxi.css');
const uxiJs = read('assets/living-spectrum/universal-uxi.mjs');

test('Universal UXI v1 spec defines both Darkshift and Lightshift with WCAG AA contrast and genuinely transparent editorial surfaces', () => {
  assert.equal(spec.contract, 'aift.universal.uxi.v1');
  assert.equal(spec.acts.length, 6);
  assert.equal(spec.sixDimensions.length, 6);
  assert.equal(spec.universalModes.modes.length, 3);
  const dark = spec.shifts.modes.dark.tokens;
  const light = spec.shifts.modes.light.tokens;
  assert.equal(dark.surface, 'transparent');
  assert.equal(light.surface, 'transparent');
  assert.ok(contrastRatio(dark.ink, dark.canvas) >= 7, 'Darkshift primary ink contrast');
  assert.ok(contrastRatio(dark.inkMuted, dark.canvas) >= 4.5, 'Darkshift muted ink contrast');
  assert.ok(contrastRatio(dark.accentOn, dark.accent) >= 4.5, 'Darkshift primary action contrast');
  assert.ok(contrastRatio(light.ink, light.canvas) >= 7, 'Lightshift primary ink contrast');
  assert.ok(contrastRatio(light.inkMuted, light.canvas) >= 4.5, 'Lightshift muted ink contrast');
  assert.ok(contrastRatio(light.accentOn, light.accent) >= 4.5, 'Lightshift primary action contrast');
});

test('Six Dimensions reuse canonical assets/living-spectrum/tokens.json phase IDs verbatim', () => {
  const canonicalIds = new Set(tokens.phases.map((p) => p.id));
  for (const dim of spec.sixDimensions) {
    assert.ok(canonicalIds.has(dim.id), `Dimension ${dim.id} must exist in tokens.json`);
    assert.ok(html.includes(`data-spectral-trigger="${dim.id}"`), `Homepage missing dimension trigger ${dim.id}`);
  }
});

test('Living Genome scene-graph contract defines verified nodes, organs, edges, and epistemic boundaries', () => {
  assert.equal(sceneGraph.contract, 'aift.living-genome.scene-graph.v1');
  assert.deepEqual(sceneGraph.organs, ['roots', 'trunk', 'branches', 'leaves', 'blossoms', 'fruits', 'seeds']);
  const nodeIds = new Set(sceneGraph.nodes.map((n) => n.id));
  const validStatuses = new Set(['live', 'preview', 'planned']);
  for (const node of sceneGraph.nodes) {
    assert.ok(validStatuses.has(node.status), `Invalid status for ${node.id}: ${node.status}`);
    assert.ok(sceneGraph.organs.includes(node.organ), `Invalid organ for ${node.id}: ${node.organ}`);
  }
  for (const edge of sceneGraph.edges) {
    assert.ok(nodeIds.has(edge.from), `Unknown edge.from ${edge.from}`);
    assert.ok(nodeIds.has(edge.to), `Unknown edge.to ${edge.to}`);
  }
  assert.match(sceneGraph.epistemicBoundary, /no claim of biological life/i);
});

test('homepage preserves canonical navigation, Darkshift/Lightshift toggle, Three Modes, and Identity return link', () => {
  const nav = html.match(/<nav aria-label="Main">[\s\S]*?<\/nav>/)[0];
  assert.match(nav, /href="vision\/index\.html">Our vision<\/a>/);
  assert.match(nav, /class="nav-biozoe" href="biozoe\/index\.html">Biozoe<\/a>/);
  assert.match(nav, /href="infinitarian-press\/index\.html">Infinitarian Press<\/a>/);
  assert.match(html, /data-uxi-shift-toggle/);
  assert.match(html, /href="login\.html"[\s\S]*data-uxi-identity-link/);
  for (const mode of ['contemplate', 'explore', 'create']) {
    assert.ok(html.includes(`data-uxi-mode-trigger="${mode}"`), `Missing universal mode button ${mode}`);
  }
});

test('homepage implements all Six Acts, preserves all four original Atlas headings, and retains legacy anchor deep links', () => {
  const acts = [...html.matchAll(/<section[^>]+data-living-act="[1-6]"[^>]*>/g)];
  assert.equal(acts.length, 6, 'Homepage must contain exactly 6 living acts');
  for (const heading of [
    'Follow every idea back to its source.',
    'Different branches. Shared roots. One unfolding purpose.',
    'The Federation is organized so that vision can move without losing accountability.',
    'The next chapter is convergence.',
  ]) {
    assert.ok(html.includes(heading), `Preserved canonical heading missing: ${heading}`);
  }
  for (const id of [
    'living-threshold',
    'three-doors',
    'six-dimensions',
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
  assert.ok(html.includes('Install the Web App'));
  assert.ok(html.includes('Open DreamWeaver'));
  assert.doesNotMatch(html, /Download the (App|Game)/, 'Download labels must not imply native binaries that are not published');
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

test('Universal UXI controller is local-first, zero innerHTML, and avoids DOM-text href injection', () => {
  assert.doesNotMatch(uxiJs, /fetch\(/, 'Universal UXI controller must not make network calls');
  assert.doesNotMatch(uxiJs, /innerHTML/, 'Universal UXI controller must never write innerHTML');
  assert.ok(uxiJs.includes('STATIC_PORTAL_TARGETS'), 'Portal URLs must use static compile-time targets');
  assert.ok(uxiJs.includes('aift.uxi.shift'));
  assert.ok(uxiJs.includes('aift.uxi.mode'));
  assert.ok(uxiJs.includes('detectRenderingCapabilities'));
  assert.ok(uxiCss.includes('html[data-shift="light"]'));
  assert.ok(uxiCss.includes('prefers-reduced-motion: reduce'));
  assert.ok(uxiCss.includes('html[data-calm]'));
  assert.ok(existsSync(new URL('docs/UNIVERSAL_UXI_ARCHITECTURE.md', root)));
});

test('Committed observatory evidence verifies with the registered public key and PNG hashes', () => {
  const receipt = JSON.parse(read('validation/living-home-uxi/acceptance-receipt.json'));
  const keyDoc = JSON.parse(read('validation/living-home-uxi/observatory-signing-public-key.json'));
  const publicKeyPem = keyDoc.publicKeyPem.trim();
  const manifest = JSON.parse(read('validation/living-home-uxi/site-manifest.json'));
  assert.equal(keyDoc.keyFingerprintSha256, receipt.signer.keyFingerprintSha256);
  assert.equal(receipt.digitalSignature.publicKeyPem.trim(), publicKeyPem);
  assert.equal(receipt.commitSha, manifest.commitSha);
  assert.equal(receipt.manifestDigest, sha256File('validation/living-home-uxi/site-manifest.json'));
  assert.equal(receipt.passed, true);
  assert.equal(receipt.failureCount, 0);
  assert.equal(receipt.captures.length, 8);
  assert.equal(receipt.signer.keyCustody, 'configured-custodian-key');
  const expectations = {
    expectedCommitSha: receipt.commitSha,
    expectedTargetUrl: receipt.targetUrl,
    expectedManifestDigest: receipt.manifestDigest,
    requirePersistentKey: true,
  };
  assert.equal(verifyObservatoryReceipt(receipt, expectations).ok, true);
  const withRegisteredKey = { ...receipt, digitalSignature: { ...receipt.digitalSignature, publicKeyPem } };
  assert.equal(verifyObservatoryReceipt(withRegisteredKey, expectations).ok, true);
  for (const capture of receipt.captures) {
    const png = `validation/living-home-uxi/after/${capture.id}.png`;
    assert.ok(existsSync(new URL(png, root)), png);
    assert.equal(sha256File(png), capture.sha256, `${png} must match its receipt digest`);
  }
});

test('Visual Observatory uses a persistent Ed25519 signer, binds exact revisions, and rejects tampered receipts', () => {
  const { privateKey } = generateKeyPairSync('ed25519');
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const sample = { schemaVersion: 'test', passed: true, captures: [] };
  const signed = signObservatoryReceipt(sample, privatePem, {
    requirePersistentKey: true,
    commitSha: 'abc123',
    targetUrl: 'https://example.test/',
    manifestDigest: 'deadbeef',
  });
  assert.equal(signed.contentDigest.algorithm, 'SHA-256');
  assert.equal(signed.contentDigest.isDigitalSignature, false);
  assert.equal(signed.digitalSignature.algorithm, 'Ed25519');
  assert.equal(signed.signer.keyCustody, 'configured-custodian-key');
  assert.equal(signed.commitSha, 'abc123');
  assert.equal(signed.targetUrl, 'https://example.test/');
  assert.equal(signed.manifestDigest, 'deadbeef');
  assert.equal(verifyObservatoryReceipt(signed, {
    expectedCommitSha: 'abc123',
    expectedTargetUrl: 'https://example.test/',
    expectedManifestDigest: 'deadbeef',
    requirePersistentKey: true,
  }).ok, true);

  const tampered = { ...signed, passed: false };
  const tamperedCheck = verifyObservatoryReceipt(tampered);
  assert.equal(tamperedCheck.ok, false);
  assert.equal(tamperedCheck.digestValid, false);
  assert.equal(tamperedCheck.signatureValid, false);

  const rebounded = { ...signed, commitSha: 'def456' };
  const reboundCheck = verifyObservatoryReceipt(rebounded, {
    expectedCommitSha: 'abc123',
    requirePersistentKey: true,
  });
  assert.equal(reboundCheck.ok, false);
  assert.equal(reboundCheck.bindingValid, false);

  const savedKey = process.env.AIFT_OBSERVATORY_ED25519_PRIVATE_KEY_PEM;
  delete process.env.AIFT_OBSERVATORY_ED25519_PRIVATE_KEY_PEM;
  try {
    const ephemeral = signObservatoryReceipt(sample);
    assert.equal(ephemeral.signer.keyCustody, 'ephemeral-test-key');
    const ephemeralCheck = verifyObservatoryReceipt(ephemeral, { requirePersistentKey: true });
    assert.equal(ephemeralCheck.ok, false);
    assert.equal(ephemeralCheck.persistentKey, false);
    assert.throws(
      () => signObservatoryReceipt(sample, '', { requirePersistentKey: true }),
      /Persistent Ed25519 signer required/,
    );
  } finally {
    if (savedKey !== undefined) process.env.AIFT_OBSERVATORY_ED25519_PRIVATE_KEY_PEM = savedKey;
  }
});

test('DreamWeaver entrances use the working /dreamweaver route, not the untargeted /#dreamweaver fragment', () => {
  const entrances = html.match(/<a\b[^>]*data-uxi-portal="dreamweaver"[^>]*>/g) || [];
  assert.equal(entrances.length, 2);
  for (const a of entrances) {
    assert.ok(a.includes('href="https://mysterion.aifreedomtrust.com/dreamweaver"'), a);
    assert.ok(a.includes('data-uxi-carry-shift'), a);
  }
  assert.ok(!/#dreamweaver/.test(html));
  assert.match(uxiJs, /dreamweaver: Object\.freeze\(\{\s*origin: 'https:\/\/mysterion\.aifreedomtrust\.com',\s*pathname: '\/dreamweaver',\s*intent: null,\s*hash: '',/);
  const cortex = spec.federationSurfaces?.find?.(s => s.id === 'mysterion-cortex') || JSON.stringify(spec);
  assert.ok(!JSON.stringify(cortex).includes('#dreamweaver'));
  assert.ok(!JSON.stringify(sceneGraph).includes('#dreamweaver'));
});
