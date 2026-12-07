// AIFT Living Spectrum — Canvas 2D renderer for the Tree of Emergence.
// Dependency-free; works without WebGL. Adaptive quality, calm (static) mode,
// reduced-motion support, pause when hidden, drag / pinch / wheel / keyboard.
// Illumination is driven only by explicit setIllumination() calls from the
// host (for Awakening, the verified check results) — never by a timer.

import { generateTree, mulberry32, hashSeed, DEFAULT_SEED, TIERS } from './tree-engine.mjs';
import { spectrumTable, awakeningRank } from './spectrum.mjs';

const LUT_SIZE = 96;
const LUT = spectrumTable(LUT_SIZE);
// Fruit color is the local phase of the same toroidal field; the outer horizon is white.
const rgba = (c, a, lift = 0) => `rgba(${Math.min(255, c[0] + lift)},${Math.min(255, c[1] + lift)},${Math.min(255, c[2] + lift)},${a.toFixed(3)})`;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lutIndex = u => Math.floor((((u % 1) + 1) % 1) * LUT_SIZE) % LUT_SIZE;
export function fruitSpectrum(u, outer = false) { return outer ? [255,255,255] : LUT[lutIndex(u)].slice(); }
const isOuterFruit = (p, field) => Math.hypot(p[0],p[2]) >= field.outerR*.84;

function prepare(tree) {
  const poly = (points, u) => ({
    points,
    lut: Int16Array.from(u, lutIndex),
    rank: Float32Array.from(u, awakeningRank),
    sx: new Float32Array(points.length),
    sy: new Float32Array(points.length),
    sk: new Float32Array(points.length),
  });
  return {
    tree,
    loops: tree.loops.map(l => Object.assign(poly(l.points, l.u), { lapTwist: l.lapTwist })),
    trunk: tree.trunk.map(t => poly(t.points, t.u)),
    branches: tree.branches.map(b => Object.assign(poly(b.points, b.u), { kind: b.kind, depth: b.depth, width: b.width })),
    get layers() {
      if (!this._layers) {
        const byKey = new Map();
        for (const b of this.branches) {
          const key = `${b.kind}|${b.depth}`;
          if (!byKey.has(key)) byKey.set(key, { items: [], width: b.width, scale: b.kind === 'root' ? 4.5 : 5.0, alpha: b.kind === 'root' ? 0.76 : 0.61, lift: b.kind === 'root' ? 24 : 8 });
          byKey.get(key).items.push(b);
        }
        this._layers = [...byKey.values()];
      }
      return this._layers;
    },
    leaves: tree.leaves.map(l => ({ ...l, lut: lutIndex(l.u), rank: awakeningRank(l.u) })),
    fruits: tree.fruits.map(f => ({ ...f, lut: lutIndex(f.u), rank: awakeningRank(f.u) })),
    seeds: tree.seeds,
  };
}

