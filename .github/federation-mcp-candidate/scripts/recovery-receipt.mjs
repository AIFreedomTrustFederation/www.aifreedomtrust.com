import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SHA = /^[a-f0-9]{40}$/;
const VERSION = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

// Only a single fully deployed version is safe for an automatic rollback.
export function recoveryReceipt(deployment, health) {
  const versions = deployment?.versions;
  if (!Array.isArray(versions) || versions.length !== 1 ||
      versions[0]?.percentage !== 100 || !VERSION.test(versions[0]?.version_id ?? '')) {
    throw new Error('Recovery baseline unavailable: expected one 100% deployed Worker version');
  }
  if (health?.status !== 'ok' || health.service !== 'aift-mcp-gateway' ||
      !SHA.test(health.sourceCommit ?? '')) {
    throw new Error('Recovery baseline unavailable: invalid gateway health or source provenance');
  }
  return { version: versions[0].version_id, sourceCommit: health.sourceCommit };
}

export function verifyRecovery(expected, deployment, health) {
  const actual = recoveryReceipt(deployment, health);
  if (actual.version !== expected.version || actual.sourceCommit !== expected.sourceCommit) {
    throw new Error('Recovery verification failed: version or source commit differs from baseline');
  }
  return actual;
}

function read(path) { return JSON.parse(readFileSync(path, 'utf8')); }

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [mode, deploymentPath, healthPath, receiptPath] = process.argv.slice(2);
    if (mode !== 'capture' && mode !== 'verify') throw new Error('Expected capture or verify');
    const deployment = read(deploymentPath);
    const health = read(healthPath);
    const receipt = mode === 'capture' ? recoveryReceipt(deployment, health)
      : verifyRecovery(read(receiptPath), deployment, health);
    console.log(JSON.stringify(receipt));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
