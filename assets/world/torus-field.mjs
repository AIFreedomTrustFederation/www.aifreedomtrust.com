// Vertical toroidal field around the Tree of Emergence (homepage hero).
//
// An original procedural drawing: closed field loops leave the crown, arc outward,
// turn white at the outer coherence horizon, fall past the roots and return up the
// trunk — a vertical torus seen side-on (dipole field lines, r = L·sin²θ). The
// colour follows the living spectrum by height: red and orange below, the green
// equilibrium plane at the Tree's heart, cyan, blue, indigo and violet above.
// Light flows along the loops. Still for calm mode and reduced motion; pauses when
// off-screen or hidden. Separate from assets/living-spectrum (the Tree renderer).

const STOPS = [ // y from -1 (crown) to +1 (roots)
  [-1.0, [245, 248, 255]], [-0.78, [161, 43, 240]], [-0.56, [90, 59, 224]], [-0.34, [47, 107, 255]],
  [-0.16, [0, 201, 223]], [0.0, [0, 200, 83]], [0.2, [245, 183, 0]], [0.42, [232, 66, 18]], [0.7, [224, 33, 63]], [1.0, [120, 10, 30]],
];

export function spectrumAt(y) {
  const v = Math.max(-1, Math.min(1, y));
  for (let i = 1; i < STOPS.length; i++) {
    const [y1, c1] = STOPS[i];
    if (v <= y1) {
      const [y0, c0] = STOPS[i - 1];
      const t = (v - y0) / (y1 - y0);
      return c0.map((c, k) => Math.round(c + (c1[k] - c) * t));
    }
  }
  return STOPS[STOPS.length - 1][1];
}

/** Points of one loop (one side), crown to roots. x ≥ 0. A dipole line (r = L·sin²θ)
 *  stretched vertically so every loop spans crown to roots: a tall, vertical torus. */
export function loopPoints(L, steps = 120) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const th = 0.03 + (Math.PI - 0.06) * (i / steps);
    const r = L * Math.sin(th) ** 2;
    const y = -r * Math.cos(th) / (0.385 * L);   // −1 … 1 for every loop
    pts.push([r * Math.sin(th), y * (0.55 + 0.45 * L)]);
  }
  return pts;
}

const LOOPS = [0.3, 0.42, 0.54, 0.66, 0.78, 0.89, 1.0];

