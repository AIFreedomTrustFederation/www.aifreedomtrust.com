// The Living Universe world layer: one persistent navigation environment on every page.
//
// A small compass (bottom right; on the homepage below 1024px it rests in a row above the
// hero until the Tree is scrolled past) opens a world panel with:
//   - a miniature world map of the Federation, drawn as the Tree, with "you are here";
//   - return to the Tree from anywhere;
//   - universal search over data/search-index.json (loaded only when searching);
//   - your journey (recent places) and places you saved — your personal atlas;
//   - calm mode (stills motion and transitions across the site).
// Everything stays on this device (localStorage), can be switched off and cleared, and
// nothing is sent anywhere. Page-to-page travel uses cross-document view transitions
// (world.css) where the browser supports them; otherwise pages load normally.

const ROOT = new URL('../../', import.meta.url);
const KEYS = { journey: 'aift.world.journey', saved: 'aift.world.saved', calm: 'aift.world.calm', remember: 'aift.world.remember' };
const MAX_JOURNEY = 12;
// Pages whose own controls occupy the bottom edge get the HUD at the top right instead.
// Pages whose own controls sit at the bottom of a phone screen: the HUD moves to the top.
// cinematic-world: its provenance compass and voyage toggle were covered at 360–390px.
const TOP_HUD = /\/(?:living-spectrum|cinematic-world)(?:\.html)?$/;

/** Real places only. `status` marks what is not yet a working experience. */
export const PLACES = [
  { id: 'home', name: 'Entrance', hint: 'Where every journey begins', href: 'index.html', x: 110, y: 248, c: '#F5F8FF' },
  { id: 'vision', name: 'Our vision', hint: 'The roots: why the Federation exists', href: 'vision/index.html', x: 110, y: 214, c: '#E0213F' },
  { id: 'tree', name: 'The Tree', hint: 'The living architecture, stage by stage', href: 'tree/index.html', x: 110, y: 150, c: '#00C853' },
  { id: 'connections', name: 'Connections', hint: 'How the stages relate', href: 'connections/index.html', x: 52, y: 118, c: '#00C9DF' },
  { id: 'atlas', name: 'Living Atlas', hint: 'The map of what exists today', href: 'living-atlas/index.html', x: 168, y: 118, c: '#2F6BFF' },
  { id: 'library', name: 'Library', hint: 'The knowledge: papers and writings', href: 'library/index.html', x: 40, y: 70, c: '#5A3BE0' },
  { id: 'works', name: 'Our works', hint: 'Every public project', href: 'works/index.html', x: 180, y: 70, c: '#A12BF0' },
  { id: 'explore', name: 'Explore', hint: 'Interactive worlds and maps', href: 'explore/index.html', x: 66, y: 30, c: '#D9C8FF' },
  { id: 'aift-os', name: 'AIFT-OS', hint: 'The operating environment', status: 'in development', href: 'works/aift-os.html', x: 154, y: 30, c: '#F5F8FF' },
  { id: 'aetherion', name: 'Aetherion', hint: 'The intelligent companion', status: 'a possibility, not yet a working companion', href: 'tree/aetherion.html', x: 110, y: 14, c: '#FFFFFF' },
];

const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ } },
  drop(key) { try { localStorage.removeItem(key); } catch { /* storage unavailable */ } },
};

