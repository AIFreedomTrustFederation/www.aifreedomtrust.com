// Read-only public Federation status, never inferred by the model.
export const SCHEMA = 'aift.federation.public-evidence.v1';
const REPOS = ['AI-Freedom-Trust', 'AIFT-Genesis', 'AIFT-OS', 'AIFT-Runtime', 'AIFT-Forge', 'VPS', 'www.aifreedomtrust.com'];
const ORG = 'https://github.com/AIFreedomTrustFederation/';
const sha = /^[a-f0-9]{40}$/;
const number = n => Number.isSafeInteger(n) && n > 0;
const status = ['queued', 'in_progress', 'completed', 'requested', 'waiting', 'pending'];
const conclusions = [null, 'success', 'failure', 'neutral', 'cancelled', 'skipped', 'timed_out', 'action_required', 'stale', 'startup_failure'];

export function isFederationStatus(query) {
  const q = String(query).trim().toLowerCase();
  return /\b(status|health|progress|update)\b/.test(q) &&
    /\b(federation|ai freedom trust|aift)\b/.test(q) &&
    !/\b(merge|deploy|delete|push|change|fix|approve|restart|stop|start)\b/.test(q);
}

export function formatEvidence(doc) {
  if (doc?.schema !== SCHEMA || typeof doc.observed_at !== 'string' ||
      !Number.isFinite(Date.parse(doc.observed_at)) || typeof doc.cached !== 'boolean' ||
      !Array.isArray(doc.repositories) || doc.repositories.length !== REPOS.length) throw new Error('Invalid evidence response');
  const rows = new Map(doc.repositories.map(r => [r?.repository, r]));
  if (rows.size !== REPOS.length || REPOS.some(r => !rows.has(r))) throw new Error('Invalid evidence scope');
  const lines = ['Federation status — public GitHub evidence', 'Observed: ' + doc.observed_at + (doc.cached ? ' (cached)' : ''), 'Scope: seven core public repositories; main only.'];
  for (const repo of REPOS) {
    const r = rows.get(repo); const url = ORG + repo;
    const validSha = typeof r.main_sha === 'string' && sha.test(r.main_sha);
    lines.push('', repo, 'Main: ' + (validSha ? r.main_sha.slice(0,12) + ' · ' + url + '/commit/' + r.main_sha : 'unknown'));
    const p = r.pull_requests;
    if (p && Array.isArray(p.numbers) && p.numbers.length <= 100 && p.numbers.every(number) && typeof p.possibly_truncated === 'boolean') {
      lines.push('Open PRs targeting main: ' + (p.possibly_truncated ? 'at least ' : '') + p.numbers.length +
        (p.numbers.length ? ' (' + p.numbers.slice(0,10).map(n => '#' + n).join(', ') + (p.numbers.length > 10 ? ', …' : '') + ')' : '') + ' · ' + url + '/pulls');
    } else lines.push('Open PRs: unknown');
    const w = r.workflow_runs;
    if (validSha && w && Array.isArray(w.runs) && w.runs.length <= 30 &&
        Number.isSafeInteger(w.total) && w.total >= w.runs.length &&
        typeof w.truncated === 'boolean' && w.runs.every(x => number(x?.id) && status.includes(x.status) && conclusions.includes(x.conclusion))) {
      const counts = {};
      for (const run of w.runs) { const k = run.conclusion || run.status; counts[k] = (counts[k] || 0) + 1; }
      lines.push('Exact-main workflows: ' + (w.runs.length ? Object.entries(counts).map(([k,v]) => v + ' ' + k).join(', ') : 'no runs observed (not a pass)') +
        (w.truncated ? ' · partial results' : '') + ' · ' + url + '/actions');
      for (const run of w.runs.filter(x => ['failure','timed_out','action_required','startup_failure','cancelled','stale'].includes(x.conclusion)).slice(0,5)) lines.push('  ' + run.conclusion + ': ' + url + '/actions/runs/' + run.id);
    } else lines.push('Exact-main workflows: unknown');
  }
  lines.push('', 'These are observations, not required-check clearance, deployment proof or physical acceptance. Private repositories are excluded.');
  return lines.join('\n');
}

export function snapshotStatus(registry, state) {
  const count = Array.isArray(registry?.apps) ? registry.apps.length : 'unknown';
  const statuses = Object.entries(registry?.byStatus || {}).map(([k,v]) => v + ' ' + k).join(', ');
  return ['Federation status — bundled registry snapshot (NOT live GitHub data)',
    'Registry date: ' + (registry?.asOf || 'unknown'), 'Applications: ' + count + (statuses ? ' · ' + statuses : ''),
    'Browser network: ' + (state?.online ? 'online' : 'offline or unknown'),
    'Local Aetherion: ' + (state?.aetherion || 'unknown'),
    'Live repository heads, PRs, CI and deployment: unknown. Pair with an updated Aetherion gateway to retrieve public GitHub evidence.'].join('\n');
}
