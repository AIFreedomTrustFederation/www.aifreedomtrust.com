/* AIFT Universal UXI Controller (aift.universal.uxi.v1)
   Local-first, zero external network fetches, zero raw HTML injection, CodeQL-clean static URL routing.
   Governs Darkshift / Lightshift continuity, Three Universal Modes (Contemplate / Explore / Create),
   Six Dimensions spectral resonance, accessible Source Provenance Drawer, reading comfort controls,
   and graceful WebGL / reduced-motion capability detection. */

export const UXI_CONTRACT = 'aift.universal.uxi.v1';
export const SHIFT_STORAGE_KEY = 'aift.uxi.shift';
export const MODE_STORAGE_KEY = 'aift.uxi.mode';
export const READING_SCALE_KEY = 'aift.uxi.readingScale';
export const CONTEMPLATIVE_KEY = 'aift.uxi.contemplative';

const VALID_SHIFTS = new Set(['dark', 'light']);
const VALID_MODES = new Set(['contemplate', 'explore', 'create']);
const VALID_DIMENSIONS = new Set(['blackshift', 'redshift', 'greenshift', 'blueshift', 'violet', 'whiteshift']);
const SAFE_RETURN_PATH_RE = /^\/[A-Za-z0-9/._-]{0,160}$/;

/* Compile-time static portal URLs so no DOM text ever flows into an href sink */
const STATIC_PORTAL_TARGETS = Object.freeze({
  mysterion: Object.freeze({
    origin: 'https://mysterion.aifreedomtrust.com',
    pathname: '/',
    intent: null,
    hash: '',
  }),
  'mysterion-install': Object.freeze({
    origin: 'https://mysterion.aifreedomtrust.com',
    pathname: '/',
    intent: 'install',
    hash: '',
  }),
  // Cortex's Mind Map → DreamWeaver opens the /dreamweaver route; '/#dreamweaver' has no target.
  dreamweaver: Object.freeze({
    origin: 'https://mysterion.aifreedomtrust.com',
    pathname: '/dreamweaver',
    intent: null,
    hash: '',
  }),
});

const MODE_DESCRIPTIONS = Object.freeze({
  contemplate: 'Contemplate mode active — calm pacing, wider reading rhythm, and primary literature first.',
  explore: 'Explore mode active — walk the Living Tree, Fruit Atlas, Six Dimensions, and verified Federation maps.',
  create: 'Create mode active — direct pathways into Booksmith AI, Mysterion Cortex, DreamWeaver, and open works.',
});

const DIMENSION_DESCRIPTIONS = Object.freeze({
  blackshift: 'Blackshift — Genesis: contemplative origin, quiet depth, first principles, and sovereign identity threshold.',
  redshift: 'Redshift — Memory: Federation history, Founder\u2019s Covenant, Sovereign Archive, and verifiable lineage.',
  greenshift: 'Greenshift — Presence: the operating Federation today — live applications, communities, and regenerative stewardship.',
  blueshift: 'Blueshift — Emergence: future possibilities, active development, Mysterion Cortex, and open contribution.',
  violet: 'Violet — Transformation: wisdom, creative synthesis, Booksmith AI, and living literature.',
  whiteshift: 'Whiteshift — Integration: clarity, accessibility, transparent governance, and one unified living whole.',
});