/** Which place a URL path belongs to (pretty URLs and .html both work). */
export function placeFor(pathname) {
  const p = pathname.replace(/\/index(\.html)?$/, '/').replace(/\.html$/, '');
  if (/\/vision(?:\/|$)/.test(p)) return 'vision';
  if (/\/tree\/aetherion$/.test(p)) return 'aetherion';
  if (/\/works\/aift-os$/.test(p)) return 'aift-os';
  if (/\/tree\//.test(p) || /\/living-spectrum$/.test(p)) return 'tree';
  if (/\/connections\//.test(p)) return 'connections';
  if (/\/living-atlas\//.test(p) || /\/atlas$/.test(p)) return 'atlas';
  if (/\/library\//.test(p)) return 'library';
  if (/\/works\//.test(p)) return 'works';
  if (/\/explore\//.test(p) || /\/(living-universe[\w-]*|constellations|root-lineage|semantic-scene|cinematic-world|evidence-[\w-]+|portable-evidence-theatre|living-mathematics|release-readiness|pages)$/.test(p)) return 'explore';
  return 'home';
}

const url = href => new URL(href, ROOT).href;
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.filter(Boolean));
  return n;
};

function pageTitle() {
  return (document.querySelector('h1')?.textContent || document.title || 'Somewhere in the universe').trim().replace(/\s+/g, ' ').slice(0, 90);
}

function recordVisit(here) {
  if (store.get(KEYS.remember, true) === false) return;
  const entry = { title: pageTitle(), href: location.pathname + location.hash, place: here, at: Date.now() };
  const journey = store.get(KEYS.journey, []).filter(e => e.href !== entry.href);
  journey.unshift(entry);
  store.set(KEYS.journey, journey.slice(0, MAX_JOURNEY));
}

function applyCalm(on) {
  document.documentElement.toggleAttribute('data-calm', on);
  window.dispatchEvent(new CustomEvent('aift:calm', { detail: { calm: on } }));
}

function treeIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '22'); svg.setAttribute('height', '22'); svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<path d="M12 21V9M12 13c-3-1-5-3-6-6M12 13c3-1 5-3 6-6M12 9c-1.5-1.5-2-3-2-5M12 9c1.5-1.5 2-3 2-5M12 21c-2 0-4 .5-5 1.5M12 21c2 0 4 .5 5 1.5" fill="none" stroke="url(#world-icon-g)" stroke-width="1.8" stroke-linecap="round"/><defs><linearGradient id="world-icon-g" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#E0213F"/><stop offset=".45" stop-color="#00C853"/><stop offset=".8" stop-color="#A12BF0"/><stop offset="1" stop-color="#F5F8FF"/></linearGradient></defs>';
  return svg;
}

function mapSvg(here) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '-62 0 344 262');
  svg.setAttribute('class', 'world-map');
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', 'World map of the Federation, drawn as the Tree');
  const make = (tag, attrs) => { const n = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const defs = make('defs', {});
  const grad = make('linearGradient', { id: 'world-trunk', gradientUnits: 'userSpaceOnUse', x1: 110, y1: 250, x2: 110, y2: 14 });
  [['0', '#E0213F'], ['.35', '#F5B700'], ['.5', '#00C853'], ['.7', '#2F6BFF'], ['.88', '#A12BF0'], ['1', '#FFFFFF']]
    .forEach(([o, c]) => grad.append(make('stop', { offset: o, 'stop-color': c })));
  defs.append(grad); svg.append(defs);
  // Roots, trunk and the returning green loop (the torus seen side-on).
  svg.append(make('path', { d: 'M110 214 C 92 232 70 236 56 252 M110 214 C 128 232 150 236 164 252 M110 214 L110 248', class: 'world-roots' }));
  svg.append(make('path', { d: 'M110 214 L110 30', class: 'world-trunk', stroke: 'url(#world-trunk)' }));
  svg.append(make('ellipse', { cx: 110, cy: 150, rx: 44, ry: 13, class: 'world-loop' }));
  svg.append(make('path', { d: 'M110 150 C 90 140 64 132 52 118 M110 150 C 130 140 156 132 168 118 M110 110 C 80 96 56 86 40 70 M110 110 C 140 96 164 86 180 70 M110 70 C 96 52 80 40 66 30 M110 70 C 124 52 140 40 154 30', class: 'world-branches' }));
  for (const p of PLACES) {
    const a = make('a', { href: url(p.href), class: 'world-node' + (p.id === here ? ' is-here' : '') + (p.status ? ' is-planned' : '') });
    a.setAttribute('aria-label', `${p.name}${p.status ? ` (${p.status})` : ''}${p.id === here ? ' — you are here' : ''}`);
    if (p.id === here) a.setAttribute('aria-current', 'location');
    a.append(make('circle', { cx: p.x, cy: p.y, r: p.id === here ? 7 : 5, fill: p.c }));
    if (p.id === here) a.append(make('circle', { cx: p.x, cy: p.y, r: 12, class: 'world-here-ring', stroke: p.c }));
    // Labels point away from the trunk so neighbours never collide.
    const toLeft = p.x < 110;
    const t = make('text', { x: p.x + (toLeft ? -11 : 11), y: p.y + 4, 'text-anchor': toLeft ? 'end' : 'start' });
    t.textContent = p.name;
    a.append(t);
    svg.append(a);
  }
  return svg;
}

let indexPromise = null;
function loadIndex() {
  indexPromise ??= fetch(url('data/search-index.json')).then(r => r.json()).then(d => d.pages || []).catch(() => []);
  return indexPromise;
}
export function search(pages, query, limit = 8) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return pages.map(p => {
    const title = p.title.toLowerCase(), hay = `${title} ${p.section} ${p.summary}`.toLowerCase();
    if (!words.every(w => hay.includes(w))) return null;
    const score = words.reduce((s, w) => s + (title.startsWith(w) ? 6 : title.includes(w) ? 3 : 1), 0);
    return { ...p, score };
  }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, limit);
}