export function createTorusField(canvas, { animate = true, centerY = 0.55 } = {}) {
  const ctx = canvas.getContext('2d');
  const base = document.createElement('canvas');
  let w = 0, h = 0, dpr = 1, cx = 0, cy = 0, sx = 0, sy = 0, raf = 0, running = false, t0 = performance.now();
  const lines = LOOPS.map(L => loopPoints(L));
  const particles = [];
  const small = Math.min(innerWidth, innerHeight) < 500;
  const count = small ? 90 : 170;
  for (let i = 0; i < count; i++) particles.push({ loop: i % LOOPS.length, side: i % 2 ? 1 : -1, u: (i * 0.6180339) % 1, v: 0.035 + ((i * 7) % 11) / 260 });
  // The return: light rising up the trunk from the roots to the crown, closing the loop.
  const risers = [];
  for (let i = 0; i < (small ? 14 : 24); i++) risers.push({ u: (i * 0.381966) % 1, v: 0.06 + (i % 5) / 90, dx: ((i % 7) - 3) * 0.006 });

  const toScreen = ([x, y], side) => [cx + side * x * sx, cy + y * sy];
  const color = (y, x, L, a) => {
    const [r, g, b] = spectrumAt(y);
    // White only at the outer turn (the coherence horizon), strongest on the outer loops.
    const horizon = Math.max(0, (x / L - 0.9) / 0.1) * (0.25 + 0.75 * L);
    const mix = c => Math.round(c + (255 - c) * horizon * 0.8);
    return `rgba(${mix(r)},${mix(g)},${mix(b)},${a})`;
  };

  function drawBase() {
    base.width = canvas.width; base.height = canvas.height;
    const b = base.getContext('2d');
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    b.clearRect(0, 0, w, h);
    b.globalCompositeOperation = 'lighter';
    // Equilibrium plane: the green zone at the Tree's heart.
    for (let k = 5; k >= 1; k--) {
      b.beginPath();
      b.ellipse(cx, cy, sx * (0.22 + k * 0.17), sy * (0.035 + k * 0.022), 0, 0, Math.PI * 2);
      b.strokeStyle = `rgba(0,200,83,${0.05 + 0.05 * (6 - k) / 5})`;
      b.lineWidth = 1.1; b.stroke();
    }
    const glow = b.createRadialGradient(cx, cy, 0, cx, cy, sx * 0.7);
    glow.addColorStop(0, 'rgba(0,200,83,.22)'); glow.addColorStop(1, 'rgba(0,200,83,0)');
    b.fillStyle = glow; b.beginPath(); b.ellipse(cx, cy, sx * 0.9, sy * 0.16, 0, 0, Math.PI * 2); b.fill();
    // Field loops, coloured segment by segment by height.
    for (const [li, pts] of lines.entries()) {
      const L = LOOPS[li];
      for (const side of [-1, 1]) {
        for (let i = 1; i < pts.length; i++) {
          const [x0, y0] = toScreen(pts[i - 1], side), [x1, y1] = toScreen(pts[i], side);
          b.beginPath(); b.moveTo(x0, y0); b.lineTo(x1, y1);
          b.strokeStyle = color(pts[i][1] / 1.0, pts[i][0], L, 0.26 + 0.3 * (li / LOOPS.length));
          b.lineWidth = 1.2 + (li === LOOPS.length - 1 ? 0.8 : 0);
          b.stroke();
        }
      }
    }
    // The axis: the returning column through the trunk.
    const axis = b.createLinearGradient(0, cy - sy, 0, cy + sy);
    STOPS.forEach(([y, c]) => axis.addColorStop((y + 1) / 2, `rgba(${c.join(',')},.28)`));
    b.strokeStyle = axis; b.lineWidth = 1.4; b.beginPath(); b.moveTo(cx, cy - sy * 0.98); b.lineTo(cx, cy + sy * 0.98); b.stroke();
  }

  function frame(now) {
    const t = Math.max(0, (now - t0) / 1000); // a frame stamp can precede t0
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(base, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    for (const p of particles) {
      const pts = lines[p.loop];
      // Flow: up the axis is implied; along the loop from crown outward to roots.
      const u = (((p.u + t * p.v) % 1) + 1) % 1;
      const f = u * (pts.length - 1), i = Math.floor(f), k = f - i;
      const a = pts[i], bpt = pts[Math.min(i + 1, pts.length - 1)];
      const pt = [a[0] + (bpt[0] - a[0]) * k, a[1] + (bpt[1] - a[1]) * k];
      const [x, y] = toScreen(pt, p.side);
      const L = LOOPS[p.loop];
      ctx.fillStyle = color(pt[1], pt[0], L, 0.9);
      ctx.beginPath(); ctx.arc(x, y, 1.4 + 0.8 * Math.sin(u * Math.PI), 0, Math.PI * 2); ctx.fill();
    }
    for (const r of risers) {
      const u = (((r.u + t * r.v) % 1) + 1) % 1;
      const yy = 0.96 - 1.92 * u;               // roots (+) → crown (−)
      const [x, y] = toScreen([Math.abs(r.dx), yy], r.dx < 0 ? -1 : 1);
      const [cr, cg, cb] = spectrumAt(yy);
      ctx.fillStyle = `rgba(${cr},${cg},${cb},.95)`;
      ctx.beginPath(); ctx.arc(x, y, 1.6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    if (running) raf = requestAnimationFrame(frame);
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = Math.min(1.5, devicePixelRatio || 1);
    w = r.width; h = r.height;
    const nextW = Math.round(w * dpr), nextH = Math.round(h * dpr);
    if (canvas.width === nextW && canvas.height === nextH && base.width === nextW && base.height === nextH) return;
    canvas.width = nextW; canvas.height = nextH;
    cx = w / 2; cy = h * centerY;
    sx = w * 0.46; sy = h * 0.45;
    drawBase();
    frame(performance.now());
  }

  const api = {
    start() { if (running || !animate) return; running = true; raf = requestAnimationFrame(frame); },
    stop() { running = false; cancelAnimationFrame(raf); },
    setAnimate(on) { animate = on; if (!on) api.stop(); },
    resize,
    get running() { return running; },
  };
  new ResizeObserver(resize).observe(canvas);
  resize();
  return api;
}

// Homepage wiring: the canvas sits behind the Tree in [data-live-tree].
const host = typeof document !== 'undefined' ? document.querySelector('[data-torus-field]') : null;
if (host) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const calm = () => document.documentElement.hasAttribute('data-calm') || reduce.matches;
  let field;
  let optedIn = false;
  let visible = true;

  const apply = () => {
    if (!field) return;
    if (optedIn && !calm() && visible && !document.hidden) {
      field.setAnimate(true);
      field.start();
    } else {
      field.stop();
    }
  };
  const initialize = () => {
    if (field) return;
    field = createTorusField(host, { animate: false });
    window.__torusField = field;
    apply();
  };

  new IntersectionObserver(([e]) => { visible = e.isIntersecting; apply(); }, { threshold: 0.02 }).observe(host);
  document.addEventListener('visibilitychange', apply);
  addEventListener('aift:calm', apply);
  addEventListener('aift:hero-motion', e => {
    optedIn = !!e.detail?.enabled;
    if (optedIn && !field) initialize();
    else apply();
  });
  reduce.addEventListener?.('change', apply);

  // Give the hero image a chance to paint before rasterizing the decorative field.
  const image = host.parentElement?.querySelector('.home-hero__still img');
  const imageReady = image?.decode?.() ?? Promise.resolve();
  const afterPaint = () => requestAnimationFrame(() => requestAnimationFrame(initialize));
  imageReady.then(afterPaint, afterPaint);
}
