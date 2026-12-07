// "How the Tree connects": live tree marking both stages, and the hub finder.
const figure = document.querySelector('.pair-tree');
const canvas = figure?.querySelector('canvas');

if (canvas) {
  const phases = figure.dataset.phases.split(',').map(Number);
  const labels = figure.dataset.labels.split('|');
  import('../assets/living-spectrum/tree-renderer.mjs').then(({ createTreeRenderer, prefersReducedMotion }) => {
    const tags = labels.map(text => {
      const tag = document.createElement('span');
      tag.className = 'here';
      tag.textContent = text;
      tag.hidden = true;
      figure.append(tag);
      return tag;
    });
    const renderer = createTreeRenderer(canvas, {
      mode: prefersReducedMotion() ? 'calm' : 'cinematic',
      illumination: 1,
      wheelZoom: false,
      primaryFruits: true,
      discoveryPhases: phases,
      onDiscoveryPoints: points => {
        const w = figure.clientWidth, h = figure.clientHeight;
        tags.forEach((tag, i) => {
          const p = points[i];
          const show = p && p.x > 0 && p.x < w && p.y > 0 && p.y < h;
          tag.hidden = !show;
          if (!show) return;
          tag.style.left = p.x + 'px';
          tag.style.top = p.y + 'px';
          tag.classList.toggle('left', p.x > w * 0.55);
        });
      },
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting && renderer.state.mode !== 'calm' && !document.hidden) renderer.start();
        else renderer.stop();
      }, { threshold: 0.05 }).observe(canvas);
    }
    window.__connectionPage = { renderer };
  }).catch(() => figure.classList.add('no-tree'));
}

// Hub: find by words and filter by kind of connection.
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
      const ok = (!q || li.dataset.text.includes(q)) && (!active.size || active.has(li.dataset.relation));
      li.hidden = !ok;
      if (ok) n++;
    }
    for (const part of parts) part.hidden = !part.querySelector('.cards li:not([hidden])');
    found.textContent = n === cards.length ? `${n} connections` : `${n} of ${cards.length} connections`;
  };
  find.addEventListener('input', apply);
  filters.forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.filter;
    if (active.has(k)) active.delete(k); else active.add(k);
    b.setAttribute('aria-pressed', String(active.has(k)));
    apply();
  }));
}
