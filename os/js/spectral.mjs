// Aetherion SpectralPhase parity (AIFT-Runtime #31).
// Symbolic presentation only: never authorization, health or runtime policy.
const phases = [
  ['Blackshift', 'Origin', '#000000', '#BFC3D1'],
  ['Redshift', 'Foundation', '#B00020', '#FF8091'],
  ['Sacral', 'Creation', '#D94A00', '#FFA36C'],
  ['Solar', 'Sovereignty', '#E5B900', '#FFDC65'],
  ['Greenshift', 'Federation', '#00852C', '#62ED96'],
  ['Blueshift', 'Expression', '#0047CC', '#83B5FF'],
  ['Indigo', 'Intelligence', '#24118F', '#B5A9FF'],
  ['Purpleshift', 'Emergence', '#800080', '#E5A3FF'],
  ['Whiteshift', 'Unity', '#FFFFFF', '#FFFFFF'],
];
export const SPECTRUM = Object.freeze(phases.map(([name, movement, pigment, ink]) =>
  Object.freeze({ id: name === 'Purpleshift' ? 'violet' : name.toLowerCase(), name, movement, pigment, ink })));
export const CROWN_TO_ROOT = Object.freeze([...SPECTRUM].reverse());
export const PHASE = Object.freeze(Object.fromEntries(SPECTRUM.map(p => [p.id, p])));
export function runtimePhase(state) {
  switch (state) {
    case 'ready': return PHASE.greenshift;
    case 'loading': return PHASE.solar;
    case 'error': case 'blocked': return PHASE.redshift;
    default: return PHASE.blackshift;
  }
}
// This is the observed gateway stream, not a claim about other devices.
export function generationPhase(observedToken, aborted, authorized) {
  return observedToken && !aborted && authorized ? PHASE.blueshift : null;
}
export function addSpectrumStops(gradient) {
  CROWN_TO_ROOT.forEach((p, i) => gradient.addColorStop(i / (CROWN_TO_ROOT.length - 1), p.pigment));
  return gradient;
}
