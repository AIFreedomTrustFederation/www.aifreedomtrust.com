import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AccountsLogic } from '../src/accounts.mjs';
import { WorkspaceLogic } from '../src/workspace.mjs';
import { buildEmailSender, FetchEmailSender, describeEmailCapability } from '../src/email.mjs';
import { buildGatedEmailSender } from '../src/email-destinations.mjs';
import { evaluateGatewayHealth } from '../src/health-probe.mjs';
import { handleRpcMessage } from '../src/mcp.mjs';
import { TOOL_NAMES, findTool, executeTool } from '../src/tools.mjs';
import { signCorePromotionAuthorization, verifyCorePromotionAuthorization } from '../scripts/verify-core-promotion.mjs';
import { recoveryReceipt, verifyRecovery } from '../scripts/recovery-receipt.mjs';

function makeStorage() {
  const db = new DatabaseSync(':memory:');
  const sql = { exec(q, ...a) { const s = db.prepare(q); if (/^SELECT/i.test(q)) return { toArray: () => s.all(...a) }; s.run(...a); return { toArray: () => [] }; } };
  return { sql, transactionSync(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}
const COMMIT_A = '113216bc268dce662289944bd68ef9208cbcdbc0';
const COMMIT_B = '9bf35b2d3b8b0a4fbc6468aea6b68ef95487367c';
const GATEWAY_URL = 'https://aift-mcp-gateway.aifreedomtrust.workers.dev';

test('V20.2 (1 & 3): native onboarding, login, authenticated MCP initialize/list/tool op, and recovery without email while email routes fail closed 503', async () => {
  const accounts = new AccountsLogic(makeStorage(), { iterations: 100000, ttlMs: 3600_000, emailSender: buildGatedEmailSender({}), emailBaseUrl: 'https://booksmith.aifreedomtrust.com' });
  const workspace = new WorkspaceLogic(makeStorage());
  await assert.rejects(() => accounts.register({ username: 'emailuser', password: 'StrongPassword!1234', email: 'author@example.com' }, '127.0.0.1'), (e) => e.status === 503 && e.code === 'email_sender_unavailable');
  await assert.rejects(() => accounts.forgotPassword({ email: 'author@example.com' }, '127.0.0.1'), (e) => e.status === 503 && e.code === 'email_sender_unavailable');
  await assert.rejects(() => accounts.resendVerification({ email: 'author@example.com' }, '127.0.0.1'), (e) => e.status === 503 && e.code === 'email_sender_unavailable');
  const reg = await accounts.registerNative({ username: 'native-author', password: 'InitialPassword!1234' }, '127.0.0.1');
  assert.equal(reg.email, null);
  assert.match(reg.recoveryKey, /^[A-Za-z0-9_-]{43}$/);
  const session = await accounts.login({ username: 'native-author', password: 'InitialPassword!1234' }, '127.0.0.1');
  const auth = await accounts.authorize(session.token);
  const callTool = async (name, args, a) => executeTool(findTool(name), workspace, args ?? {}, a.scopes);
  assert.equal((await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'aift-v20-2-probe' } } }, { auth, callTool })).status, 200);
  const listed = await handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, { auth, callTool });
  assert.ok(listed.body.result.tools.length >= 20);
  assert.equal((await handleRpcMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'booksmith.create_book', arguments: { title: 'Aetherion Second Genesis', description: 'Native Core MCP Verification' } } }, { auth, callTool })).status, 200);
  const books = await handleRpcMessage({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'booksmith.list_books', arguments: {} } }, { auth, callTool });
  assert.ok(JSON.stringify(books.body.result).includes('Aetherion Second Genesis'));
  const recovered = await accounts.recoverPassword({ recoveryKey: reg.recoveryKey, newPassword: 'RotatedPassword!5678' }, '127.0.0.1');
  assert.equal(recovered.changed, true);
  await assert.rejects(() => accounts.authorize(session.token), (err) => err.code === 'token_revoked');
  assert.equal((await accounts.login({ username: 'native-author', password: 'RotatedPassword!5678' }, '127.0.0.1')).username, 'native-author');
});

