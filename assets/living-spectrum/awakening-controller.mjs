// AIFT Living Spectrum — Awakening lifecycle controller.
// Contract: aift.living-spectrum.awakening.v1
//
// Pure state machine. It never advances on time; it only reflects check
// results reported by a real host (Android service, desktop bootstrap,
// hosted gateway). Stages are a strict prefix: a stage is lit only when
// every earlier required check has passed. Whiteshift ("Awakening
// complete") requires every required check plus inference evidence with
// generated tokens — an HTTP 200 alone is rejected.
// These are proposed operational visual states, not Federation doctrine.

export const CONTRACT = 'aift.living-spectrum.awakening.v1';

export const STAGES = Object.freeze([
  { id: 'dormancy', phase: 'blackshift', title: 'Dormancy', check: 'state.discovered', purpose: 'Discover existing installation and saved state', rank: 0.02 },
  { id: 'foundation', phase: 'redshift', title: 'Foundation', check: 'device.compatible', purpose: 'Verify device compatibility and available resources', rank: 0.09 },
  { id: 'formation', phase: 'sacral', title: 'Formation', check: 'storage.ready', purpose: 'Prepare local runtime and storage', rank: 0.18 },
  { id: 'illumination', phase: 'solar', title: 'Illumination', check: 'artifacts.verified', purpose: 'Download and cryptographically verify required artifacts', rank: 0.27 },
  { id: 'emergence', phase: 'greenshift', title: 'Emergence', check: 'runtime.started', purpose: 'Establish a functioning local runtime', rank: 0.37 },
  { id: 'communication', phase: 'blueshift', title: 'Communication', check: 'inference.verified', purpose: 'Establish verified local inference', rank: 0.5 },
  { id: 'understanding', phase: 'indigo', title: 'Understanding', check: 'session.restored', purpose: 'Restore authorized memory and session context', rank: 0.59, optionalOnFirst: true },
  { id: 'integration', phase: 'violet', title: 'Integration', check: 'apps.initialized', purpose: 'Initialize available applications and skills', rank: 0.75 },
  { id: 'awakening', phase: 'whiteshift', title: 'Awakening', check: null, purpose: 'Enter the functioning Aetherion experience', rank: 1 },
]);

export const MODES = Object.freeze(['first-awakening', 'returning', 'resume', 'recovery', 'update']);
const STATUSES = new Set(['pending', 'running', 'passed', 'failed', 'not-applicable']);
const CHECKS = new Set(STAGES.map(s => s.check).filter(Boolean));

