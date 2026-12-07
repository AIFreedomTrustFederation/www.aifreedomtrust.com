// AIFT Living Spectrum — Tree of Emergence geometry engine.
// Contract: aift.living-spectrum.geometry.v1 (see docs/living-spectrum/README.md).
//
// The tree is generated *from* one axisymmetric toroidal stream function, so the
// torus is the tree rather than a ring drawn behind it:
//   * field lines are the level sets of psi(r, y) — nested tori whose inner legs
//     bundle into the trunk and whose outer legs form the returning envelope;
//   * branches grow along the poloidal flow, so they rise, arc outward over the
//     canopy and curve back down as returning field lines;
//   * roots grow along the reversed flow, so they descend, spread and curl back
//     up into the outer return path;
//   * leaves follow Fibonacci phyllotaxis; seeds form a Vogel spiral on the
//     Greenshift equilibrium plane; fruits are self-similar miniature tori.
// Pure and deterministic for a given (seed, tier, field). No DOM, no I/O.
// The toroidal cosmology is an artistic framework, not a physical claim.

import { TOKENS } from './spectrum.mjs';

export const CONTRACT = 'aift.living-spectrum.geometry.v1';
export const PHI = (1 + Math.sqrt(5)) / 2;
export const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
export const DEFAULT_SEED = 'aift-tree-of-emergence';
export const TIERS = Object.freeze(['calm', 'standard', 'cinematic']);

const TIER_EXTRA = Object.freeze({
  calm: { loopPoints: 144, leafEvery: 4, branchStep: 0.03 },
  standard: { loopPoints: 233, leafEvery: 3, branchStep: 0.022 },
  cinematic: { loopPoints: 233, leafEvery: 2, branchStep: 0.018 },
});

export const DEFAULT_FIELD = Object.freeze({
  canopyWidth: 1.0,
  canopyHeight: 1.42,
  rootWidth: 0.8,
  rootDepth: 0.66,
  blend: 0.14,
  twist: 0.22,
});