test('V20.2 (1, 2 & 5): runtime health probes detect unavailable identity/workspace backends, distinguish configured vs commissioned email, and fail closed on unreachable webhook', async () => {
  const accounts = new AccountsLogic(makeStorage(), { iterations: 100000, emailSender: buildGatedEmailSender({}) });
  const workspace = new WorkspaceLogic(makeStorage());
  const healthy = await evaluateGatewayHealth({ env: { SOURCE_COMMIT: COMMIT_A }, emailSender: buildGatedEmailSender({}), callAccounts: async () => accounts.health(), callWorkspace: async () => workspace.health(), toolCount: TOOL_NAMES.length });
  assert.equal(healthy.httpStatus, 200);
  assert.equal(healthy.body.capabilities.coreMcp.status, 'operational');
  const noAcc = await evaluateGatewayHealth({ env: { SOURCE_COMMIT: COMMIT_A }, emailSender: buildGatedEmailSender({}), callAccounts: async () => { throw new Error('down'); }, callWorkspace: async () => workspace.health(), toolCount: TOOL_NAMES.length });
  assert.equal(noAcc.httpStatus, 503);
  assert.equal(noAcc.body.capabilities.coreMcp.runtimeProbes.identityStore, 'unavailable');
  const noWs = await evaluateGatewayHealth({ env: { SOURCE_COMMIT: COMMIT_A }, emailSender: buildGatedEmailSender({}), callAccounts: async () => accounts.health(), callWorkspace: async () => { throw new Error('down'); }, toolCount: TOOL_NAMES.length });
  assert.equal(noWs.httpStatus, 503);
  assert.equal(noWs.body.capabilities.coreMcp.runtimeProbes.workspaceBackend, 'unavailable');
  const webhookEnv = { SOURCE_COMMIT: COMMIT_A, EMAIL_WEBHOOK_URL: 'https://mail.aifreedomtrust.com/v1/send', EMAIL_WEBHOOK_SECRET: 'secret-value-for-test-only-32chars' };
  const cfgSender = buildEmailSender(webhookEnv);
  assert.equal(describeEmailCapability(cfgSender, webhookEnv).status, 'configured_unverified');
  assert.equal(describeEmailCapability(cfgSender, { ...webhookEnv, EMAIL_COMMISSIONED: 'verified' }).commissioningStatus, 'missing_evidence');
  const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
  assert.equal(describeEmailCapability(cfgSender, { ...webhookEnv, EMAIL_COMMISSIONED: 'verified', EMAIL_COMMISSIONING_COMMIT: COMMIT_A, EMAIL_COMMISSIONING_REVIEWER: 'rev', EMAIL_COMMISSIONING_VERIFIED_AT: '2026-12-16T00:00:00.000Z' }, { now: nowMs }).commissioningStatus, 'stale_evidence');
  assert.equal(describeEmailCapability(cfgSender, { ...webhookEnv, EMAIL_COMMISSIONED: 'verified', EMAIL_COMMISSIONING_COMMIT: COMMIT_B, EMAIL_COMMISSIONING_REVIEWER: 'rev', EMAIL_COMMISSIONING_VERIFIED_AT: '2026-12-18T11:55:00.000Z' }, { now: nowMs }).commissioningStatus, 'stale_evidence');
  const accUnreach = new AccountsLogic(makeStorage(), { iterations: 100000, emailSender: new FetchEmailSender({ url: 'https://mail.aifreedomtrust.com/v1/send', secret: 'test-secret-32-chars-minimum-1234', fetchImpl: async () => { throw new Error('ECONNREFUSED'); } }), emailBaseUrl: 'https://booksmith.aifreedomtrust.com' });
  await assert.rejects(() => accUnreach.register({ username: 'unreachable-test', password: 'StrongPassword!1234', email: 'test@example.com' }, '127.0.0.1'), (e) => e.status === 503 && e.code === 'email_delivery_unreachable');
});

