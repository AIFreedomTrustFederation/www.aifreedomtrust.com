#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
export async function runLiveCoreMcpVerification({ baseUrl, expectedCommit, fetchImpl = globalThis.fetch } = {}) {
  if (!baseUrl || !/^[0-9a-f]{40}$/.test(String(expectedCommit || ''))) throw new Error('invalid_live_probe_arguments');
  const base = baseUrl.replace(/\/+$/, '');
  const healthRes = await fetchImpl(`${base}/health`);
  const health = await healthRes.json();
  if (!healthRes.ok || health.status !== 'ok' || health.sourceCommit !== expectedCommit) throw new Error('health_provenance_failed');
  const probes = health.capabilities?.coreMcp?.runtimeProbes;
  if (health.capabilities?.coreMcp?.status !== 'operational' || probes?.identityStore !== 'ok' || probes?.workspaceBackend !== 'ok') throw new Error('core_mcp_runtime_probes_failed');
  if (health.capabilities?.optionalEmail?.failClosed !== true) throw new Error('optional_email_fail_closed_missing');
  const emailRegRes = await fetchImpl(`${base}/accounts/v1/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: `probe-mail-${randomBytes(4).toString('hex')}`, password: `Probe-${randomBytes(12).toString('hex')}!A1`, email: 'probe@example.com' }) });
  const emailRegBody = await emailRegRes.json();
  if (emailRegRes.status !== 503 || !['email_sender_unavailable', 'email_sender_misconfigured', 'email_delivery_unreachable'].includes(emailRegBody.code)) throw new Error('email_fail_closed_probe_failed');
  const username = `probe-core-${randomBytes(4).toString('hex')}`;
  const password = `Core-${randomBytes(12).toString('hex')}!A1`;
  let bearer = null;
  try {
    const regRes = await fetchImpl(`${base}/accounts/v1/register-native`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
    const regBody = await regRes.json();
    if (regRes.status !== 201 || !regBody.recoveryKey) throw new Error('native_register_failed');
    const loginRes = await fetchImpl(`${base}/accounts/v1/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
    const loginBody = await loginRes.json();
    if (!loginRes.ok || !loginBody.token) throw new Error('native_login_failed');
    bearer = loginBody.token;
    const mcpCall = async (id, method, params = {}) => {
      const r = await fetchImpl(`${base}/mcp/booksmith`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}` }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
      const j = await r.json();
      if (!r.ok || j.error) throw new Error(`mcp_${method}_failed`);
      return j.result;
    };
    const init = await mcpCall(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'aift-core-live-probe' } });
    const listed = await mcpCall(2, 'tools/list', {});
    const books = await mcpCall(3, 'tools/call', { name: 'booksmith.list_books', arguments: {} });
    if (!init?.serverInfo?.name || !Array.isArray(listed?.tools) || listed.tools.length < 20 || !books) throw new Error('mcp_behavioral_assertions_failed');
    return { verified: true, sourceCommit: expectedCommit, runtimeProbes: probes, emailRegistrationStatus: emailRegRes.status, mcpToolsVerified: listed.tools.length };
  } finally {
    if (bearer) await fetchImpl(`${base}/accounts/v1/delete`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}` }, body: JSON.stringify({ password }) }).catch(() => {});
  }
}
if (import.meta.url === `file://${process.argv[1]}`) {
  runLiveCoreMcpVerification({ baseUrl: process.env.GATEWAY_URL || process.argv[2], expectedCommit: process.env.GITHUB_SHA || process.argv[3] }).then((r) => console.log(JSON.stringify(r))).catch((e) => { console.error(e.message); process.exit(1); });
}
