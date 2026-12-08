// Infinitarian Press pages: paper/night appearance. Follows the system setting
// until the reader chooses; the choice stays in this browser only.
(() => {
  const root = document.documentElement;
  const KEY = 'ip-appearance';
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* storage unavailable */ }
  if (saved === 'paper' || saved === 'night') root.dataset.appearance = saved;
  const current = () => root.dataset.appearance
    || (window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'paper' : 'night');
  for (const button of document.querySelectorAll('[data-appearance-toggle]')) {
    const label = () => {
      const next = current() === 'paper' ? 'night' : 'paper';
      button.textContent = next === 'night' ? 'Night' : 'Paper';
      button.setAttribute('aria-label', `Switch to the ${next} appearance`);
    };
    label();
    button.hidden = false;
    button.addEventListener('click', () => {
      const next = current() === 'paper' ? 'night' : 'paper';
      root.dataset.appearance = next;
      try { localStorage.setItem(KEY, next); } catch { /* storage unavailable */ }
      label();
    });
  }
})();