function list(items, empty) {
  const ul = el('ul', { class: 'world-list' });
  if (!items.length) ul.append(el('li', { class: 'world-empty', text: empty }));
  for (const it of items) {
    const a = el('a', { href: it.href }, el('span', { class: 'world-item-title', text: it.title }), it.note ? el('span', { class: 'world-item-note', text: it.note }) : null);
    ul.append(el('li', {}, a));
  }
  return ul;
}

function build(here) {
  const place = PLACES.find(p => p.id === here);
  const compass = el('button', { type: 'button', class: 'world-compass', 'aria-expanded': 'false', 'aria-controls': 'world-panel', 'aria-label': `World map — you are at ${place.name}`, 'aria-keyshortcuts': 'Alt+M' },
    el('span', { class: 'world-compass-ring', 'aria-hidden': 'true' }), el('span', { class: 'world-compass-label', text: place.name }));
  const tree = el('a', { class: 'world-to-tree', href: url('tree/index.html'), 'aria-label': 'Return to the Tree', title: 'Return to the Tree' }, treeIcon());
  if (here === 'tree') tree.hidden = true;

  const panel = el('section', { id: 'world-panel', class: 'world-panel', 'aria-label': 'Living Universe', hidden: true });
  const close = el('button', { type: 'button', class: 'world-close', 'aria-label': 'Close the world map', text: '×' });
  const headerRow = el('div', { class: 'world-head' }, el('p', { class: 'world-here' }, 'You are at ', el('strong', { text: place.name }), place.status ? el('em', { text: ` · ${place.status}` }) : null), close);

  const q = el('input', { type: 'search', class: 'world-search', placeholder: 'Search the universe…', 'aria-label': 'Search every page', autocomplete: 'off' });
  const results = el('div', { class: 'world-results', 'aria-live': 'polite' });
  let t = 0;
  q.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const found = search(await loadIndex(), q.value);
      results.replaceChildren(q.value.trim() ? list(found.map(p => ({ title: p.title, note: p.section, href: url(p.url) })), 'Nothing found yet — try another word.') : '');
    }, 120);
  });

  const saved = store.get(KEYS.saved, []);
  const isSaved = () => store.get(KEYS.saved, []).some(s => s.href === location.pathname + location.hash);
  const save = el('button', { type: 'button', class: 'world-save', 'aria-pressed': String(isSaved()) });
  const refreshSave = () => { const on = isSaved(); save.setAttribute('aria-pressed', String(on)); save.textContent = on ? '★ Saved to your atlas' : '☆ Save this place'; };
  refreshSave();
  const savedBox = el('div', { class: 'world-saved' });
  const renderSaved = () => savedBox.replaceChildren(list(store.get(KEYS.saved, []).map(s => ({ title: s.title, href: s.href })), 'Places you save appear here.'));
  save.addEventListener('click', () => {
    const href = location.pathname + location.hash;
    const cur = store.get(KEYS.saved, []);
    store.set(KEYS.saved, cur.some(s => s.href === href) ? cur.filter(s => s.href !== href) : [{ title: pageTitle(), href, at: Date.now() }, ...cur].slice(0, 50));
    refreshSave(); renderSaved();
  });
  renderSaved();
  void saved;

  const journeyBox = el('div', { class: 'world-journey' });
  const renderJourney = () => journeyBox.replaceChildren(list(store.get(KEYS.journey, []).slice(1, 7).map(j => ({ title: j.title, href: j.href })), 'Your path through the universe appears here.'));
  renderJourney();

  const calm = el('input', { type: 'checkbox', id: 'world-calm' });
  calm.checked = store.get(KEYS.calm, false);
  calm.addEventListener('change', () => { store.set(KEYS.calm, calm.checked); applyCalm(calm.checked); });
  const remember = el('input', { type: 'checkbox', id: 'world-remember' });
  remember.checked = store.get(KEYS.remember, true) !== false;
  remember.addEventListener('change', () => { store.set(KEYS.remember, remember.checked); if (!remember.checked) store.drop(KEYS.journey); renderJourney(); });
  const clear = el('button', { type: 'button', class: 'world-clear', text: 'Forget my journey and saved places' });
  clear.addEventListener('click', () => { store.drop(KEYS.journey); store.drop(KEYS.saved); renderJourney(); renderSaved(); refreshSave(); });

  const tabs = el('div', { class: 'world-grid' },
    el('div', { class: 'world-col' }, mapSvg(here)),
    el('div', { class: 'world-col' },
      q, results,
      el('h2', { text: 'Your journey' }), journeyBox,
      el('h2', { text: 'Your atlas' }), save, savedBox,
      el('details', { class: 'world-settings' }, el('summary', { text: 'Comfort and privacy' }),
        el('label', { for: 'world-calm' }, calm, ' Calm mode — still the motion and transitions'),
        el('label', { for: 'world-remember' }, remember, ' Remember my journey on this device'),
        el('p', { class: 'world-note', text: 'Your journey and saved places stay in this browser only. Nothing is sent anywhere.' }),
        clear),
      el('p', { class: 'world-links' }, el('a', { href: url('tree/index.html'), text: 'Return to the Tree' }), ' · ', el('a', { href: url('works/aift-os.html'), text: 'AIFT-OS (in development)' }), ' · ', el('a', { href: url('pages.html'), text: 'Every page' }), ' · ', el('a', { href: url('vision/index.html'), text: 'Our vision' }), ' · ', el('a', { href: url('library/founders-covenant.html'), text: 'Founder’s Covenant' }))));
  panel.append(headerRow, tabs);

  const open = () => { placePanel(); panel.hidden = false; compass.setAttribute('aria-expanded', 'true'); renderJourney(); q.focus({ preventScroll: true }); };
  const shut = (focus = true) => { panel.hidden = true; compass.setAttribute('aria-expanded', 'false'); if (focus) compass.focus({ preventScroll: true }); };
  compass.addEventListener('click', () => (panel.hidden ? open() : shut()));
  close.addEventListener('click', () => shut());
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !panel.hidden) shut();
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
    if (!typing && !e.ctrlKey && !e.metaKey && e.altKey && e.key.toLowerCase() === 'm') { e.preventDefault(); panel.hidden ? open() : shut(); }
  });
  document.addEventListener('click', e => { if (!panel.hidden && !panel.contains(e.target) && !compass.contains(e.target)) shut(false); });

  const hud = el('nav', { class: 'world-hud', 'aria-label': 'Living Universe navigation' }, tree, compass);
  const homepage = location.pathname === '/' || location.pathname === '/index.html';
  const wide = window.matchMedia('(min-width: 1024px)');
  // Homepage below 1024px: the hero's Tree, "Mathematical foundations", Play and first
  // actions sit where a floating HUD would be, so the HUD rests in a reserved row at the
  // top of the page and floats only once the Tree figure has been scrolled past.
  const main = homepage ? document.querySelector('main') : null;
  const figure = homepage ? document.querySelector('[data-live-tree]') : null;
  // index.html ships the row, so world.css reserves its height at first paint (no layout shift).
  const slot = main && figure ? (main.querySelector(':scope > .world-hud-slot') || el('div', { class: 'world-hud-slot' })) : null;
  const initiallyDocked = Boolean(slot) && !wide.matches && scrollY === 0 && !location.hash;
  if (slot) { slot.append(hud); if (!slot.isConnected) main.prepend(slot); document.body.append(panel); } else document.body.append(hud, panel);
  let docked = false;
  const placePanel = () => {
    if (!hud.classList.contains('is-top') && !docked) { panel.classList.remove('is-top'); panel.style.top = ''; panel.style.maxHeight = ''; return; }
    const r = hud.getBoundingClientRect();
    const onScreen = r.bottom > 0 && r.top < innerHeight;
    const topPx = Math.max(8, Math.round(r.bottom + 10));
    panel.classList.toggle('is-top', onScreen);
    panel.style.top = onScreen ? topPx + 'px' : '';
    panel.style.maxHeight = onScreen ? `calc(100vh - ${topPx + 12}px)` : '';
  };
  const layoutHud = () => {
    const top = TOP_HUD.test(location.pathname) || (homepage && wide.matches);
    docked = Boolean(slot) && !wide.matches && figure.getBoundingClientRect().bottom > 0;
    hud.classList.toggle('is-docked', docked);
    hud.classList.toggle('is-top', top);
    if (top) {
      const bar = document.querySelector('.aift-bar, header.site');
      const topPx = Math.max(8, Math.round((bar?.getBoundingClientRect().bottom ?? 0) + 10));
      hud.style.top = topPx + 'px';
    } else {
      hud.style.top = '';
    }
    if (!panel.hidden) placePanel();
  };
  // At the top of the mobile homepage, the reserved row fixes the initial HUD position.
  if (initiallyDocked) {
    docked = true;
    hud.classList.add('is-docked');
  } else {
    layoutHud();
  }
  addEventListener('resize', layoutHud, { passive: true });
  if (slot) {
    let queued = false;
    addEventListener('scroll', () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; layoutHud(); }); }, { passive: true });
  }
}

