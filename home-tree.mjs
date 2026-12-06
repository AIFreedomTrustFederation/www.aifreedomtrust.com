// Live Tree of Emergence for the homepage hero.
//
// The still Tree image (assets/immutable/tree-of-emergence-*.webp) is always shown
// first, so the page is fast and complete without JavaScript. When motion is
// welcome and the device can afford it, the real renderer
// (assets/living-spectrum/tree-renderer.mjs, unchanged) is loaded after the page
// has finished loading and only when the visitor chooses Play. It pauses when the hero
// scrolls out of view, when the tab is hidden, and whenever the visitor presses
// Pause; the wheel keeps scrolling the page. Reduced motion, Data Saver, 2G and
// very small devices keep the still image.

const figure = document.querySelector('[data-live-tree]');
const PAUSE_KEY = 'aift.homeTree.paused';

function storedPause() {
  try { return localStorage.getItem(PAUSE_KEY) === '1'; } catch { return false; }
}
function storePause(paused) {
  try { localStorage.setItem(PAUSE_KEY, paused ? '1' : '0'); } catch { /* storage unavailable */ }
}

export function canAnimate(win = window) {
  const nav = win.navigator || {};
  const conn = nav.connection || {};
  if (win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  if (win.document?.documentElement.hasAttribute('data-calm')) return false;
  if (conn.saveData) return false;
  if (/(^|-)2g$/.test(conn.effectiveType || '')) return false;
  if ((nav.deviceMemory ?? 4) < 2 || (nav.hardwareConcurrency ?? 4) < 2) return false;
  return true;
}

async function goLive() {
  const canvas = figure.querySelector('canvas.home-hero__live');
  const button = figure.querySelector('.tree-motion');
  const { createTreeRenderer } = await import('./assets/living-spectrum/tree-renderer.mjs');
  canvas.hidden = false;
  const renderer = createTreeRenderer(canvas, {
    mode: 'cinematic', wheelZoom: false, maxZoom: 3.4, primaryFruits: true,
  });
  let paused = false; // explicit Play, never a persisted automatic start
  let calm = document.documentElement.hasAttribute('data-calm');
  let visible = true;
  const apply = () => {
    if (paused || calm || !visible || document.hidden) renderer.stop(); else renderer.start();
    button.textContent = paused ? 'Play' : 'Pause';
    button.setAttribute('aria-pressed', String(paused));
    button.setAttribute('aria-label', paused ? 'Play the moving Tree' : 'Pause the moving Tree');
    window.dispatchEvent(new CustomEvent('aift:hero-motion', { detail: { enabled: !paused && !calm && visible && !document.hidden } }));
  };
  button.hidden = false;
  button.addEventListener('click', () => { paused = !paused; storePause(paused); apply(); });
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; apply(); }, { threshold: 0.05 }).observe(figure);
  document.addEventListener('visibilitychange', apply);
  // Calm mode (world layer) stills the Tree everywhere.
  window.addEventListener('aift:calm', e => { calm = !!e.detail?.calm; apply(); });
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', e => {
    if (e.matches) { paused = true; apply(); figure.classList.remove('is-live'); button.hidden = true; }
  });
  if (paused) renderer.renderOnce();
  apply();
  requestAnimationFrame(() => requestAnimationFrame(() => figure.classList.add('is-live')));
  window.__homeTree = { renderer };
}

if (figure && canAnimate()) {
  const button = figure.querySelector('.tree-motion');
  button.hidden = false;
  button.textContent = 'Play';
  button.setAttribute('aria-pressed', 'true');
  button.setAttribute('aria-label', 'Play the moving Tree');
  const begin = () => {
    button.disabled = true;
    button.textContent = 'Loading…';
    const idle = window.requestIdleCallback || (cb => setTimeout(cb, 0));
    idle(async () => {
      try { await goLive(); button.removeEventListener('click', begin); }
      catch (error) {
        button.textContent = 'Play';
        console.warn('[home-tree] still image kept:', error);
      } finally { button.disabled = false; }
    }, { timeout: 500 });
  };
  button.addEventListener('click', begin);
}