const PROVENANCE_RECORDS = Object.freeze({
  'founders-covenant': {
    kicker: 'Foundational Covenant · Redshift',
    title: 'The Founder\u2019s Covenant',
    summary: 'Preserved founder declaration establishing human authorship, non-exploitation, transparent stewardship, and sovereignty in service of life.',
    repository: 'AIFreedomTrustFederation/www.aifreedomtrust.com (data/library/sources/docs/founders-covenant/AIFT-FC-001.md)',
    status: 'Published & preservation-verified',
    primaryLabel: 'Read the Covenant',
    primaryHref: 'library/founders-covenant.html',
    secondaryLabel: 'Open full Library',
    secondaryHref: 'library/index.html',
  },
  'second-genesis': {
    kicker: 'Living Literature · Infinitarian Press',
    title: 'Aetherion \u2014 The Internet of Living Relationships, Second Genesis',
    summary: 'Primary architectural and philosophical manuscript exploring how networks, intelligence, and human relationships can be cultivated around freedom and restoration.',
    repository: 'AIFreedomTrustFederation/Aetherion & AIFreedomTrustFederation/www.aifreedomtrust.com',
    status: 'Published edition & active Booksmith acceptance project',
    primaryLabel: 'Open in Library',
    primaryHref: 'library/aetherion-genesis.html',
    secondaryLabel: 'Download PDF',
    secondaryHref: 'https://aifreedomtrustfederation.github.io/AI-Freedom-Trust/docs/pdf/aetherion-genesis-whitepaper-alpha.pdf',
  },
  'flight-paper': {
    kicker: 'Technical Architecture · Blueshift',
    title: 'Aetherion Sovereign Flight Paper',
    summary: 'Foundational engineering specification detailing post-quantum sovereign identity, verifiable lineage, and federated trust boundaries.',
    repository: 'AIFreedomTrustFederation/Aetherion (published PDF in www.aifreedomtrust.com)',
    status: 'Published technical paper (architecture; companion app not yet released)',
    primaryLabel: 'Open Flight Paper Page',
    primaryHref: 'library/aetherion-flight-paper.html',
    secondaryLabel: 'Download PDF',
    secondaryHref: 'https://aifreedomtrustfederation.github.io/AI-Freedom-Trust/docs/pdf/aetherion-flight-paper-post-quantum-sovereign-network.pdf',
  },
  'aloha-scroll': {
    kicker: 'Living Covenant · Whiteshift',
    title: 'One Eternal Scroll of ALO\u2019ha',
    summary: 'Contemplative charter of living relationship, mutual dignity, and remembrance preserved openly in the Federation Library.',
    repository: 'AIFreedomTrustFederation/AI-Freedom-Trust & www.aifreedomtrust.com',
    status: 'Published open edition',
    primaryLabel: 'Read in Library',
    primaryHref: 'library/one-eternal-scroll.html',
    secondaryLabel: 'Download PDF',
    secondaryHref: 'https://aifreedomtrustfederation.github.io/AI-Freedom-Trust/docs/pdf/one-eternal-scroll-of-aloha.pdf',
  },
});

function readStorage(key) {
  try {
    return window.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    if (value === null) {
      window.localStorage?.removeItem(key);
    } else {
      window.localStorage?.setItem(key, value);
    }
  } catch {
    // private browsing or storage restricted
  }
}

export function resolveInitialShift(win = window) {
  try {
    const params = new URLSearchParams(win.location?.search || '');
    const fromQuery = params.get('shift');
    if (VALID_SHIFTS.has(fromQuery)) {
      writeStorage(SHIFT_STORAGE_KEY, fromQuery);
      return fromQuery;
    }
  } catch {
    // ignore URL parse failure
  }
  const stored = readStorage(SHIFT_STORAGE_KEY);
  return VALID_SHIFTS.has(stored) ? stored : 'dark';
}

export function resolveInitialMode(win = window) {
  try {
    const params = new URLSearchParams(win.location?.search || '');
    const fromQuery = params.get('mode');
    if (VALID_MODES.has(fromQuery)) {
      writeStorage(MODE_STORAGE_KEY, fromQuery);
      return fromQuery;
    }
  } catch {
    // ignore URL parse failure
  }
  const stored = readStorage(MODE_STORAGE_KEY);
  return VALID_MODES.has(stored) ? stored : 'explore';
}

function buildPortalHref(portalKey, shift, mode) {
  const target = STATIC_PORTAL_TARGETS[portalKey];
  if (!target) return null;
  const params = new URLSearchParams();
  if (target.intent) params.set('intent', target.intent);
  /* Preserve clean default canonical URL on initial Darkshift + Explore load;
     carry explicit shift or mode whenever the visitor changes from default. */
  if (shift === 'light') params.set('shift', 'light');
  if (mode && mode !== 'explore' && VALID_MODES.has(mode)) params.set('mode', mode);
  const qs = params.toString();
  return `${target.origin}${target.pathname}${qs ? `?${qs}` : ''}${target.hash}`;
}

function syncPortalLinks() {
  const shift = document.documentElement.getAttribute('data-shift') === 'light' ? 'light' : 'dark';
  const modeAttr = document.documentElement.getAttribute('data-uxi-mode');
  const mode = VALID_MODES.has(modeAttr) ? modeAttr : 'explore';
  for (const link of document.querySelectorAll('a[data-uxi-portal]')) {
    const key = link.getAttribute('data-uxi-portal');
    const nextHref = buildPortalHref(key, shift, mode);
    if (nextHref) link.setAttribute('href', nextHref);
  }
}

