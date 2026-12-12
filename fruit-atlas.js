/* Federation Fruit Atlas — six story fruits and one application fruit on the Living Spectrum Tree of Emergence.
 * Each fruit is a real link to a preserved homepage section; selection shows the
 * section's world in the details panel, and every section offers a way back.
 * Source text is never rewritten. The Tree is drawn by the shared design system
 * (assets/living-spectrum/) and pauses whenever it is off screen or hidden. */
(() => {
  'use strict';
  // Fruit colours follow the Tree's own circulation phase: the roots carry red,
  // orange and yellow; Greenshift sits at the base; blue and violet in the crown.
  const map = [
    { "id":"umbrella", "title": "Vision", "description": "The root of our shared becoming", "phase": 0.805 },
    { "id":"tree-explorer", "title": "Living Tree", "description": "The unfolding of form through relationship", "phase": 0.86 },
    { "id":"projects", "title": "Living Works", "description": "Where thought takes form in works of service", "phase": 0.93 },
    { "id":"structure", "title": "Federation Structure", "description": "Distinct branches held in accountable relationship", "phase": 0.995 },
    { "id":"roadmap", "title": "Path Ahead", "description": "Seeds of possibility returning to the covenant", "phase": 0.11 },
    { "id":"docs-title", "title": "Living Library", "description": "The living memory of our complete published sources", "phase": 0.235 },
    { "id":"mysterion-cortex", "title":"Mysterion Cortex", "description":"Follow the threads of living knowledge into their wider relationships", "phase":0.67, "href":"https://mysterion.aifreedomtrust.com/" },
  ];
  const root = document.getElementById('fruit-atlas');
  if (!root) return;
  const title = document.getElementById('fruit-detail-title');
  const copy = document.getElementById('fruit-detail-copy');
  const link = document.getElementById('fruit-detail-link');
  const fruits = [...root.querySelectorAll('.fruit-atlas__fruits a[data-fruit]')];
  const key = 'aift-fruit-return';
  let selected = null;
  let renderer = null;

  function choose(id, scroll = false) {
    const item = map.find(x => x.id === id);
    if (!item) return;
    selected = id;
    fruits.forEach(el => {
      const on = el.dataset.fruit === id;
      el.classList.toggle('is-active', on);
      if (on) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
    });
    title.textContent = item.title;
    copy.textContent = item.description + (item.href ? '. Open the application directly.' : '. Enter the complete section, then return to the fruit from which your journey began.');
    link.textContent = 'Enter ' + item.title + ' →';
    link.href = item.href || '#' + id;
    if (scroll) root.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // First touch selects a fruit and shows its world; the panel link (or a second
  // touch on the same fruit) enters the section.
  fruits.forEach(el => el.addEventListener('click', e => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (selected !== el.dataset.fruit) {
      e.preventDefault();
      choose(el.dataset.fruit);
      link.focus({ preventScroll: true });
    } else {
      document.documentElement.classList.add('fruit-visited');
      try { sessionStorage.setItem(key, selected); } catch {}
    }
  }));
  link.addEventListener('click', () => { document.documentElement.classList.add('fruit-visited'); try { sessionStorage.setItem(key, selected || 'umbrella'); } catch {} });

  function back() {
    let id = selected;
    try { id = sessionStorage.getItem(key) || id; } catch {}
    choose(id || 'umbrella', true);
    history.replaceState(null, '', '#fruit-atlas');
  }
  document.getElementById('fruit-atlas-back').addEventListener('click', back);
  document.getElementById('fruit-atlas-reset').addEventListener('click', () => {
    choose('umbrella');
    renderer?.resetView();
    root.scrollIntoView({ behavior: 'smooth' });
  });

  map.forEach(item => {
    const target = document.getElementById(item.id);
    if (!target) return;
    target.classList.add('fruit-atlas__target');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fruit-return';
    btn.textContent = '↖ Return to ' + item.title + ' fruit';
    btn.setAttribute('aria-label', 'Return to ' + item.title + ' fruit in Federation Tree');
    btn.addEventListener('click', () => {
      choose(item.id, true);
      try { sessionStorage.setItem(key, item.id); } catch {}
      history.replaceState(null, '', '#fruit-atlas');
    });
    target.appendChild(btn);
  });

  // Place each fruit link over its projected fruit; hide any that leave the scene.
  const scene = root.querySelector('.fruit-atlas__scene');
  function place(points) {
    const w = scene.clientWidth, h = scene.clientHeight;
    fruits.forEach((el, i) => {
      const p = points[i];
      const show = p && p.x > 8 && p.x < w - 8 && p.y > 8 && p.y < h - 8;
      el.hidden = !show;
      if (!show) return;
      el.style.left = p.x + 'px';
      el.style.top = p.y + 'px';
      el.style.setProperty('--fruit', 'rgb(' + p.color.join(',') + ')');
      el.classList.toggle('is-far', p.k < 0.97);
      el.classList.toggle('is-left', p.x > w * 0.62);
    });
  }

  const canvas = document.getElementById('fruit-atlas-tree');
  if (canvas) {
    let initializing = false;
    let visible = false;
    const init = () => {
    if (initializing) return;
    initializing = true;
    import('./assets/living-spectrum/tree-renderer.mjs').then(({ createTreeRenderer, prefersReducedMotion }) => {
      renderer = createTreeRenderer(canvas, {
        mode: prefersReducedMotion() ? 'calm' : 'cinematic',
        illumination: 1,
        primaryFruits: true,
        wheelZoom: false,
        maxZoom: 3.4,
        discoveryPhases: map.map(m => m.phase),
        onDiscoveryPoints: place,
      });
      root.classList.add('has-tree');
      const update = () => {
        if (visible && renderer.state.mode !== 'calm' && !document.hidden && !document.documentElement.hasAttribute('data-calm')) renderer.start();
        else renderer.stop();
      };
      document.addEventListener('visibilitychange', update);
      window.addEventListener('aift:calm', update);
      update();
      window.__fruitAtlas = { renderer };
    }).catch(() => { root.classList.add('no-tree'); initializing = false; });
    };
    // Ordinary links remain usable until the canvas is actually needed.
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        if (visible) init();
        if (renderer) {
          if (visible && renderer.state.mode !== 'calm' && !document.hidden && !document.documentElement.hasAttribute('data-calm')) renderer.start();
          else renderer.stop();
        }
      }, { threshold: 0.05 }).observe(canvas);
    } else { visible = true; init(); }
  }

  choose('umbrella');
  if (location.hash === '#fruit-atlas') setTimeout(() => root.scrollIntoView(), 100);
})();