export function prefersReducedMotion(win = globalThis) {
  try { return !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** Initial cinematic tier from coarse device hints; refined by measured frame time. */
export function initialTier(nav = globalThis.navigator ?? {}) {
  const cores = nav.hardwareConcurrency ?? 4;
  const mem = nav.deviceMemory ?? 4;
  return cores >= 8 && mem >= 8 ? 'cinematic' : 'standard';
}

export function createTreeRenderer(canvas, options = {}) {
  const win = canvas.ownerDocument?.defaultView ?? globalThis;
  const ctx = canvas.getContext('2d', { alpha: false });
  const bloom = canvas.ownerDocument.createElement('canvas');
  const bctx = bloom.getContext('2d');
  const state = {
    seed: options.seed ?? DEFAULT_SEED,
    mode: options.mode ?? (prefersReducedMotion(win) ? 'calm' : 'cinematic'),
    tier: null,
    illumination: options.illumination ?? 1,
    displayedIllumination: options.illumination ?? 1,
    activity: 'idle',
    yaw: 0.55, pitch: -0.1, zoom: 1, panX: 0, panY: 0,
    autoRotate: options.autoRotate ?? true,
    running: false, frame: 0, frameMs: 0, lastTime: 0, time: 0,
    width: 0, height: 0, dpr: 1,
    bloom: options.bloom !== false, lowRes: false, frameInterval: 0,
  };
  const maxZoom = Math.max(3.4, Math.min(16, options.maxZoom ?? 3.4));
  const cache = new Map();
  let discoveryPoints = [];
  let scene = null, stars = [], particles = [], raf = 0, needsDraw = true;

  function sceneFor(tier) {
    const key = `${state.seed}|${tier}`;
    if (!cache.has(key)) cache.set(key, prepare(generateTree({ seed: state.seed, tier })));
    return cache.get(key);
  }

  function useTier(tier) {
    if (state.tier === tier) return;
    state.tier = tier;
    scene = sceneFor(tier);
    // Keep a white horizon on actual return-path geometry. Inner fruits
    // inherit the phase at their own position, not a cycling color index.
    const field=scene.tree.field;
    const fruitCandidates=scene.tree.fruits.map(f=>({p:f.p,u:f.u,outer:isOuterFruit(f.p,field)}));
    const tips=scene.tree.branches.map(b=>({p:b.points.at(-1),u:b.u.at(-1),outer:isOuterFruit(b.points.at(-1),field)}));
    const candidates=[...fruitCandidates,...tips];
    // White horizon fruits hang from real outer branch tips (grown fruits first),
    // never from bare envelope field lines where no branch is drawn.
    const returnPath=[...fruitCandidates,...tips].filter(f=>f.outer);
    const spread=(pool,count,existing=[])=>{
      const selected=existing.slice(),remaining=pool.slice();
      if(!selected.length&&remaining.length)selected.push(remaining.shift());
      while(remaining.length&&selected.length<count){
        let best=0,distance=-1;
        for(let i=0;i<remaining.length;i++){
          const p=remaining[i].p;
          const d=Math.min(...selected.map(q=>(p[0]-q.p[0])**2+(p[1]-q.p[1])**2+(p[2]-q.p[2])**2));
          if(d>distance){best=i;distance=d;}
        }
        if(distance<1e-8)break;
        selected.push(remaining.splice(best,1)[0]);
      }
      return selected;
    };
    discoveryPoints=[];
    if(options.onDiscoveryPoints&&Array.isArray(options.discoveryPhases)){
      // Named destinations: each hangs on a real branch or root point whose own
      // circulation phase matches the requested colour, spread apart in space.
      // Green and blue occur only where the circulation rises through the trunk,
      // so trunk fibres are eligible alongside branches and roots.
      const pool=[...scene.tree.branches,...scene.tree.trunk].flatMap(b=>b.points.map((p,i)=>({p,u:b.u[i],outer:false})));
      const cyc=(a,b)=>{const d=Math.abs(a-b)%1;return Math.min(d,1-d);};
      for(const target of options.discoveryPhases){
        let tol=.02,near=[];
        while(!near.length&&tol<.5){near=pool.filter(f=>cyc(f.u,target)<tol);tol*=1.6;}
        let best=near[0],score=-1;
        for(const f of near){
          const d=discoveryPoints.length?Math.min(...discoveryPoints.map(q=>(f.p[0]-q.p[0])**2+(f.p[1]-q.p[1])**2+(f.p[2]-q.p[2])**2)):1;
          const r=Math.hypot(f.p[0],f.p[2]);
          const sc=d+0.05*r;
          if(sc>score){score=sc;best=f;}
        }
        if(best)discoveryPoints.push({p:best.p,u:best.u,outer:false});
      }
    } else if(options.onDiscoveryPoints){
      const inner=spread(candidates.filter(f=>!f.outer),20);
      const outer=spread(returnPath,8);
      discoveryPoints=inner.concat(outer);
      if(discoveryPoints.length<28)discoveryPoints=spread(candidates,28,discoveryPoints);
    }
    const rng = mulberry32(hashSeed(`${state.seed}|stars`));
    stars = Array.from({ length: tier === 'calm' ? 89 : 233 }, () => ({ x: rng(), y: rng(), s: 0.3 + rng() ** 3 * 1.4, a: 0.25 + rng() * 0.55, ph: rng() * 6.283 }));
    const count = { calm: 0, standard: 89, cinematic: 233 }[tier];
    particles = Array.from({ length: count }, (_, i) => ({ loop: i % scene.loops.length, s: (i * 0.6180339887) % 1, v: 0.85 + rng() * 0.3 }));
    options.onTier?.(tier);
    needsDraw = true;
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const cap = state.lowRes ? 1 : state.tier === 'cinematic' ? 2 : 1.5;
    state.dpr = Math.min(win.devicePixelRatio || 1, cap);
    state.width = Math.max(1, Math.round(rect.width * state.dpr));
    state.height = Math.max(1, Math.round(rect.height * state.dpr));
    canvas.width = state.width; canvas.height = state.height;
    bloom.width = Math.max(1, state.width >> 2); bloom.height = Math.max(1, state.height >> 2);
    needsDraw = true;
  }

  function camera() {
    const b = scene.tree.bounds;
    const W = state.width, H = state.height;
    const ins = options.insets?.() ?? { top: 0, bottom: 0 };
    const top = Math.min(H * 0.45, (ins.top || 0) * state.dpr), bottom = Math.min(H * 0.5, (ins.bottom || 0) * state.dpr);
    const availH = Math.max(H * 0.4, H - top - bottom);
    const spanY = (b[4] - b[1]) * 1.12, spanX = 2.05;
    const s = Math.min(W / spanX, availH / spanY) * state.zoom;
    const cy = (b[1] + b[4]) / 2;
    const cyaw = Math.cos(state.yaw), syaw = Math.sin(state.yaw), cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
    const D = 4.2;
    return { s, cx: W / 2 + state.panX * state.dpr, cyS: top + availH / 2 + state.panY * state.dpr, cy, cyaw, syaw, cp, sp, D };
  }

  function projectInto(poly, cam, rot = 0) {
    const { points, sx, sy, sk } = poly;
    const cr = Math.cos(rot), sr = Math.sin(rot);
    for (let i = 0; i < points.length; i++) {
      let [x, y, z] = points[i];
      if (rot) { const nx = x * cr - z * sr; z = x * sr + z * cr; x = nx; }
      const x1 = x * cam.cyaw - z * cam.syaw, z1 = x * cam.syaw + z * cam.cyaw;
      const yc = y - cam.cy;
      const y2 = yc * cam.cp - z1 * cam.sp, z2 = yc * cam.sp + z1 * cam.cp;
      const k = cam.D / (cam.D - z2);
      sx[i] = cam.cx + x1 * cam.s * k; sy[i] = cam.cyS - y2 * cam.s * k; sk[i] = k;
    }
  }

  function project1(p, cam) {
    const [x, y, z] = p;
    const x1 = x * cam.cyaw - z * cam.syaw, z1 = x * cam.syaw + z * cam.cyaw;
    const yc = y - cam.cy;
    const y2 = yc * cam.cp - z1 * cam.sp, z2 = yc * cam.sp + z1 * cam.cp;
    const k = cam.D / (cam.D - z2);
    return [cam.cx + x1 * cam.s * k, cam.cyS - y2 * cam.s * k, k];
  }

  const lit = rank => { const t = clamp((state.displayedIllumination - rank) / 0.07 + 1, 0, 1); return 0.05 + 0.95 * t * t; };

  // Batched stroking: every segment of every polyline in a layer is grouped by
  // (colour bucket, alpha level) into one Path2D, so a layer costs a few dozen
  // stroke() calls instead of thousands.
  const BUCKET_SHIFT = 2, ALPHA_LEVELS = 10;
  function strokeLayer(polys, alpha, width, lift = 0) {
    const groups = new Map();
    for (const poly of polys) {
      const { sx, sy, sk, lut, rank } = poly;
      let key = -1, path = null;
      for (let i = 0; i < sx.length - 1; i++) {
        const depth = clamp((sk[i] - 0.82) / 0.36, 0.25, 1);
        const level = Math.round(alpha * depth * lit(rank[i]) * ALPHA_LEVELS);
        if (level <= 0) { key = -1; continue; }
        const k = ((lut[i] >> BUCKET_SHIFT) << 4) | level;
        if (k !== key) {
          key = k;
          path = groups.get(k);
          if (!path) { path = new Path2D(); groups.set(k, path); }
          path.moveTo(sx[i], sy[i]);
        }
        path.lineTo(sx[i + 1], sy[i + 1]);
      }
    }
    ctx.lineWidth = width;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const [k, path] of groups) {
      const bucket = k >> 4, level = k & 15;
      ctx.strokeStyle = rgba(LUT[(bucket << BUCKET_SHIFT) + 1], level / ALPHA_LEVELS, lift);
      ctx.stroke(path);
    }
  }

  function fillDots(items, alphaOf, sizeOf, lift, cam) {
    const groups = new Map();
    for (const it of items) {
      const [x, y, k] = project1(it.p, cam);
      const level = Math.round(alphaOf(it, k) * ALPHA_LEVELS);
      if (level <= 0) continue;
      const key = (((it.lut ?? 0) >> BUCKET_SHIFT) << 4) | level;
      let path = groups.get(key);
      if (!path) { path = new Path2D(); groups.set(key, path); }
      const r = sizeOf(it, k);
      if (typeof it.size === 'number') {
        const tilt = Math.sin(it.p[0]*14 + it.p[2]*9)*1.15;
        // Canvas ellipse appends to the current subpath. Begin each leaf
        // independently so fill() never bridges distant leaves with polygons.
        path.moveTo(x + r*1.65*Math.cos(tilt), y + r*1.65*Math.sin(tilt));
        path.ellipse(x,y,r*1.65,r*.55,tilt,0,Math.PI*2);
        path.closePath();
      } else path.rect(x-r,y-r,r*2,r*2);
    }
    for (const [k, path] of groups) {
      ctx.fillStyle = rgba(LUT[((k >> 4) << BUCKET_SHIFT) + 1], (k & 15) / ALPHA_LEVELS, lift);
      ctx.fill(path);
    }
  }

  function draw(dt) {
    const W = state.width, H = state.height, d = state.dpr;
    const cam = camera();
    ctx.globalCompositeOperation = 'source-over';
    const bg = ctx.createRadialGradient(W / 2, H * 0.55, 0, W / 2, H * 0.55, Math.max(W, H) * 0.75);
    bg.addColorStop(0, '#081019'); bg.addColorStop(0.55, '#04060c'); bg.addColorStop(1, '#020305');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    ctx.globalCompositeOperation = 'lighter';
    for (const st of stars) {
      const tw = state.mode === 'calm' ? 1 : 0.75 + 0.25 * Math.sin(state.time * 0.7 + st.ph);
      ctx.fillStyle = `rgba(220,228,255,${(st.a * tw * 0.55).toFixed(3)})`;
      ctx.fillRect(st.x * W, st.y * H, st.s * d, st.s * d);
    }

    // Greenshift equilibrium glow.
    const [ex, ey] = project1([0, scene.tree.field.eye[1], 0], cam);
    const [bx, by] = project1([0,scene.tree.field.eye[1]-.12,0],cam);
    const breathe = state.mode === 'calm' ? 1 : 0.92 + 0.08 * Math.sin(state.time * (state.activity === 'active' ? 1.6 : 0.6));
    const gl = lit(1 / 3) * breathe;
    const g = ctx.createRadialGradient(ex, ey, 0, ex, ey, cam.s * 0.62);
    g.addColorStop(0, `rgba(120,255,170,${(0.34 * gl).toFixed(3)})`);
    g.addColorStop(0.25, `rgba(0,200,83,${(0.16 * gl).toFixed(3)})`);
    g.addColorStop(1, 'rgba(0,200,83,0)');
    ctx.fillStyle = g; ctx.fillRect(ex - cam.s, ey - cam.s, cam.s * 2, cam.s * 2);

    const origin = ctx.createRadialGradient(bx,by,0,bx,by,cam.s*.48);
    origin.addColorStop(0, 'rgba(49,210,117,'+(0.28*gl).toFixed(3)+')');
    origin.addColorStop(.35, 'rgba(0,133,44,'+(0.22*gl).toFixed(3)+')');
    origin.addColorStop(1,'rgba(0,90,35,0)');
    ctx.fillStyle=origin;ctx.fillRect(bx-cam.s,by-cam.s,cam.s*2,cam.s*2);
    const lw = clamp(cam.s / 520, 0.6, 2.2) * d / Math.max(1, d * 0.8);
    for (const loop of scene.loops) projectInto(loop, cam);
    strokeLayer(scene.loops, 0.20, 0.8 * lw, 4);
    for (const fib of scene.trunk) projectInto(fib, cam);
    strokeLayer(scene.trunk, 0.13, 6.2 * lw, 0);
    strokeLayer(scene.trunk, 0.66, 3.1 * lw, 8);
    for (const b of scene.branches) projectInto(b, cam);
    for (const layer of scene.layers) strokeLayer(layer.items, layer.alpha, (layer.scale * layer.width + 0.4) * lw, layer.lift);
    for (const s of scene.seeds) {
      const [x, y, k] = project1(s.p, cam);
      ctx.fillStyle = `rgba(150,255,190,${(0.5 * lit(1 / 3) * clamp((k - 0.82) / 0.36, 0.3, 1)).toFixed(3)})`;
      const r = (0.7 + 0.5 * (s.n % 3 === 0)) * lw * k;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    fillDots(scene.leaves, (lf, k) => 0.45 * lit(lf.rank) * clamp((k - 0.82) / 0.36, 0.25, 1), (lf, k) => (1.4 + 1.5 * lf.size) * lw * k, 8, cam);
    for (const [fruitIndex,f] of scene.fruits.entries()) {
      const [x, y, k] = project1(f.p, cam);
      const r = (4 + 4 * f.size) * lw * k;
      const l = lit(f.rank);
      const fruitColor=options.primaryFruits ? fruitSpectrum(f.u,isOuterFruit(f.p,scene.tree.field)) : LUT[f.lut];
      // Fruit: a miniature upright torus (two meridians and an equator) — self-similar circulation.
      ctx.strokeStyle = rgba(fruitColor, 0.64 * l, 6); ctx.lineWidth = 0.8 * lw;
      const tilt = f.spin + state.yaw;
      ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.3, 0, 0, 6.2832); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(x - r * 0.45 * Math.cos(tilt), y, r * 0.42 * Math.abs(Math.sin(tilt)) + r * 0.12, r * 0.55, 0, 0, 6.2832); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(x + r * 0.45 * Math.cos(tilt), y, r * 0.42 * Math.abs(Math.sin(tilt)) + r * 0.12, r * 0.55, 0, 0, 6.2832); ctx.stroke();
      const fg = ctx.createRadialGradient(x, y, 0, x, y, r * 1.6);
      fg.addColorStop(0, rgba(fruitColor, 0.48 * l, 8)); fg.addColorStop(1, rgba(fruitColor, 0));
      ctx.fillStyle = fg; ctx.fillRect(x - r * 2, y - r * 2, r * 4, r * 4);
    }

    // Particles circulating along field lines (speed reflects real activity only).
    if (particles.length && state.mode !== 'calm') {
      const lapsPerSec = (state.activity === 'active' ? 4.8 : 1.2) / 60;
      for (const p of particles) {
        p.s += dt * lapsPerSec * p.v * 3;
        const loop = scene.loops[p.loop];
        const n = loop.points.length;
        for (let t = 0; t < 4; t++) {
          const s = p.s - t * 0.004;
          const lap = Math.floor(s), local = s - lap;
          const idx = Math.floor(local * n) % n;
          const rot = lap * loop.lapTwist;
          const pt = loop.points[idx];
          const c = Math.cos(rot), sn = Math.sin(rot);
          const [x, y, k] = project1([pt[0] * c - pt[2] * sn, pt[1], pt[0] * sn + pt[2] * c], cam);
          const a = (0.9 - t * 0.2) * lit(loop.rank[idx]) * clamp((k - 0.82) / 0.36, 0.3, 1);
          ctx.fillStyle = rgba(LUT[loop.lut[idx]], a, 70);
          const r = (1.6 - t * 0.3) * lw * k;
          ctx.fillRect(x - r, y - r, r * 2, r * 2);
        }
      }
    }

    // Optional public navigation follows actual projected geometry.
    if (options.onDiscoveryPoints) {
      const projected=discoveryPoints.map(f => {
        const [x,y,k] = project1(f.p,cam); const color=fruitSpectrum(f.u,f.outer); return {x:x/d,y:y/d,k,color,outer:f.outer,phase:f.u};
      });
      if (options.primaryFruits && state.displayedIllumination>.95) {
        // Fruits grow from the branch: small, translucent, faded with depth like
        // the branch they hang on, with a faint ring echoing the toroidal field.
        for (const p of projected) {
          if(p.x<0||p.x>W/d||p.y<0||p.y>H/d)continue;
          const c=p.color, x=p.x*d, y=p.y*d, depth=clamp((p.k-0.82)/0.36,0.3,1);
          const core=(2.2+1.3*depth)*d*Math.min(1.6,Math.sqrt(state.zoom));
          const glow=ctx.createRadialGradient(x,y,0,x,y,core*3.2);
          glow.addColorStop(0,rgba(c,.55*depth));glow.addColorStop(.4,rgba(c,.16*depth));glow.addColorStop(1,rgba(c,0));
          ctx.fillStyle=glow;ctx.fillRect(x-core*3.2,y-core*3.2,core*6.4,core*6.4);
          ctx.strokeStyle=rgba(c,.42*depth);ctx.lineWidth=0.7*d;
          ctx.beginPath();ctx.ellipse(x,y,core*2.1,core*.75,0,0,Math.PI*2);ctx.stroke();
          ctx.fillStyle=rgba(c,.8*depth);ctx.beginPath();ctx.arc(x,y,core*.62,0,Math.PI*2);ctx.fill();
        }
      }
      options.onDiscoveryPoints(projected);
    }
    if (!state.bloom) return;
    // Cheap bloom: quarter-resolution copy scaled back additively.
    ctx.globalCompositeOperation = 'source-over';
    bctx.globalCompositeOperation = 'copy';
    bctx.imageSmoothingEnabled = true;
    bctx.drawImage(canvas, 0, 0, bloom.width, bloom.height);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = state.mode === 'calm' ? 0.22 : 0.34;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(bloom, 0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function tick(now) {
    if (!state.running) return;
    raf = win.requestAnimationFrame(tick);
    const dt = state.lastTime ? Math.min(0.1, (now - state.lastTime) / 1000) : 0;
    state.lastTime = now;
    state.time += dt;
    if (state.autoRotate && !drag && state.zoom <= 1.35) state.yaw += dt * (state.activity === 'active' ? 0.09 : 0.035);
    state.displayedIllumination += (state.illumination - state.displayedIllumination) * Math.min(1, dt * 1.6);
    const t0 = win.performance.now();
    draw(dt);
    const ms = win.performance.now() - t0;
    state.frameMs = state.frameMs ? state.frameMs * 0.95 + ms * 0.05 : ms;
    if (dt > 0) state.frameInterval = state.frameInterval ? state.frameInterval * 0.95 + dt * 1000 * 0.05 : dt * 1000;
    state.frame++;
    // Adapt on the measured frame interval (includes rasterisation), stepping down
    // one notch at a time: cinematic -> standard -> 1x resolution -> no bloom.
    if (state.frame % 120 === 0 && state.mode !== 'calm') {
      const slow = state.frameInterval > 40, fast = state.frameInterval < 18;
      if (slow && state.tier === 'cinematic') useTier('standard');
      else if (slow && !state.lowRes) { state.lowRes = true; resize(); }
      else if (slow && state.bloom) state.bloom = false;
      else if (fast && state.tier === 'standard' && !state.lowRes && initialTier(win.navigator) === 'cinematic') useTier('cinematic');
      options.onQuality?.({ tier: state.tier, lowRes: !!state.lowRes, bloom: state.bloom, frameInterval: state.frameInterval });
    }
  }

  function renderStatic() {
    if (state.running) return;
    state.displayedIllumination = state.illumination;
    draw(0);
    needsDraw = false;
  }

  // ------------------------------------------------------------ interaction
  const pointers = new Map();
  let drag = null;
  const pinchDist = () => { const p=[...pointers.values()]; return p.length>=2?Math.hypot(p[0][0]-p[1][0],p[0][1]-p[1][1]):0; };
  const center = () => { const p=[...pointers.values()];return p.length>=2?[(p[0][0]+p[1][0])/2,(p[0][1]+p[1][1])/2]:p[0]||[0,0]; };
  function clampPan() {
    const limitX=state.width/state.dpr*Math.max(0,state.zoom-.7)*.6;
    const limitY=state.height/state.dpr*Math.max(0,state.zoom-.7)*.6;
    state.panX=clamp(state.panX,-limitX,limitX);state.panY=clamp(state.panY,-limitY,limitY);
  }
  function zoomTo(value,clientX,clientY) {
    const next=clamp(value,.55,maxZoom),ratio=next/state.zoom;
    const rect=canvas.getBoundingClientRect(), cam=camera();
    const x=Number.isFinite(clientX)?clientX-rect.left:cam.cx/state.dpr;
    const y=Number.isFinite(clientY)?clientY-rect.top:cam.cyS/state.dpr;
    state.panX+=(x-cam.cx/state.dpr)*(1-ratio);
    state.panY+=(y-cam.cyS/state.dpr)*(1-ratio);
    state.zoom=next;clampPan();
    options.onView?.({zoom:state.zoom});
    if(!state.running)renderStatic();
  }
  function resetView() {
    state.zoom=1;state.panX=state.panY=0;state.yaw=.55;state.pitch=-.1;
    options.onView?.({zoom:1});if(!state.running)renderStatic();
  }
  const onDown=e=>{
    pointers.set(e.pointerId,[e.clientX,e.clientY]);canvas.setPointerCapture?.(e.pointerId);
    drag={center:center(),dist:pinchDist(),pan:e.shiftKey||state.zoom>1.35};
  };
  const onMove=e=>{
    if(!drag||!pointers.has(e.pointerId))return;
    pointers.set(e.pointerId,[e.clientX,e.clientY]);const c=center(),dist=pinchDist(),dx=c[0]-drag.center[0],dy=c[1]-drag.center[1];
    if(pointers.size>=2&&drag.dist&&dist){zoomTo(state.zoom*dist/drag.dist,drag.center[0],drag.center[1]);state.panX+=dx;state.panY+=dy;clampPan();}
    else if(drag.pan){state.panX+=dx;state.panY+=dy;clampPan();}
    else{state.yaw+=dx*.008;state.pitch=clamp(state.pitch+dy*.004,-.6,.45);}
    drag.center=c;drag.dist=dist;if(!state.running)renderStatic();
  };
  const onUp=e=>{pointers.delete(e.pointerId);drag=pointers.size?{center:center(),dist:pinchDist(),pan:state.zoom>1.35}:null;};
  // Embedded in a scrolling page (options.wheelZoom === false) the wheel scrolls the
  // page unless Ctrl/Cmd is held, so the Tree never traps the reader.
  const onWheel=e=>{if(options.wheelZoom===false&&!(e.ctrlKey||e.metaKey))return;e.preventDefault();zoomTo(state.zoom*Math.exp(-e.deltaY*.0015),e.clientX,e.clientY);};
  const onKey=e=>{
    const k=e.key;
    if(k==='+'||k==='=')zoomTo(state.zoom*1.3);
    else if(k==='-'||k==='_')zoomTo(state.zoom/1.3);
    else if(k==='0')resetView();
    else if(k.startsWith('Arrow')){
      if(e.shiftKey||state.zoom>1.35){state.panX+=(k==='ArrowLeft'?30:k==='ArrowRight'?-30:0);state.panY+=(k==='ArrowUp'?30:k==='ArrowDown'?-30:0);clampPan();}
      else if(k==='ArrowLeft')state.yaw-=.12;
      else if(k==='ArrowRight')state.yaw+=.12;
      else if(k==='ArrowUp')state.pitch=clamp(state.pitch-.06,-.6,.45);
      else if(k==='ArrowDown')state.pitch=clamp(state.pitch+.06,-.6,.45);
    }else return;
    e.preventDefault();if(!state.running)renderStatic();
  };
  const onVisibility = () => { if (canvas.ownerDocument.hidden) stop(); else if (state.mode !== 'calm') start(); };
  const ro = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(() => { resize(); if (!state.running) renderStatic(); }) : null;

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('keydown', onKey);
  canvas.ownerDocument.addEventListener('visibilitychange', onVisibility);
  ro?.observe(canvas);

  function start() {
    if (state.running || state.mode === 'calm') return;
    state.running = true; state.lastTime = 0;
    raf = win.requestAnimationFrame(tick);
  }
  function stop() { state.running = false; win.cancelAnimationFrame(raf); }

  function setMode(mode) {
    state.mode = mode === 'calm' ? 'calm' : 'cinematic';
    stop();
    useTier(state.mode === 'calm' ? 'calm' : initialTier(win.navigator));
    resize();
    if (state.mode === 'calm') renderStatic(); else start();
  }

  setMode(state.mode);

  return {
    get state() { return { ...state }; },
    get geometry() { return scene.tree; },
    /** 0..1: how far along the awakening rank the tree is lit (verified progress only). */
    setIllumination(value) { state.illumination = clamp(value, 0, 1); if (!state.running) renderStatic(); },
    /** 'idle' | 'active' — 'active' only while a real generation stream is observed. */
    setActivity(activity) { state.activity = activity === 'active' ? 'active' : 'idle'; if (!state.running) renderStatic(); },
    setMode,
    setTier(tier) { if (TIERS.includes(tier)) { useTier(tier); resize(); if (!state.running) renderStatic(); } },
    zoomTo, resetView,
    rotateBy(delta) { state.yaw+=delta;if(!state.running)renderStatic(); },
    renderOnce: () => { draw(0); },
    start, stop,
    destroy() {
      stop(); ro?.disconnect();
      canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp); canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel); canvas.removeEventListener('keydown', onKey);
      canvas.ownerDocument.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