export function applyShift(shift, { persist = true } = {}) {
  const normalized = shift === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-shift', normalized);
  if (persist) writeStorage(SHIFT_STORAGE_KEY, normalized);

  for (const btn of document.querySelectorAll('[data-uxi-shift-toggle]')) {
    const nextLabel = normalized === 'dark' ? 'Lightshift' : 'Darkshift';
    btn.setAttribute('aria-pressed', String(normalized === 'light'));
    btn.setAttribute('aria-label', `Switch visual atmosphere to ${nextLabel}`);
    const textEl = btn.querySelector('[data-uxi-shift-label]');
    if (textEl) textEl.textContent = normalized === 'dark' ? 'Darkshift' : 'Lightshift';
  }

  syncPortalLinks();
  window.dispatchEvent(new CustomEvent('aift:shift', { detail: { shift: normalized } }));
  return normalized;
}

export function applyMode(mode, { persist = true } = {}) {
  const normalized = VALID_MODES.has(mode) ? mode : 'explore';
  document.documentElement.setAttribute('data-uxi-mode', normalized);
  if (persist) writeStorage(MODE_STORAGE_KEY, normalized);

  for (const btn of document.querySelectorAll('[data-uxi-mode-trigger]')) {
    const btnMode = btn.getAttribute('data-uxi-mode-trigger');
    btn.setAttribute('aria-pressed', String(btnMode === normalized));
  }

  const readout = document.querySelector('[data-uxi-mode-readout]');
  if (readout) readout.textContent = MODE_DESCRIPTIONS[normalized];

  syncPortalLinks();
  window.dispatchEvent(new CustomEvent('aift:mode', { detail: { mode: normalized } }));
  return normalized;
}

export function detectRenderingCapabilities() {
  let canvas2d = false;
  let webgl = false;
  let webgl2 = false;
  try {
    const c = document.createElement('canvas');
    canvas2d = Boolean(c.getContext('2d'));
    webgl2 = Boolean(c.getContext('webgl2'));
    webgl = webgl2 || Boolean(c.getContext('webgl') || c.getContext('experimental-webgl'));
  } catch {
    // headless or restricted
  }
  const reducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  return {
    contract: UXI_CONTRACT,
    canvas2d,
    webgl,
    webgl2,
    reducedMotion,
    fallbackStrategy: webgl ? 'interactive-tree-ready' : 'static-tree-with-2d-torus-fallback',
  };
}

function wireIdentityContinuity() {
  const rawPath = typeof window !== 'undefined' && window.location ? String(window.location.pathname || '/') : '/';
  if (!SAFE_RETURN_PATH_RE.test(rawPath) || rawPath.endsWith('login.html')) return;
  const params = new URLSearchParams();
  params.set('return', rawPath);
  const safeHref = `login.html?${params.toString()}`;
  for (const link of document.querySelectorAll('a[data-uxi-identity-link]')) {
    link.setAttribute('href', safeHref);
  }
}

function wireSpectralResonance() {
  const buttons = [...document.querySelectorAll('[data-spectral-trigger]')];
  if (!buttons.length) return;
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const candidate = btn.getAttribute('data-spectral-trigger') || 'greenshift';
      const phase = VALID_DIMENSIONS.has(candidate) ? candidate : 'greenshift';
      document.documentElement.setAttribute('data-spectral-focus', phase);
      for (const other of buttons) {
        other.setAttribute('aria-pressed', String(other === btn));
      }
      const readout = document.querySelector('[data-spectral-readout]');
      if (readout) readout.textContent = DIMENSION_DESCRIPTIONS[phase];
    });
  }
}

function wireUniversalModes() {
  const buttons = [...document.querySelectorAll('[data-uxi-mode-trigger]')];
  if (!buttons.length) return;
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-uxi-mode-trigger');
      applyMode(mode, { persist: true });
    });
  }
}

function wireLivingReader() {
  const scaleBtn = document.querySelector('[data-uxi-reading-scale]');
  const calmBtn = document.querySelector('[data-uxi-contemplative]');

  const applyScale = (large) => {
    document.documentElement.setAttribute('data-reading-scale', large ? 'large' : 'normal');
    writeStorage(READING_SCALE_KEY, large ? 'large' : 'normal');
    if (scaleBtn) {
      scaleBtn.setAttribute('aria-pressed', String(large));
      scaleBtn.textContent = large ? 'Text size: Large' : 'Text size: Standard';
    }
  };

  const applyContemplative = (enabled) => {
    document.documentElement.setAttribute('data-contemplative', enabled ? 'true' : 'false');
    writeStorage(CONTEMPLATIVE_KEY, enabled ? 'true' : 'false');
    if (calmBtn) {
      calmBtn.setAttribute('aria-pressed', String(enabled));
      calmBtn.textContent = enabled ? 'Contemplative pacing: On' : 'Contemplative pacing: Off';
    }
  };

  if (scaleBtn) {
    applyScale(readStorage(READING_SCALE_KEY) === 'large');
    scaleBtn.addEventListener('click', () => {
      applyScale(document.documentElement.getAttribute('data-reading-scale') !== 'large');
    });
  }
  if (calmBtn) {
    applyContemplative(readStorage(CONTEMPLATIVE_KEY) === 'true');
    calmBtn.addEventListener('click', () => {
      applyContemplative(document.documentElement.getAttribute('data-contemplative') !== 'true');
    });
  }
}

