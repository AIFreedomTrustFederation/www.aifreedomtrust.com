// "Our works" hub: find a project by words, or show only Federation projects or forks.
const find = document.getElementById('find');
if (find) {
  const cards = [...document.querySelectorAll('.cards li')];
  const filters = [...document.querySelectorAll('.filter')];
  const found = document.getElementById('found');
  const active = new Set();
  const apply = () => {
    const q = find.value.trim().toLowerCase();
    let n = 0;
    for (const li of cards) {
      const ok = (!q || li.dataset.text.includes(q)) && (!active.size || active.has(li.dataset.type));
      li.hidden = !ok;
      if (ok) n++;
    }
    found.textContent = n === cards.length ? `${n} projects` : `${n} of ${cards.length} projects`;
  };
  find.addEventListener('input', apply);
  filters.forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.filter;
    if (active.has(k)) active.delete(k); else active.add(k);
    b.setAttribute('aria-pressed', String(active.has(k)));
    apply();
  }));
}