export function createAwakening({ mode = 'first-awakening', now = () => Date.now() } = {}) {
  if (!MODES.includes(mode)) throw new Error(`Unknown lifecycle mode: ${mode}`);
  const checks = Object.fromEntries([...CHECKS].map(c => [c, { status: 'pending', detail: null, progress: null, at: null }]));
  const log = [];
  let cancelled = false;
  const listeners = new Set();

  function stageOptional(stage) {
    return stage.optionalOnFirst && mode === 'first-awakening';
  }

  function snapshot() {
    let reached = -1, blocked = null, active = null;
    for (let i = 0; i < STAGES.length; i++) {
      const st = STAGES[i];
      if (!st.check) {
        // Whiteshift: only when every required check passed and inference has evidence.
        const inf = checks['inference.verified'];
        if (reached === i - 1 && inf.status === 'passed' && inf.detail?.generatedTokens > 0) reached = i;
        break;
      }
      const c = checks[st.check];
      const ok = c.status === 'passed' || (c.status === 'not-applicable' && stageOptional(st));
      if (c.status === 'failed') { blocked = { stage: st.id, check: st.check, detail: c.detail }; break; }
      if (!ok) { active = { stage: st.id, check: st.check, status: c.status, progress: c.progress }; break; }
      reached = i;
    }
    const complete = reached === STAGES.length - 1;
    return Object.freeze({
      contract: CONTRACT,
      mode,
      cancelled,
      reachedIndex: reached,
      reached: reached >= 0 ? STAGES[reached].id : null,
      illumination: reached >= 0 ? STAGES[reached].rank : 0,
      active,
      blocked,
      complete,
      label: complete ? 'Awakening complete' : blocked ? `Blocked at ${STAGES.find(s => s.id === blocked.stage).title}` : cancelled ? 'Cancelled' : active ? `${STAGES.find(s => s.id === active.stage).title}: ${active.status}` : 'Dormant',
      checks: Object.fromEntries(Object.entries(checks).map(([k, v]) => [k, { ...v }])),
    });
  }

  function emit() { const s = snapshot(); listeners.forEach(fn => fn(s)); return s; }

  /**
   * Apply a check result reported by a real host.
   * event: { check, status, detail?, progress?: { received, total } }
   * Returns { accepted, reason?, state }.
   */
  function apply(event) {
    const reject = reason => { log.push({ at: now(), event, accepted: false, reason }); return { accepted: false, reason, state: snapshot() }; };
    if (!event || !CHECKS.has(event.check)) return reject('unknown-check');
    if (!STATUSES.has(event.status)) return reject('unknown-status');
    if (cancelled && event.status !== 'pending') return reject('cancelled');
    const stage = STAGES.find(s => s.check === event.check);
    if (event.status === 'not-applicable' && !stageOptional(stage)) return reject('not-optional');
    if (event.check === 'inference.verified' && event.status === 'passed') {
      const d = event.detail ?? {};
      if (!(Number.isInteger(d.generatedTokens) && d.generatedTokens > 0)) return reject('inference-without-generated-tokens');
      if (typeof d.model !== 'string' || !d.model) return reject('inference-without-model-identity');
    }
    if (event.check === 'artifacts.verified' && event.status === 'passed') {
      const d = event.detail ?? {};
      if (!/^[0-9a-f]{64}$/i.test(d.sha256 ?? '')) return reject('artifact-without-sha256');
    }
    let progress = null;
    if (event.progress) {
      const { received, total } = event.progress;
      if (!(Number.isFinite(received) && received >= 0 && (total == null || (Number.isFinite(total) && total > 0 && received <= total)))) return reject('invalid-progress');
      progress = { received, total: total ?? null, fraction: total ? received / total : null };
    }
    checks[event.check] = { status: event.status, detail: event.detail ?? null, progress, at: now() };
    log.push({ at: now(), event, accepted: true });
    return { accepted: true, state: emit() };
  }

  /** Clear a failed check (and everything after it) so the host can retry. */
  function retry(check) {
    if (!CHECKS.has(check) || checks[check].status !== 'failed') return { accepted: false, reason: 'nothing-to-retry', state: snapshot() };
    const idx = STAGES.findIndex(s => s.check === check);
    for (const st of STAGES.slice(idx)) if (st.check) checks[st.check] = { status: 'pending', detail: null, progress: null, at: now() };
    cancelled = false;
    log.push({ at: now(), event: { retry: check }, accepted: true });
    return { accepted: true, state: emit() };
  }

  function cancel() {
    cancelled = true;
    for (const c of Object.values(checks)) if (c.status === 'running') c.status = 'pending';
    log.push({ at: now(), event: { cancel: true }, accepted: true });
    return emit();
  }

  return {
    apply, retry, cancel, snapshot,
    subscribe(fn) { listeners.add(fn); fn(snapshot()); return () => listeners.delete(fn); },
    get log() { return log.map(e => ({ ...e })); },
  };
}

/**
 * Proposed projection of the Aetherion Android RuntimeState (AIFT-Runtime #25/#31)
 * onto check events. Only states the service actually reports are mapped; READY
 * alone never implies verified inference.
 */
export const ANDROID_RUNTIME_STATE_HINTS = Object.freeze({
  DISCOVERING: { check: 'device.compatible', status: 'running' },
  PROVISIONING: { check: 'artifacts.verified', status: 'running' },
  LOADING: { check: 'runtime.started', status: 'running' },
  READY: { check: 'runtime.started', status: 'passed' },
  ERROR: { check: 'runtime.started', status: 'failed' },
});
