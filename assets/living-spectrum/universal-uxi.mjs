// AIFT Universal UXI Controller (aift.universal.uxi.v1)
//
// Local-first, privacy-preserving continuity across compatible Federation portals:
//   - Persistent Darkshift / Lightshift preference (`localStorage['aift.uxi.shift']` + `?shift=`)
//   - Spectral phase ambient focus (`data-spectral-focus`)
//   - Return-to-origin Federation Identity Center link (`login.html?return=...`)
//   - Living Literature reader typography, contemplative pacing, and Source Provenance Drawer
//   - WebGL / Canvas capability detection with graceful fallback telemetry (`window.__aiftUxi`)
// Zero external network requests, zero tracking, zero parallel authentication.

export const UXI_CONTRACT = 'aift.universal.uxi.v1';
export const SHIFT_STORAGE_KEY = 'aift.uxi.shift';
export const READING_SCALE_KEY = 'aift.uxi.readingScale';
export const CONTEMPLATIVE_KEY = 'aift.uxi.contemplative';

export const PROVENANCE_RECORDS = Object.freeze({
  'second-genesis': {
    title: 'Aetherion — Second Genesis Edition',
    kicker: 'Living Literature · Booksmith AI Flagship Blueprint',
    summary:
      'The foundational narrative edition of Aetherion: The Internet of Living Relationships, structured for the Booksmith six-stage publication workflow (Import → Develop → Illustrate → Design → Review → Publish). Hosted drafting is open as a public preview; AI image generation is not yet available on the hosted portal.',
    repository: 'AIFreedomTrustFederation/booksmith-ai & AIFreedomTrustFederation/AI-Freedom-Trust',
    status: 'Public Preview Workflow · Blueprint Active',
    primaryLabel: 'Open Booksmith AI',
    primaryHref: 'booksmith/index.html',
    secondaryLabel: 'Browse Library',
    secondaryHref: 'library/index.html',
  },
  'flight-paper': {
    title: 'Aetherion Flight Paper',
    kicker: 'Canonical Research · Post-Quantum Sovereign Network',
    summary:
      'Architectural doctrine exploring post-quantum sovereign networking, holographic fractal sovereignty, and living relationship topologies. Offered transparently as doctrine and intellectual architecture until joined to independently verified deployments.',
    repository: 'AIFreedomTrustFederation/AI-Freedom-Trust',
    status: 'Published PDF · Doctrine & Architecture',
    primaryLabel: 'Read Flight Paper PDF',
    primaryHref: 'https://aifreedomtrustfederation.github.io/AI-Freedom-Trust/docs/pdf/aetherion-flight-paper-post-quantum-sovereign-network.pdf',
    secondaryLabel: 'Open in Library',
    secondaryHref: 'library/index.html',
  },
  'founders-covenant': {
    title: 'The Founder’s Covenant & One Eternal Scroll of Aloha',
    kicker: 'Constitutional Root · Living Covenant',
    summary:
      'The human-authored covenant establishing consent, dignity, accountability, and non-domination at the root of the AI Freedom Trust Federation. Preserved verbatim with full source provenance.',
    repository: 'AIFreedomTrustFederation/www.aifreedomtrust.com/library/founders-covenant.html',
    status: 'Published · Verbatim Preserved Source',
    primaryLabel: 'Read Founder’s Covenant',
    primaryHref: 'library/founders-covenant.html',
    secondaryLabel: 'Read Aloha Scroll PDF',
    secondaryHref: 'https://aifreedomtrustfederation.github.io/AI-Freedom-Trust/docs/pdf/one-eternal-scroll-of-aloha.pdf',
  },
  'aethercore-trust': {
    title: 'AetherCore Trust Paper & Reproducible Package',
    kicker: 'Empirical Inquiry · Tested in the Open',
    summary:
      'Published with source code, processed outputs, figures, and a reproducible research package so independent reviewers can inspect the full path from question to result.',
    repository: 'AIFreedomTrustFederation/AI-Freedom-Trust',
    status: 'Published · Awaiting External Review',
    primaryLabel: 'Open Review Packet',
    primaryHref: 'https://aifreedomtrustfederation.github.io/AI-Freedom-Trust/docs/aethercore-external-review-packet.md',
    secondaryLabel: 'Read Volume I PDF',
    secondaryHref: 'https://aifreedomtrustfederation.github.io/AI-Freedom-Trust/docs/pdf/aethercore-white-paper-volume-i.pdf',
  },
});

function readStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    if (value == null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // storage disabled in private context
  }
}

export function resolveInitialShift(win = window) {
  try {
    const params = new URLSearchParams(win.location?.search || '');
    const fromQuery = params.get('shift');
    if (fromQuery === 'light' || fromQuery === 'dark') {
      writeStorage(SHIFT_STORAGE_KEY, fromQuery);
      return fromQuery;
    }
  } catch {
    // ignore URL parse failure
  }
  const stored = readStorage(SHIFT_STORAGE_KEY);
  if (stored === 'light' || stored === 'dark') return stored;
  return 'dark';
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

  // Carry shift continuity onto authorized Federation portal links (Mysterion Cortex)
  for (const link of document.querySelectorAll('a[data-uxi-carry-shift]')) {
    try {
      const url = new URL(link.getAttribute('href'), window.location.href);
      url.searchParams.set('shift', normalized);
      link.setAttribute('href', url.toString());
    } catch {
      // keep existing href
    }
  }

  window.dispatchEvent(new CustomEvent('aift:shift', { detail: { shift: normalized } }));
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
  for (const link of document.querySelectorAll('a[data-uxi-identity-link]')) {
    const baseHref = link.getAttribute('data-uxi-identity-href') || link.getAttribute('href') || 'login.html';
    try {
      const target = new URL(baseHref, window.location.href);
      const returnPath = `${window.location.pathname || '/'}${window.location.search || ''}${window.location.hash || ''}`;
      if (returnPath && !returnPath.endsWith('login.html')) {
        target.searchParams.set('return', returnPath);
        link.setAttribute('href', `${baseHref.split('?')[0]}?return=${encodeURIComponent(returnPath)}`);
      }
    } catch {
      // preserve original href
    }
  }
}

function wireSpectralResonance() {
  const buttons = [...document.querySelectorAll('[data-spectral-trigger]')];
  if (!buttons.length) return;
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const phase = btn.getAttribute('data-spectral-trigger') || 'greenshift';
      document.documentElement.setAttribute('data-spectral-focus', phase);
      for (const other of buttons) {
        other.setAttribute('aria-pressed', String(other === btn));
      }
      const readout = document.querySelector('[data-spectral-readout]');
      const desc = btn.getAttribute('data-spectral-desc');
      if (readout && desc) readout.textContent = desc;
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
    const rec = PROVENANCE_RECORDS[recordKey];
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
  applyShift(initialShift, { persist: false });

  for (const btn of document.querySelectorAll('[data-uxi-shift-toggle]')) {
    btn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-shift') === 'light' ? 'light' : 'dark';
      applyShift(current === 'dark' ? 'light' : 'dark');
    });
  }

  wireIdentityContinuity();
  wireSpectralResonance();
  wireLivingReader();
  wireProvenanceDrawer();

  window.__aiftUxi = {
    contract: UXI_CONTRACT,
    capabilities,
    getShift: () => document.documentElement.getAttribute('data-shift') || 'dark',
    setShift: (mode) => applyShift(mode, { persist: true }),
    resetPreferences: () => {
      writeStorage(SHIFT_STORAGE_KEY, null);
      writeStorage(READING_SCALE_KEY, null);
      writeStorage(CONTEMPLATIVE_KEY, null);
      applyShift('dark', { persist: false });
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