function wireProvenanceDrawer() {
  const drawer = document.getElementById('uxi-provenance-drawer');
  const backdrop = document.getElementById('uxi-provenance-backdrop');
  if (!drawer || !backdrop) return;

  const kickerEl = drawer.querySelector('[data-drawer-kicker]');
  const titleEl = drawer.querySelector('[data-drawer-title]');
  const summaryEl = drawer.querySelector('[data-drawer-summary]');
  const repoEl = drawer.querySelector('[data-drawer-repo]');
  const statusEl = drawer.querySelector('[data-drawer-status]');
  const primaryEl = drawer.querySelector('[data-drawer-primary]');
  const secondaryEl = drawer.querySelector('[data-drawer-secondary]');
  const closeBtn = drawer.querySelector('[data-drawer-close]');
  let lastTrigger = null;

  const close = () => {
    drawer.hidden = true;
    backdrop.hidden = true;
    if (lastTrigger && typeof lastTrigger.focus === 'function') {
      lastTrigger.focus();
    }
    lastTrigger = null;
  };

  const open = (recordKey, triggerEl) => {
    const rec = Object.prototype.hasOwnProperty.call(PROVENANCE_RECORDS, recordKey)
      ? PROVENANCE_RECORDS[recordKey]
      : null;
    if (!rec) return;
    lastTrigger = triggerEl || document.activeElement;
    if (kickerEl) kickerEl.textContent = rec.kicker;
    if (titleEl) titleEl.textContent = rec.title;
    if (summaryEl) summaryEl.textContent = rec.summary;
    if (repoEl) repoEl.textContent = rec.repository;
    if (statusEl) statusEl.textContent = rec.status;
    if (primaryEl) {
      primaryEl.textContent = rec.primaryLabel;
      primaryEl.setAttribute('href', rec.primaryHref);
    }
    if (secondaryEl) {
      secondaryEl.textContent = rec.secondaryLabel;
      secondaryEl.setAttribute('href', rec.secondaryHref);
    }
    backdrop.hidden = false;
    drawer.hidden = false;
    closeBtn?.focus();
  };

  for (const trigger of document.querySelectorAll('[data-provenance-open]')) {
    trigger.addEventListener('click', () => {
      open(trigger.getAttribute('data-provenance-open'), trigger);
    });
  }
  closeBtn?.addEventListener('click', close);
  backdrop.addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !drawer.hidden) close();
  });
}

export function initUniversalUxi() {
  const capabilities = detectRenderingCapabilities();
  document.documentElement.setAttribute('data-webgl', capabilities.webgl ? 'available' : 'fallback');

  const initialShift = resolveInitialShift(window);
  const initialMode = resolveInitialMode(window);
  applyShift(initialShift, { persist: false });
  applyMode(initialMode, { persist: false });

  for (const btn of document.querySelectorAll('[data-uxi-shift-toggle]')) {
    btn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-shift') === 'light' ? 'light' : 'dark';
      applyShift(current === 'dark' ? 'light' : 'dark');
    });
  }

  wireIdentityContinuity();
  wireSpectralResonance();
  wireUniversalModes();
  wireLivingReader();
  wireProvenanceDrawer();

  window.__aiftUxi = {
    contract: UXI_CONTRACT,
    capabilities,
    getShift: () => document.documentElement.getAttribute('data-shift') || 'dark',
    setShift: (mode) => applyShift(mode, { persist: true }),
    getMode: () => document.documentElement.getAttribute('data-uxi-mode') || 'explore',
    setMode: (mode) => applyMode(mode, { persist: true }),
    resetPreferences: () => {
      writeStorage(SHIFT_STORAGE_KEY, null);
      writeStorage(MODE_STORAGE_KEY, null);
      writeStorage(READING_SCALE_KEY, null);
      writeStorage(CONTEMPLATIVE_KEY, null);
      applyShift('dark', { persist: false });
      applyMode('explore', { persist: false });
    },
  };
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initUniversalUxi, { once: true });
  } else {
    initUniversalUxi();
  }
}
