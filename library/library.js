// Library hub: find by words and filter by group. Document pages: close the
// contents list on small screens so the text comes first.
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
    for (const part of parts) {
      let shown = 0;
      for (const li of part.querySelectorAll('.cards li')) {
        const ok = (!q || li.dataset.text.includes(q)) && (!active.size || active.has(part.dataset.group));
        li.hidden = !ok;
        if (ok) { shown++; n++; }
      }
      part.hidden = !shown;
    }
    found.textContent = n === cards.length ? `${n} writings` : `${n} of ${cards.length} writings`;
  };
  find.addEventListener('input', apply);
  filters.forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.filter;
    if (active.has(k)) active.delete(k); else active.add(k);
    b.setAttribute('aria-pressed', String(active.has(k)));
    apply();
  }));
}
const toc = document.querySelector('.toc details');
if (toc && matchMedia('(max-width: 860px)').matches) toc.open = false;
