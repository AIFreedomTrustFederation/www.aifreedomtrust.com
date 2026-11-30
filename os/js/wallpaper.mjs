// Desktop wallpaper drawn from the Living Universe canonical dataset
// (data/living-universe.json): roots, trunk, branches, leaves and fruit of the
// Tree of Emergence, rendered as a quiet constellation.
import { PHASE, addSpectrumStops } from './spectral.mjs';

const TIER = { root: 0.86, trunk: 0.66, branch: 0.46, leaf: 0.28, fruit: 0.12 };
const COLOR = { root: PHASE.redshift.ink, trunk: PHASE.solar.ink, branch: PHASE.greenshift.ink, leaf: PHASE.blueshift.ink, fruit: PHASE.whiteshift.ink };

export function startWallpaper(canvas, dataUrl, animated = true) {
  const ctx = canvas.getContext('2d');
  let nodes = [], edges = [], stars = [], raf = 0, anim = animated, t0 = performance.now();
  function layout() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const byKind = {};
    nodes.forEach((n) => (byKind[n.kind] ||= []).push(n));
    for (const [kind, list] of Object.entries(byKind)) {
      list.forEach((n, i) => {
        const spread = kind === 'trunk' || kind === 'fruit' ? 0 : Math.min(0.8, 0.18 * list.length);
        n.x = w * (0.5 + (list.length > 1 ? (i / (list.length - 1) - 0.5) * spread : 0));
        n.y = h * (TIER[kind] ?? 0.5);
      });
    }
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    stars = Array.from({ length: Math.round((w * h) / 9000) }, () => ({ x: rnd() * w, y: rnd() * h, r: rnd() * 1.2 + 0.2, p: rnd() * 6.28 }));
    draw(performance.now());
  }
  function draw(now) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const t = (now - t0) / 1000;
    ctx.clearRect(0, 0, w, h);
    for (const s of stars) {
      ctx.globalAlpha = anim ? 0.35 + 0.35 * Math.sin(t * 0.8 + s.p) : 0.5;
      ctx.fillStyle = '#cfd8ff';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.283); ctx.fill();
    }
    const spectrum = addSpectrumStops(ctx.createLinearGradient(0, 0, 0, Math.max(1, h)));
    const at = Object.fromEntries(nodes.map((n) => [n.id, n]));
    ctx.lineWidth = 1;
    for (const e of edges) {
      const a = at[e.from], b = at[e.to]; if (!a || !b) continue;
      ctx.globalAlpha = 0.65;
      ctx.strokeStyle = spectrum;
      ctx.beginPath(); ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 + 30, b.x, b.y); ctx.stroke();
    }
    for (const n of nodes) {
      const pulse = anim ? 1 + 0.15 * Math.sin(t * 1.3 + n.x) : 1;
      ctx.globalAlpha = 0.18; ctx.fillStyle = COLOR[n.kind] || '#fff';
      ctx.beginPath(); ctx.arc(n.x, n.y, 14 * pulse, 0, 6.283); ctx.fill();
      ctx.globalAlpha = 0.9;
      ctx.beginPath(); ctx.arc(n.x, n.y, 3.2, 0, 6.283); ctx.fill();
      if (w > 760) {
        ctx.globalAlpha = 0.5; ctx.fillStyle = '#dfe6ff'; ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(n.label, n.x, n.y + 24);
      }
    }
    ctx.globalAlpha = 1;
    if (anim) raf = requestAnimationFrame(draw);
  }
  fetch(dataUrl).then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d) return;
    nodes = d.nodes.map((n) => ({ ...n })); edges = d.edges;
    layout();
  }).catch(() => {});
  addEventListener('resize', () => { cancelAnimationFrame(raf); layout(); });
  return {
    setAnimated(on) { anim = on; cancelAnimationFrame(raf); draw(performance.now()); },
  };
}