function resumeChip(here) {
  if (here !== 'home' || location.hash) return;
  const last = store.get(KEYS.journey, []).find(j => j.place !== 'home');
  if (!last || Date.now() - last.at > 1000 * 60 * 60 * 24 * 60) return;
  const target = document.querySelector('.home-actions') || document.querySelector('main h1');
  if (!target) return;
  const chip = el('a', { class: 'world-resume', href: last.href }, el('span', { text: 'Continue your journey: ' }), el('strong', { text: last.title }));
  target.after(chip);
}

// Upgrade only the shared Main menu; static fallback still leads to the approved
// homepage excerpt. Preserve the byte-pinned Covenant and historical release.
export function upgradeVisionMenu(doc, base) {
  for (const link of doc.querySelectorAll('header.site nav[aria-label="Main"] a, .aift-bar nav[aria-label="Main"] a')) {
    if (link.textContent.trim() !== 'Our vision') continue;
    if (new URL(link.getAttribute('href'), base).href === url('index.html#umbrella')) {
      link.setAttribute('href', url('vision/index.html'));
    }
  }
}

export function start() {
  if (document.querySelector('.world-hud')) return;
  const here = placeFor(location.pathname);
  if (!/\/library\/founders-covenant(?:\.html)?\/?$/.test(location.pathname)) upgradeVisionMenu(document, location.href);
  applyCalm(store.get(KEYS.calm, false));
  resumeChip(here);   // read the previous journey before this visit is recorded
  recordVisit(here);
  build(here);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
}
