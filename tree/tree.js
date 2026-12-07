// Tree of Emergence pages: live tree with "You are here", and the hub finder.
const body = document.body;
const phase = Number(body.dataset.phase);
const figure = document.querySelector('.stage-tree');
const canvas = figure?.querySelector('canvas');
const isHub = body.classList.contains('hub');
const title = document.querySelector('h1')?.textContent ?? '';

if (canvas) {
  import('../assets/living-spectrum/tree-renderer.mjs').then(({ createTreeRenderer, prefersReducedMotion }) => {
    let tag = null;
    if (!isHub) {
      tag = document.createElement('span');
      tag.className = 'here';
      tag.textContent = 'You are here';
      tag.hidden = true;
      figure.append(tag);
    }
    const renderer = createTreeRenderer(canvas, {
      mode: prefersReducedMotion() ? 'calm' : 'cinematic',
      illumination: 1,
      wheelZoom: false,
      primaryFruits: !isHub,
      discoveryPhases: isHub ? undefined : [phase],
      onDiscoveryPoints: isHub ? undefined : points => {
        const p = points[0];
        const w = figure.clientWidth, h = figure.clientHeight;
        const show = p && p.x > 0 && p.x < w && p.y > 0 && p.y < h;
        tag.hidden = !show;
        if (!show) return;
        tag.style.left = p.x + 'px';
        tag.style.top = p.y + 'px';
        tag.classList.toggle('left', p.x > w * 0.55);
      },
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting && renderer.state.mode !== 'calm' && !document.hidden) renderer.start();
        else renderer.stop();
      }, { threshold: 0.05 }).observe(canvas);
    }
    window.__treePage = { renderer };
  }).catch(() => figure.classList.add('no-tree'));
}

// Hub: find by words and filter by "how sure are we".
const find = document.getElementById('find');
if (find) {
  const cards = [...document.querySelectorAll('.cards li')];
  const parts = [...document.querySelectorAll('.part')];
  const filters = [...document.querySelectorAll('.filter')];
  const found = document.getElementById('found');
  const active = new Set();
  const apply = () => {
    const q = find.value.trim().toLowerCase();
    let n = 0;
    for (const li of cards) {
      const ok = (!q || li.dataset.text.includes(q)) && (!active.size || active.has(li.dataset.certainty));
      li.hidden = !ok;
      if (ok) n++;
    }
    for (const part of parts) part.hidden = !part.querySelector('.cards li:not([hidden])');
    found.textContent = n === cards.length ? `${n} stages` : `${n} of ${cards.length} stages`;
  };
  find.addEventListener('input', apply);
  filters.forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.filter;
    if (active.has(k)) active.delete(k); else active.add(k);
    b.setAttribute('aria-pressed', String(active.has(k)));
    apply();
  }));
}