// ---------------------------------------------------------------- randomness
export function hashSeed(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const frac = x => x - Math.floor(x);

// --------------------------------------------------------------------- field
export function createField(params = {}) {
  const f = { ...DEFAULT_FIELD, ...params };
  const sig = y => 1 / (1 + Math.exp(-y / f.blend));
  const A = y => f.rootWidth + (f.canopyWidth - f.rootWidth) * sig(y);
  const B = y => f.rootDepth + (f.canopyHeight - f.rootDepth) * sig(y);
  const psi = (r, y) => {
    const a = A(y), b = B(y);
    return r * r * (1 - (r * r) / (a * a) - (y * y) / (b * b));
  };
  const H = 1e-4;
  const grad = (r, y) => {
    const r0 = Math.max(r - H, 0);
    return [(psi(r + H, y) - psi(r0, y)) / (r + H - r0), (psi(r, y + H) - psi(r, y - H)) / (2 * H)];
  };
  /** Poloidal velocity (Stokes stream function): up the axis, out over the top, down the outside. */
  const velocity = (r, y) => {
    const [dr, dy] = grad(r, y);
    const rr = Math.max(r, 1e-3);
    return [-dy / rr, dr / rr];
  };

  // Eye of the circulation (maximum of psi), found by a deterministic grid + refinement.
  let eye = [0.5, 0], best = -Infinity;
  for (let i = 1; i < 200; i++) {
    for (let j = -100; j <= 100; j++) {
      const r = (i / 200) * f.canopyWidth, y = (j / 100) * 0.4;
      const v = psi(r, y);
      if (v > best) { best = v; eye = [r, y]; }
    }
  }
  let step = 0.004;
  for (let k = 0; k < 40; k++) {
    let moved = false;
    for (const [dr, dy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
      const v = psi(eye[0] + dr, eye[1] + dy);
      if (v > best) { best = v; eye = [eye[0] + dr, eye[1] + dy]; moved = true; }
    }
    if (!moved) step /= 2;
  }
  const [re, ye] = eye;
  const outerR = (() => { let lo = re, hi = 2 * f.canopyWidth; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; psi(m, ye) > 0 ? (lo = m) : (hi = m); } return lo; })();
  const top = f.canopyHeight, bottom = -f.rootDepth;

  /**
   * Circulation phase u in [0,1) of a meridional point. Landmarks:
   * 0 = Greenshift at the trunk axis level of the eye, 0.25 = crown (axis top),
   * 0.5 = Whiteshift seam at the outer equator, 0.75 = Blackshift root tip.
   * Piecewise-linear in a normalised angle about the eye, so the trunk carries
   * the full vertical chakra progression and every field line is continuous.
   */
  const phaseAt = (r, y) => {
    const x = (r - re) / (r < re ? re : outerR - re);
    const z = (y - ye) / (y >= ye ? top - ye : ye - bottom);
    const a = (Math.atan2(z, x) * 180) / Math.PI;
    if (a >= 135) return ((180 - a) / 45) * 0.25;
    if (a >= 0) return 0.25 + ((135 - a) / 135) * 0.25;
    if (a >= -135) return 0.5 + (-a / 135) * 0.25;
    return Math.min(0.999999, 0.75 + ((-135 - a) / 45) * 0.25);
  };

  return Object.freeze({ params: Object.freeze(f), A, B, psi, grad, velocity, phaseAt, eye: Object.freeze([re, ye]), psiMax: best, outerR, top, bottom });
}

// ------------------------------------------------------------------- helpers
const norm3 = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const add3 = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const meridional = p => [Math.hypot(p[0], p[2]), p[1], Math.atan2(p[2], p[0])];

function flow3D(field, p, sign) {
  const [r, y, th] = meridional(p);
  const [vr, vy] = field.velocity(r, y);
  const l = Math.hypot(vr, vy) || 1;
  const tw = field.params.twist / (r + 0.18);
  const c = Math.cos(th), s = Math.sin(th);
  return norm3([sign * (vr / l) * c - tw * s, sign * (vy / l), sign * (vr / l) * s + tw * c]);
}

function inward3D(field, p) {
  const [r, y, th] = meridional(p);
  const [gr, gy] = field.grad(r, y);
  return norm3([gr * Math.cos(th), gy, gr * Math.sin(th)]);
}

// ---------------------------------------------------------------- field lines
function traceLoop(field, c, points) {
  const [re, ye] = field.eye;
  let lo = 0, hi = re;
  for (let i = 0; i < 64; i++) { const m = (lo + hi) / 2; field.psi(m, ye) < c ? (lo = m) : (hi = m); }
  const start = [(lo + hi) / 2, ye];
  const dir = (r, y) => { const [a, b] = field.velocity(r, y); const l = Math.hypot(a, b) || 1; return [a / l, b / l]; };
  const ds = 0.004;
  const raw = [start];
  let [r, y] = start, closure = Infinity;
  for (let i = 0; i < 20000; i++) {
    const k1 = dir(r, y), k2 = dir(r + k1[0] * ds / 2, y + k1[1] * ds / 2);
    const k3 = dir(r + k2[0] * ds / 2, y + k2[1] * ds / 2), k4 = dir(r + k3[0] * ds, y + k3[1] * ds);
    const nr = r + (ds / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
    const ny = y + (ds / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
    if (i > 50 && y < ye && ny >= ye && nr < re) {
      const t = (ye - y) / (ny - y);
      closure = Math.hypot(r + (nr - r) * t - start[0], 0);
      break;
    }
    r = Math.max(nr, 1e-4); y = ny;
    raw.push([r, y]);
  }
  raw.push(start);
  // Resample uniformly by arc length, then close exactly.
  const cum = [0];
  for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
  const total = cum[cum.length - 1];
  const out = [];
  let j = 1;
  for (let k = 0; k < points; k++) {
    const s = (k / points) * total;
    while (cum[j] < s) j++;
    const t = (s - cum[j - 1]) / (cum[j] - cum[j - 1] || 1);
    out.push([raw[j - 1][0] + (raw[j][0] - raw[j - 1][0]) * t, raw[j - 1][1] + (raw[j][1] - raw[j - 1][1]) * t]);
  }
  return { meridian: out, length: total, closure };
}

// ---------------------------------------------------------------- branching
function growBranch(ctx, start, dir, length, depth, kind, out) {
  const { field, rng, tier, cfg, extra } = ctx;
  const sign = kind === 'root' ? -1 : 1;
  const ds = extra.branchStep;
  const steps = Math.max(5, Math.round(length / ds));
  const adherence = kind === 'root' ? 0.16 : 0.11 + 0.02 * depth;
  let p = start, d = norm3(dir);
  const pts = [p];
  for (let i = 0; i < steps; i++) {
    const flow = flow3D(field, p, sign);
    const jitter = [rng() - 0.5, rng() - 0.5, rng() - 0.5];
    d = norm3(add3(add3(add3([0, 0, 0], d, 1 - adherence), flow, adherence), jitter, 0.05));
    const [r, y] = meridional(p);
    const margin = field.psi(r, y) / field.psiMax;
    if (margin < 0.16) { const w = (0.16 - margin) / 0.16; d = norm3(add3(add3([0, 0, 0], d, 1 - 0.3 * w), add3(flow3D(field, p, sign), inward3D(field, p), 0.5), 0.3 * w)); }
    p = add3(p, d, ds);
    pts.push(p);
  }
  const u = pts.map(q => { const [r, y] = meridional(q); return field.phaseAt(r, y); });
  const branch = { kind, depth, width: Math.pow(PHI, -depth), points: pts, u };
  out.branches.push(branch);

  // Fibonacci phyllotaxis leaves on outer canopy branches.
  if (kind === 'branch' && depth >= Math.max(1, cfg.maxDepth - 2)) {
    for (let i = 2, n = 0; i < pts.length; i += extra.leafEvery, n++) {
      const a = norm3(i + 1 < pts.length ? add3(pts[i + 1], pts[i], -1) : d);
      const side = norm3(cross(a, Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
      const up = cross(a, side);
      const ang = n * GOLDEN_ANGLE;
      const off = add3(add3([0, 0, 0], side, Math.cos(ang)), up, Math.sin(ang));
      out.leaves.push({ p: add3(pts[i], off, 0.018 + 0.01 * rng()), u: u[i], size: 0.6 + 0.4 * rng() });
    }
  }
  if (depth >= cfg.maxDepth) {
    if (kind === 'branch' && rng() < 0.42) out.fruits.push({ p: pts[pts.length - 1], u: u[u.length - 1], size: 0.5 + 0.5 * rng(), spin: rng() * Math.PI * 2 });
    return;
  }
  const children = [3, 2, 2, 1, 1][depth] ?? 1;
  for (let k = 0; k < children; k++) {
    const t = 1 - Math.pow(PHI, -(k + 1)); // 0.382, 0.618, 0.764
    const idx = Math.min(pts.length - 2, Math.max(1, Math.round(t * steps)));
    const a = norm3(add3(pts[idx + 1], pts[idx], -1));
    const side = norm3(cross(a, [0, 1, 0]));
    const up = cross(side, a);
    const ang = (k + depth) * GOLDEN_ANGLE + rng() * 0.4;
    const spread = 0.5 + 0.25 * rng();
    const lateral = add3(add3([0, 0, 0], side, Math.cos(ang)), up, Math.sin(ang));
    const nd = norm3(add3(a, lateral, Math.tan(spread)));
    growBranch(ctx, pts[idx], nd, length / PHI * (0.9 + 0.2 * rng()), depth + 1, kind, out);
  }
}

// ------------------------------------------------------------------ generate
/**
 * Generate the Tree of Emergence. Deterministic: identical inputs produce
 * identical geometry (see geometryDigest). Units: the canopy radius is 1.
 */
export function generateTree({ seed = DEFAULT_SEED, tier = 'standard', field: fieldParams } = {}) {
  if (!TIERS.includes(tier)) throw new Error(`Unknown quality tier: ${tier}`);
  const cfg = TOKENS.quality[tier];
  const extra = TIER_EXTRA[tier];
  const field = createField(fieldParams);
  const rng = mulberry32(hashSeed(`${seed}|${tier}`));
  const out = { loops: [], trunk: [], branches: [], leaves: [], fruits: [], seeds: [] };
  const [re, ye] = field.eye;

  // 1. Nested toroidal field lines, placed by golden-ratio level and phyllotactic azimuth.
  for (let k = 0; k < cfg.fieldLines; k++) {
    const level = 0.025 + 0.93 * Math.pow(frac((k + 1) / PHI), 1.7);
    const { meridian, length, closure } = traceLoop(field, level * field.psiMax, extra.loopPoints);
    const theta0 = k * GOLDEN_ANGLE;
    let th = 0;
    const pts = [], u = [];
    for (let i = 0; i < meridian.length; i++) {
      const [r, y] = meridian[i];
      if (i > 0) th += (field.params.twist / (r + 0.18)) * Math.hypot(r - meridian[i - 1][0], y - meridian[i - 1][1]);
      const a = theta0 + th;
      pts.push([r * Math.cos(a), y, r * Math.sin(a)]);
      u.push(field.phaseAt(r, y));
    }
    const [r0, y0] = meridian[0], [rl, yl] = meridian[meridian.length - 1];
    th += (field.params.twist / (r0 + 0.18)) * Math.hypot(r0 - rl, y0 - yl);
    out.loops.push({ level, theta0, lapTwist: th, length, closure, meridian, points: pts, u });
  }

  // 2. Trunk fibres: helices around the axis that flare into the root crown.
  const trunkTop = field.top * 0.86;
  for (let k = 0; k < cfg.trunkFibres; k++) {
    const theta0 = k * GOLDEN_ANGLE;
    const pts = [], u = [];
    for (let i = 0; i <= 89; i++) {
      const y = ye - 0.2 + (trunkTop - ye + 0.2) * (i / 89);
      const flare = 1 + 2.2 * Math.exp(-Math.abs(y - ye + 0.04) / 0.07);
      const taper = 1 - 0.55 * Math.max(0, y - ye) / (trunkTop - ye);
      const r = 0.05 * flare * taper * (0.75 + 0.25 * Math.sin(theta0 * 3));
      const a = theta0 + y * 3.4;
      pts.push([r * Math.cos(a), y, r * Math.sin(a)]);
      u.push(field.phaseAt(r, y));
    }
    out.trunk.push({ points: pts, u });
  }

  const ctx = { field, rng, tier, cfg, extra };
  // 3. Canopy branches from Fibonacci-spaced trunk heights.
  for (let k = 0; k < cfg.branches; k++) {
    const y0 = ye + (trunkTop - ye) * (0.2 + 0.62 * frac((k + 1) / PHI));
    const th = k * GOLDEN_ANGLE + rng() * 0.2;
    const start = [0.04 * Math.cos(th), y0, 0.04 * Math.sin(th)];
    const dir = [Math.cos(th), 0.28 + 0.22 * rng(), Math.sin(th)];
    growBranch(ctx, start, dir, 0.95 + 0.3 * rng(), 0, 'branch', out);
  }
  // 4. Roots: reversed circulation from the root crown.
  for (let k = 0; k < cfg.roots; k++) {
    const th = (k + 0.5) * GOLDEN_ANGLE + rng() * 0.2;
    const start = [0.08 * Math.cos(th), ye - 0.06, 0.08 * Math.sin(th)];
    const dir = [Math.cos(th), -0.7 - 0.3 * rng(), Math.sin(th)];
    growBranch(ctx, start, dir, 0.62 + 0.25 * rng(), 1, 'root', out);
  }
  // 5. Seeds: Vogel spiral on the Greenshift equilibrium plane.
  const seedR = Math.min(re, field.outerR) * 1.15;
  for (let n = 1; n <= cfg.seeds; n++) {
    const r = seedR * Math.sqrt(n / cfg.seeds), a = n * GOLDEN_ANGLE;
    out.seeds.push({ p: [r * Math.cos(a), ye, r * Math.sin(a)], n });
  }

  const all = [...out.loops, ...out.trunk, ...out.branches].flatMap(l => l.points);
  const bounds = all.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.min(b[2], p[2]), Math.max(b[3], p[0]), Math.max(b[4], p[1]), Math.max(b[5], p[2])], [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);

  return {
    contract: CONTRACT,
    seed: String(seed),
    tier,
    field: { ...field.params, eye: [...field.eye], psiMax: field.psiMax, outerR: field.outerR, top: field.top, bottom: field.bottom },
    bounds,
    ...out,
  };
}

/** Stable FNV-1a digest of all generated coordinates rounded to 1e-5. */
export function geometryDigest(tree) {
  let h = 0x811c9dc5;
  const feed = v => {
    let n = Math.round(v * 1e5) | 0;
    for (let i = 0; i < 4; i++) { h ^= n & 0xff; h = Math.imul(h, 0x01000193) >>> 0; n >>= 8; }
  };
  const feedPts = list => list.forEach(p => p.forEach(feed));
  tree.loops.forEach(l => { feedPts(l.points); l.u.forEach(feed); });
  tree.trunk.forEach(t => feedPts(t.points));
  tree.branches.forEach(b => { feed(b.depth); feedPts(b.points); });
  [tree.leaves, tree.fruits, tree.seeds].forEach(list => list.forEach(x => x.p.forEach(feed)));
  return h.toString(16).padStart(8, '0');
}

export function treeSummary(tree) {
  return {
    contract: tree.contract,
    seed: tree.seed,
    tier: tree.tier,
    loops: tree.loops.length,
    loopPoints: tree.loops.reduce((n, l) => n + l.points.length, 0),
    trunkFibres: tree.trunk.length,
    branches: tree.branches.filter(b => b.kind === 'branch').length,
    roots: tree.branches.filter(b => b.kind === 'root').length,
    leaves: tree.leaves.length,
    fruits: tree.fruits.length,
    seeds: tree.seeds.length,
    digest: geometryDigest(tree),
  };
}
