import test from 'node:test';
import assert from 'node:assert/strict';
import { recoveryReceipt, verifyRecovery } from '../scripts/recovery-receipt.mjs';

const version = '11111111-2222-3333-4444-555555555555';
const otherVersion = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const sourceCommit = 'a'.repeat(40);
const deployment = { versions: [{ version_id: version, percentage: 100 }] };
const health = { status: 'ok', service: 'aift-mcp-gateway', sourceCommit };

test('captures a single healthy fully deployed recovery version', () => {
  assert.deepEqual(recoveryReceipt(deployment, health), { version, sourceCommit });
});

test('rejects unknown, empty, malformed and split deployments', () => {
  for (const invalid of [null, {}, { versions: [] }, { versions: [{ version_id: 'bad', percentage: 100 }] },
    { versions: [{ version_id: version, percentage: 50 }] },
    { versions: [{ version_id: version, percentage: 50 }, { version_id: otherVersion, percentage: 50 }] }]) {
    assert.throws(() => recoveryReceipt(invalid, health), /Recovery baseline unavailable/);
  }
});

test('rejects wrong service, unhealthy and invalid source provenance', () => {
  for (const invalid of [null, {}, { ...health, status: 'error' }, { ...health, service: 'other' },
    { ...health, sourceCommit: 'UNSET' }, { ...health, sourceCommit: 'abcdef0' }]) {
    assert.throws(() => recoveryReceipt(deployment, invalid), /Recovery baseline unavailable/);
  }
});

test('requires exact recovery version and commit, not just a different commit', () => {
  const expected = recoveryReceipt(deployment, health);
  assert.deepEqual(verifyRecovery(expected, deployment, health), expected);
  assert.throws(() => verifyRecovery(expected, { versions: [{ version_id: otherVersion, percentage: 100 }] }, health), /differs/);
  assert.throws(() => verifyRecovery(expected, deployment, { ...health, sourceCommit: 'b'.repeat(40) }), /differs/);
});
