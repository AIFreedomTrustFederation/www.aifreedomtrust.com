#!/usr/bin/env node
import { createHash, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';
export const MAX_LEASE_TTL_SECONDS = 600;
const COMMIT_RE = /^[0-9a-f]{40}$/;
export function canonicalJson(v) { if (v === null || typeof v !== 'object') return JSON.stringify(v); if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`; return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`; }
export function sha256Hex(v) { return createHash('sha256').update(Buffer.from(String(v), 'utf8')).digest('hex'); }
export function signCorePromotionAuthorization(payload, { privateKeyPem, publicKeyPem }) {
  return { payload, signature: { algorithm: 'ed25519', keyFingerprint: sha256Hex(publicKeyPem), signatureBase64: cryptoSign(null, Buffer.from(canonicalJson(payload), 'utf8'), privateKeyPem).toString('base64') } };
}
export function verifyCorePromotionAuthorization(bundle, { pinnedStewardPublicKeyPem, expectedCommit, expectedDeploymentTarget, revokedLeaseIds = new Set(), now = Date.now() } = {}) {
  if (!pinnedStewardPublicKeyPem || !String(pinnedStewardPublicKeyPem).includes('BEGIN PUBLIC KEY')) throw new Error('steward_trust_root_missing');
  if (!bundle || typeof bundle !== 'object' || !bundle.payload || !bundle.signature) throw new Error('authorization_bundle_invalid');
  const p = bundle.payload;
  if (p.schema !== 'aift.monolithic0de.mcp-core-promotion.v1') throw new Error('authorization_schema_invalid');
  if (p.profile !== 'core_mcp_only') throw new Error('authorization_profile_invalid');
  if (!COMMIT_RE.test(String(expectedCommit || '')) || p.expectedCommit !== expectedCommit) throw new Error('authorization_commit_mismatch');
  if (!expectedDeploymentTarget || p.deploymentTarget !== expectedDeploymentTarget) throw new Error('authorization_target_mismatch');
  if (typeof p.steward !== 'string' || p.steward.trim().length < 3) throw new Error('authorization_steward_missing');
  if (typeof p.stewardPolicyRef !== 'string' || !/^https:\/\/github\.com\/AIFreedomTrustFederation\//.test(p.stewardPolicyRef)) throw new Error('authorization_steward_policy_ref_invalid');
  if (typeof p.leaseId !== 'string' || p.leaseId.trim().length < 6) throw new Error('authorization_lease_id_invalid');
  if (revokedLeaseIds.has(p.leaseId)) throw new Error('authorization_lease_revoked');
  if (!Number.isInteger(p.fencingToken) || p.fencingToken < 1) throw new Error('authorization_fencing_invalid');
  if (!Number.isInteger(p.ttlSeconds) || p.ttlSeconds < 1 || p.ttlSeconds > MAX_LEASE_TTL_SECONDS) throw new Error('authorization_ttl_out_of_bounds');
  const issuedMs = Date.parse(p.issuedAt || ''); const expiresMs = Date.parse(p.expiresAt || '');
  if (!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs) || (expiresMs - issuedMs) !== p.ttlSeconds * 1000) throw new Error('authorization_window_invalid');
  const nowMs = typeof now === 'number' ? now : Date.parse(now);
  if (!Number.isFinite(nowMs) || nowMs < issuedMs - 5000) throw new Error('authorization_not_yet_active');
  if (nowMs > expiresMs) throw new Error('authorization_lease_expired');
  const sig = bundle.signature;
  if (sig.algorithm !== 'ed25519' || !sig.signatureBase64) throw new Error('authorization_signature_invalid');
  if (sig.keyFingerprint !== sha256Hex(pinnedStewardPublicKeyPem)) throw new Error('authorization_key_untrusted');
  if (!cryptoVerify(null, Buffer.from(canonicalJson(p), 'utf8'), pinnedStewardPublicKeyPem, Buffer.from(String(sig.signatureBase64), 'base64'))) throw new Error('authorization_signature_verification_failed');
  return { verified: true, leaseId: p.leaseId, fencingToken: p.fencingToken, expectedCommit: p.expectedCommit, deploymentTarget: p.deploymentTarget, stewardPolicyRef: p.stewardPolicyRef, expiresAt: p.expiresAt };
}
if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const rawBundle = process.env.MCP_CORE_PROMOTION_AUTHORIZATION_JSON || '';
    if (!rawBundle.trim()) throw new Error('authorization_bundle_missing');
    console.log(JSON.stringify(verifyCorePromotionAuthorization(JSON.parse(rawBundle), {
      pinnedStewardPublicKeyPem: process.env.MCP_STEWARD_TRUST_ROOT_PEM || '',
      expectedCommit: process.env.GITHUB_SHA || '', expectedDeploymentTarget: process.env.GATEWAY_URL || '',
      revokedLeaseIds: new Set(String(process.env.MCP_REVOKED_LEASE_IDS || '').split(',').map((s) => s.trim()).filter(Boolean)),
    })));
  } catch (err) { console.error(`Core promotion authorization denied: ${err.message}`); process.exit(1); }
}