test('V20.2 (4 & 5): core_mcp_only promotion enforces canonical Monolithic0de Ed25519 lease, denies expired/revoked/wrong-revision/wrong-target/rogue-key, and verifies rollback receipts', () => {
  const steward = generateKeyPairSync('ed25519');
  const stewardPub = steward.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const stewardPriv = steward.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const rogue = generateKeyPairSync('ed25519');
  const roguePub = rogue.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const roguePriv = rogue.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const payload = { schema: 'aift.monolithic0de.mcp-core-promotion.v1', profile: 'core_mcp_only', leaseId: 'm0-mcp-core-001', fencingToken: 1, ttlSeconds: 600, issuedAt: '2026-12-18T12:00:00.000Z', expiresAt: '2026-12-18T12:10:00.000Z', expectedCommit: COMMIT_A, deploymentTarget: GATEWAY_URL, steward: 'aifreedomtrust@gmail.com', stewardPolicyRef: 'https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/issues/82#issuecomment-7855360037' };
  const bundle = signCorePromotionAuthorization(payload, { privateKeyPem: stewardPriv, publicKeyPem: stewardPub });
  assert.equal(verifyCorePromotionAuthorization(bundle, { pinnedStewardPublicKeyPem: stewardPub, expectedCommit: COMMIT_A, expectedDeploymentTarget: GATEWAY_URL, now: '2026-12-18T12:05:00.000Z' }).verified, true);
  assert.throws(() => verifyCorePromotionAuthorization(bundle, { pinnedStewardPublicKeyPem: stewardPub, expectedCommit: COMMIT_A, expectedDeploymentTarget: GATEWAY_URL, now: '2026-12-18T12:10:01.000Z' }), /authorization_lease_expired/);
  assert.throws(() => verifyCorePromotionAuthorization(bundle, { pinnedStewardPublicKeyPem: stewardPub, expectedCommit: COMMIT_A, expectedDeploymentTarget: GATEWAY_URL, revokedLeaseIds: new Set(['m0-mcp-core-001']), now: '2026-12-18T12:05:00.000Z' }), /authorization_lease_revoked/);
  assert.throws(() => verifyCorePromotionAuthorization(bundle, { pinnedStewardPublicKeyPem: stewardPub, expectedCommit: COMMIT_B, expectedDeploymentTarget: GATEWAY_URL, now: '2026-12-18T12:05:00.000Z' }), /authorization_commit_mismatch/);
  assert.throws(() => verifyCorePromotionAuthorization(bundle, { pinnedStewardPublicKeyPem: stewardPub, expectedCommit: COMMIT_A, expectedDeploymentTarget: 'https://other.workers.dev', now: '2026-12-18T12:05:00.000Z' }), /authorization_target_mismatch/);
  assert.throws(() => verifyCorePromotionAuthorization(signCorePromotionAuthorization(payload, { privateKeyPem: roguePriv, publicKeyPem: roguePub }), { pinnedStewardPublicKeyPem: stewardPub, expectedCommit: COMMIT_A, expectedDeploymentTarget: GATEWAY_URL, now: '2026-12-18T12:05:00.000Z' }), /authorization_key_untrusted/);
  const prevDep = { versions: [{ version_id: '11111111-2222-3333-4444-555555555555', percentage: 100 }] };
  const prevHealth = { status: 'ok', service: 'aift-mcp-gateway', sourceCommit: COMMIT_B };
  const baseline = recoveryReceipt(prevDep, prevHealth);
  assert.deepEqual(verifyRecovery(baseline, prevDep, prevHealth), baseline);
  assert.throws(() => verifyRecovery(baseline, prevDep, { ...prevHealth, sourceCommit: COMMIT_A }), /Recovery verification failed/);
});
