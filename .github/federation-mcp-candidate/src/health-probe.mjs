import { isGitCommit, SERVICE, PROTOCOL } from './policy.mjs';
import { describeEmailCapability } from './email.mjs';
import { turnstilePublic } from './turnstile.mjs';

export async function evaluateGatewayHealth({
  env = {}, emailSender, callAccounts, callWorkspace, mcpApps = ['booksmith'], toolCount = 0,
  aetherionEngine = 'deterministic', aetherionHosted = { available: false }, now = Date.now(),
} = {}) {
  const optionalEmail = describeEmailCapability(emailSender, env, { now });
  let identityStoreStatus = 'unavailable';
  let workspaceBackendStatus = 'unavailable';
  try { const r = await callAccounts(env, 'health', {}); if (r && r.ok === true) identityStoreStatus = 'ok'; } catch { identityStoreStatus = 'unavailable'; }
  try { const r = await callWorkspace(env, '__health_probe__', 'health', {}); if (r && r.ok === true) workspaceBackendStatus = 'ok'; } catch { workspaceBackendStatus = 'unavailable'; }
  const coreOperational = identityStoreStatus === 'ok' && workspaceBackendStatus === 'ok' && Number(toolCount) > 0;
  const sha = env.SOURCE_COMMIT;
  return {
    httpStatus: coreOperational ? 200 : 503,
    body: {
      status: coreOperational ? 'ok' : 'degraded', service: SERVICE, protocol: PROTOCOL,
      sourceCommit: isGitCommit(sha) ? sha : 'UNSET',
      provenance: isGitCommit(sha) ? { repository: env.SOURCE_REPOSITORY || 'AIFreedomTrustFederation/www.aifreedomtrust.com', commit_sha: sha } : null,
      mcp: { transport: 'streamable-http', apps: [...mcpApps], tools: toolCount },
      email: { verification: 'single-use-link', recovery: 'verified-email-link', delivery: emailSender?.configured ? 'configured' : 'not_configured', commissioning: optionalEmail.commissioningStatus, destinationGate: env.EMAIL_DESTINATION_GATE === 'cloudflare' ? 'cloudflare-verified' : 'none' },
      identity: { turnstile: turnstilePublic(env).state, nativeOnboarding: env.NATIVE_IDENTITY_ONBOARDING === 'disabled' ? 'disabled' : 'recovery-key-enabled' },
      app: { web: '/', aetherion: aetherionEngine, aetherionHosted, exports: ['markdown', 'epub', 'docx', 'pdf'], illustrations: 'author-supplied-jpeg' },
      capabilities: {
        coreMcp: {
          status: coreOperational ? 'operational' : 'degraded',
          runtimeProbes: { identityStore: identityStoreStatus, workspaceBackend: workspaceBackendStatus, registeredTools: toolCount },
          transport: 'streamable-http', apps: [...mcpApps], tools: toolCount, exports: ['markdown', 'epub', 'docx', 'pdf'], aetherionHosted: Boolean(aetherionHosted?.available),
        },
        optionalEmail,
      },
    },
  };
}
