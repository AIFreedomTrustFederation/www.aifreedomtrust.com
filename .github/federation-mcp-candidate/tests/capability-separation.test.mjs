import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEmailSender, describeEmailCapability } from '../src/email.mjs';
import { buildGatedEmailSender } from '../src/email-destinations.mjs';
import { handleRpcMessage } from '../src/mcp.mjs';

test('optional email capability reports uncommissioned/misconfigured and fails closed without blocking core MCP', async () => {
  const uncommissionedSender = buildGatedEmailSender({});
  const uncommissionedCap = describeEmailCapability(uncommissionedSender, {});
  assert.equal(uncommissionedCap.capability, 'optional_email');
  assert.equal(uncommissionedCap.status, 'uncommissioned');
  assert.equal(uncommissionedCap.failClosed, true);
  assert.equal(uncommissionedCap.deliveryMode, 'disabled_fail_closed');
  await assert.rejects(() => uncommissionedSender.send({ to: 'author@example.com', subject: 'x', text: 'y' }), /email delivery is not configured/);

  // Webhook URL without signing secret or bearer token fails closed as misconfigured
  const misconfiguredEnv = { EMAIL_WEBHOOK_URL: 'https://mail.aifreedomtrust.com/v1/send' };
  const misconfiguredSender = buildGatedEmailSender(misconfiguredEnv);
  const misconfiguredCap = describeEmailCapability(misconfiguredSender, misconfiguredEnv);
  assert.equal(misconfiguredCap.status, 'misconfigured');
  assert.equal(misconfiguredCap.failClosed, true);
  await assert.rejects(() => misconfiguredSender.send({ to: 'author@example.com', subject: 'x', text: 'y' }), /email delivery is not configured correctly/);

  // Properly configured HTTPS webhook + secret reports configured
  const configuredEnv = {
    EMAIL_WEBHOOK_URL: 'https://mail.aifreedomtrust.com/v1/send',
    EMAIL_WEBHOOK_SECRET: 'test-signing-secret-32-chars-minimum',
  };
  const configuredSender = buildEmailSender(configuredEnv);
  const configuredCap = describeEmailCapability(configuredSender, configuredEnv);
  assert.equal(configuredCap.status, 'configured');
  assert.equal(configuredCap.failClosed, true);
  assert.equal(configuredCap.deliveryMode, 'federation_webhook');

  // Core MCP JSON-RPC initialize & tools/list operate independently of email commissioning
  const initRes = await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, {
    auth: { accountId: 'acc-1', scopes: ['booksmith:read'] },
    callTool: async () => ({}),
  });
  assert.equal(initRes.status, 200);
  assert.equal(initRes.body.result.serverInfo.name, 'aift-mcp-gateway');

  const listRes = await handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, {
    auth: { accountId: 'acc-1', scopes: ['booksmith:read'] },
    callTool: async () => ({}),
  });
  assert.equal(listRes.status, 200);
  assert.ok(Array.isArray(listRes.body.result.tools) && listRes.body.result.tools.length >= 20);
});
