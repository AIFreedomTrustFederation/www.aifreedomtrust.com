// AIFT Federation MCP gateway — Worker entry point (aift-mcp/0.1).
// Service: aift-mcp-gateway. Deployed via .github/workflows/federation-mcp-deploy.yml
// with the same commissioning discipline as aift-federation-verifier.
//
// Surface:
//   GET  /health                     — provenance + capability summary (public)
//   POST /accounts/v1/register       — {username, password} -> account
//   POST /accounts/v1/login          — {username, password} -> bearer token
//   POST /accounts/v1/logout         — revoke the presented token (bearer)
//   POST /accounts/v1/delete         — delete account (password confirmation) + purge workspace
//   GET  /accounts/v1/me             — token/account summary (bearer)
//   POST /mcp/booksmith              — MCP Streamable HTTP (JSON-RPC 2.0, bearer)
//   GET  /mcp/booksmith              — 405 (no server-initiated streams)
//   DEL  /mcp/booksmith              — client-side session termination
//   POST /aetherion/v1/message       — Aetherion conversation (bearer); every action
//                                      runs as a scoped Booksmith tool call
//   GET  /, /app.js, /app.css        — the public Booksmith AI web app (same origin,
//                                      strict CSP; it is itself an MCP client)
//
// Storage: two Durable Object namespaces with SQLite storage.
//   AccountStore   (idFromName('accounts:v1'))  — accounts, hashed tokens, lockouts
//   WorkspaceStore (idFromName('author:<id>'))  — ONE author's books/chapters/
//     revisions/sources/citations/figures/jobs. Per-author objects are the
//     tenant isolation boundary: no code path can cross authors.
//
// Boundaries: no cookies, no CORS (the web app is served same-origin), no shell, no git, no filesystem, no
// arbitrary fetching, no access to any Federation-owned or founder-owned
// resource. The local Aetherion loopback gateway (127.0.0.1:8796) is never
// contacted by this worker.
import { DurableObject } from 'cloudflare:workers';
import { json, errBody, PolicyError, readBoundedJSON, SERVICE, PROTOCOL, isGitCommit, MAX_BODY } from './policy.mjs';
import { verifyTurnstile, turnstilePublic, turnstileCspSources, TURNSTILE_ACTIONS, TURNSTILE_ORIGIN } from './turnstile.mjs';
import { AccountsLogic, bearerFrom } from './accounts.mjs';
import { FuipProvider, providerConfig, fuipHttp } from './fuip-provider.mjs';
import { fuipBrowser, IDENTITY_ORIGIN } from './fuip-browser.mjs';
import { runFederationRp } from './fuip-rp.mjs';
import { buildGatedEmailSender } from './email-destinations.mjs';
import { WorkspaceLogic } from './workspace.mjs';
import { handleRpcMessage } from './mcp.mjs';
import { TOOL_NAMES, findTool, executeTool } from './tools.mjs';
import { converse, AETHERION_ENGINE } from './aetherion.mjs';
import { generateText, hostedEngine, hostedStatus, AI_CALLS_PER_HOUR, AI_WINDOW_MS } from './inference.mjs';
import { UI_ASSETS } from './ui-assets.mjs';

const UI_HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'cache-control': 'no-cache',
};

// The CSP gains https://challenges.cloudflare.com in script-src and frame-src
// only while Turnstile is enforced; nothing else changes (FIAM-03 III).
function uiHeaders(env) {
  const extra = turnstileCspSources(env);
  if (!extra) return UI_HEADERS;
  const csp = UI_HEADERS['content-security-policy'].replace("script-src 'self'", `script-src 'self'${extra}`) + `; frame-src ${TURNSTILE_ORIGIN}`;
  return { ...UI_HEADERS, 'content-security-policy': csp };
}

const MCP_APPS = new Set(['booksmith']);

function provenance(env) {
  const sha = env.SOURCE_COMMIT;
  return isGitCommit(sha) ? { repository: env.SOURCE_REPOSITORY || 'AIFreedomTrustFederation/www.aifreedomtrust.com', commit_sha: sha } : null;
}

function clientIp(request) {
  const h = request.headers.get('cf-connecting-ip');
  return typeof h === 'string' && h.length ? h.slice(0, 64) : 'unknown';
}

async function accountRpc(env, method, args) {
  const stub = env.ACCOUNTS.get(env.ACCOUNTS.idFromName('accounts:v1'));
  const res = await stub.fetch('https://accounts/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method, args }),
  });
  const body = await res.json();
  if (!res.ok) {
    throw new PolicyError(res.status, body.code || 'account_error', body.error || 'account store error');
  }
  return body;
}

async function callAccounts(env, method, args) {
  try {
    return await accountRpc(env, method, args);
  } catch (e) {
    if (e && e.name === 'PolicyError') throw e;
    throw new PolicyError(503, 'account_store_unavailable', 'the account store is temporarily unavailable');
  }
}

async function callWorkspace(env, accountId, method, args) {
  const stub = env.WORKSPACE.get(env.WORKSPACE.idFromName(`author:${accountId}`));
  try {
    const res = await stub.fetch('https://workspace/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method, args }),
    });
    const body = await res.json();
    if (!res.ok) {
      const e = new PolicyError(res.status, body.code || 'workspace_error', body.error || 'workspace error');
      if (body && body.current) e.current = body.current; // BOOKSMITH_CONFLICT must carry the fresh current record through the DO hop
      throw e;
    }
    return body;
  } catch (e) {
    if (e && e.name === 'PolicyError') throw e;
    throw new PolicyError(503, 'workspace_unavailable', 'the workspace store is temporarily unavailable');
  }
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;

  // /login is a stable, same-origin entry point to the existing account UI.
  // Never process credentials on plaintext transport outside local development.
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    if (method === 'GET' && (path === '/login' || path === '/') &&
        ['aift-mcp-gateway.aifreedomtrust.workers.dev', 'login.aifreedomtrust.com'].includes(url.hostname)) {
      return Response.redirect(`https://${url.hostname}${path}`, 308);
    }
    return json(errBody('https_required', 'HTTPS is required'), 400);
  }
  // Identity hostname never falls through to the legacy Booksmith UI/routes.
  if (url.origin === IDENTITY_ORIGIN && !path.startsWith('/identity/v1/')) {
    return fuipBrowser(request,env,(action,args)=>callAccounts(env,'fuip',{action,args,ip:clientIp(request)}),
      token=>verifyTurnstile(env,{token,action:'login',ip:clientIp(request)}));
  }
  if (['/federation/booksmith','/federation/booksmith/callback'].includes(path)) {
    const provider=providerConfig(env),c=provider?.booksmithClient;
    const call=(action,args)=>callAccounts(env,'fuip',{action,args,ip:clientIp(request)});
    const verify=token=>verifyTurnstile(env,{token,action:'login',ip:clientIp(request)});
    return runFederationRp(request,c?{enabled:true,origin:'https://booksmith.aifreedomtrust.com',path:'/federation/booksmith',redirectUri:'https://booksmith.aifreedomtrust.com/federation/booksmith/callback',title:'Booksmith AI — Federation sign-in',clientId:c.id,clientSecret:c.client_secret,resourceServerId:c.resource_server,resourceSecret:c.resource_secret,sessionKey:env.FUIP_BOOKSMITH_SESSION_KEY,audience:'aift-booksmith',tenant:'self',resource:'workspace',scope:'booksmith:read'}:null,
      req=>new URL(req.url).pathname.startsWith('/identity/v1/')?fuipHttp(req,env,call,body=>verify(body.turnstileToken)):fuipBrowser(req,env,call,verify),
      async ({access,subject})=>{
        const auth=await call('booksmith-resource',{access,subject});
        const result=await callWorkspace(env,auth.accountId,'invoke',{tool:'booksmith.list_books',arguments:{},scopes:auth.scopes});
        const books=result.structuredContent?.books;
        if(!Array.isArray(books))throw new Error('Booksmith resource unavailable');
        return books.length?books.slice(0,500).map(book=>String(book.title||book.slug||'Untitled')):['Your private library is empty.'];
      });
  }
  const assetPath = path === '/login' ? '/' : path;
  if (method === 'GET' && Object.prototype.hasOwnProperty.call(UI_ASSETS, assetPath)) {
    const asset = UI_ASSETS[assetPath];
    return new Response(asset.body, { status: 200, headers: { 'content-type': asset.type, ...uiHeaders(env), ...(assetPath === '/' ? { 'cache-control': 'no-store' } : {}), ...(url.protocol === 'https:' ? { 'strict-transport-security': 'max-age=31536000' } : {}) } });
  }

  if (path === '/aetherion/v1/message') {
    if (method !== 'POST') return json(errBody('method_not_allowed', 'POST a {message, context} object with a bearer token'), 405, { allow: 'POST' });
    const bearer = bearerFrom(request);
    const auth = await callAccounts(env, 'authorize', { bearer });
    const body = await readBoundedJSON(request, 16384);
    const callTool = async (name, args) => {
      const r = await callWorkspace(env, auth.accountId, 'invoke', { tool: name, arguments: args, scopes: auth.scopes });
      return r.structuredContent;
    };
    // Hosted drafting: only for an authorized author, after spending that
    // author's hourly budget in their own Durable Object.
    const generate = hostedStatus(env).available ? async (messages) => {
      await callWorkspace(env, auth.accountId, 'ai_budget', {});
      return generateText(env, messages);
    } : null;
    return json(await converse({ message: body.message, context: body.context ?? {} }, callTool, { generate, engine: hostedEngine(env) }));
  }

  if (path === '/health' && method === 'GET') {
    const emailSender = buildGatedEmailSender(env);
    return json({
      status: 'ok', service: SERVICE, protocol: PROTOCOL,
      sourceCommit: isGitCommit(env.SOURCE_COMMIT) ? env.SOURCE_COMMIT : 'UNSET',
      provenance: provenance(env),
      mcp: { transport: 'streamable-http', apps: [...MCP_APPS], tools: TOOL_NAMES.length },
      email: { verification: 'single-use-link', recovery: 'verified-email-link', delivery: emailSender.configured ? 'configured' : 'not_configured', destinationGate: env.EMAIL_DESTINATION_GATE === 'cloudflare' ? 'cloudflare-verified' : 'none' },
      identity: { turnstile: turnstilePublic(env).state },
      app: { web: '/', aetherion: AETHERION_ENGINE, aetherionHosted: hostedStatus(env), exports: ['markdown', 'epub', 'docx', 'pdf'], illustrations: 'author-supplied-jpeg' },
    });
  }

  if (path.startsWith('/identity/v1/')) {
    return fuipHttp(request,env,(action,args)=>callAccounts(env,'fuip',{action,args,ip:clientIp(request)}),
      body=>verifyTurnstile(env,{token:body.turnstileToken,action:'login',ip:clientIp(request)}));
  }

  if (path.startsWith('/accounts/v1/')) {
    const action = path.slice('/accounts/v1/'.length);
    if (action === 'me' && method === 'GET') {
      const bearer = bearerFrom(request);
      return json(await callAccounts(env, 'me', { bearer }));
    }
    if (action === 'sessions' && method === 'GET') {
      return json(await callAccounts(env, 'sessions', { bearer: bearerFrom(request) }));
    }
    if (action === 'config' && method === 'GET') return json({ turnstile: turnstilePublic(env) });
    if (method !== 'POST') return json(errBody('method_not_allowed', 'use POST for account actions'), 405);
    // Two 1024-character passwords can require up to 12 KiB of JSON escapes.
    const body = await readBoundedJSON(request, action === 'change-password' ? 16384 : 8192);
    // Human check first: Siteverify runs here, before any account-store or KDF work.
    if (Object.prototype.hasOwnProperty.call(TURNSTILE_ACTIONS, action)) {
      await verifyTurnstile(env, { token: body?.turnstileToken, action: TURNSTILE_ACTIONS[action], ip: clientIp(request) });
      if (body && typeof body === 'object') delete body.turnstileToken;
    }
    if (action === 'register') {
      const r = await callAccounts(env, 'register', { ...body, ip: clientIp(request) });
      return json(r, 202);
    }
    if (action === 'login') return json(await callAccounts(env, 'login', { username: body?.username, password: body?.password, ip: clientIp(request) }));
    if (action === 'resend-verification') {
      return json(await callAccounts(env, 'resendVerification', { email: body.email, ip: clientIp(request) }), 202);
    }
    if (action === 'forgot-password') {
      return json(await callAccounts(env, 'forgotPassword', { email: body.email, ip: clientIp(request) }), 202);
    }
    if (action === 'verify-email') {
      return json(await callAccounts(env, 'verifyEmail', { token: body.token }));
    }
    if (action === 'reset-password') {
      return json(await callAccounts(env, 'resetPassword', { token: body.token, newPassword: body.newPassword }));
    }
    if (action === 'email-change') {
      return json(await callAccounts(env, 'requestEmailChange', {
        bearer: bearerFrom(request), email: body.email, password: body.password, ip: clientIp(request),
      }), 202);
    }
    if (action === 'confirm-email-change') {
      return json(await callAccounts(env, 'confirmEmailChange', { token: body.token }));
    }
    if (action === 'logout') {
      const bearer = bearerFrom(request);
      return json(await callAccounts(env, 'logout', { bearer }));
    }
    if (action === 'change-password') {
      return json(await callAccounts(env, 'changePassword', {
        bearer: bearerFrom(request), currentPassword: body.currentPassword, newPassword: body.newPassword,
      }));
    }
    if (action === 'revoke-sessions') {
      return json(await callAccounts(env, 'revokeSessions', {
        bearer: bearerFrom(request), password: body.password, includeCurrent: body.includeCurrent,
      }));
    }
    if (action === 'enroll-recovery-key' || action === 'revoke-recovery-key') {
      return json(await callAccounts(env, action === 'enroll-recovery-key' ? 'enrollRecoveryKey' : 'revokeRecoveryKey', {
        bearer: bearerFrom(request), password: body.password,
      }));
    }
    if (action === 'recover-password') {
      return json(await callAccounts(env, 'recoverPassword', { recoveryKey: body?.recoveryKey, newPassword: body?.newPassword, ip: clientIp(request) }));
    }
    if (action === 'delete') {
      const bearer = bearerFrom(request);
      return json(await callAccounts(env, 'delete', { bearer, password: body.password }));
    }
    return json(errBody('not_found', 'unknown account action'), 404);
  }

  if (path.startsWith('/mcp/')) {
    const app = path.slice('/mcp/'.length).split('/')[0];
    if (!MCP_APPS.has(app)) {
      return json(errBody('no_mcp_app', `no MCP application is served at this path (available: ${[...MCP_APPS].join(', ')})`), 404);
    }
    if (method === 'GET') {
      // A bare GET on the Streamable HTTP endpoint announces the app exists
      // and requires POST + a bearer token; no server-initiated streams.
      return json({ service: SERVICE, protocol: PROTOCOL, transport: 'streamable-http', app, use: 'POST a JSON-RPC 2.0 message with an Authorization: Bearer token' }, 405, { allow: 'POST, DELETE' });
    }
    if (method === 'DELETE') {
      const bearer = bearerFrom(request);
      const auth = await callAccounts(env, 'authorize', { bearer });
      return json({ terminated: true, accountId: auth.accountId, note: 'sessions are correlation handles; the token remains valid until it expires or is revoked' });
    }
    if (method !== 'POST') return json(errBody('method_not_allowed', 'the MCP endpoint accepts POST (JSON-RPC 2.0)'), 405, { allow: 'POST, DELETE' });

    const bearer = bearerFrom(request);
    const auth = await callAccounts(env, 'authorize', { bearer });
    const body = await readBoundedJSON(request, MAX_BODY);
    const out = await handleRpcMessage(body, {
      auth,
      // Tool execution happens INSIDE the author's isolated workspace DO.
      callTool: (name, args, a) => callWorkspace(env, a.accountId, 'invoke', { tool: name, arguments: args, scopes: a.scopes }),
    });
    if (out.body === null) return new Response(null, { status: out.status, headers: { 'cache-control': 'no-store' } });
    return json(out.body, out.status, out.headers || {});
  }

  return json(errBody('not_found', 'unknown path'), 404);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (e) {
      if (e && e.name === 'PolicyError') {
        return json({ ...errBody(e.code, e.message), ...(e.current ? { current: e.current } : {}) }, e.status);
      }
      return json(errBody('internal_error', 'unexpected server error'), 500);
    }
  },
};

// ---------------------------------------------------------------------------
// Durable Objects
// ---------------------------------------------------------------------------

export class AccountStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.logic = new AccountsLogic(ctx.storage, {
      iterations: Number(env.PBKDF2_ITERATIONS) || undefined,
      ttlMs: Number(env.TOKEN_TTL_MS) || undefined,
      emailSender: buildGatedEmailSender(env),
      emailBaseUrl: env.EMAIL_PUBLIC_BASE_URL || '',
    });
    const config = providerConfig(env);
    this.fuip = config ? new FuipProvider(ctx.storage, this.logic, config) : null;
    this.purgeEnv = env;
    this.purgeInFlight = new Set();
    ctx.blockConcurrencyWhile(async () => {
      if (this.logic.hasPendingPurges()) await this.ensurePurgeAlarm();
      else if (this.fuip && await this.ctx.storage.getAlarm() === null) {
        await this.ctx.storage.setAlarm(Date.now() + 3600000);
      }
    });
  }

  async ensurePurgeAlarm() {
    const target = Date.now() + 60000;
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > target) await this.ctx.storage.setAlarm(target);
  }

  async tryPurge(accountId) {
    if (this.purgeInFlight.has(accountId)) return 'pending';
    this.purgeInFlight.add(accountId);
    try {
      const receipt = await callWorkspace(this.purgeEnv, accountId, 'purge', {});
      if (receipt?.purged !== true || receipt.tombstoned !== true || receipt.remaining !== 0) {
        throw new Error('unconfirmed workspace erasure');
      }
      this.logic.confirmPurge(accountId);
      return 'purged';
    } catch {
      // The account remains revoked and its durable request remains pending.
      this.logic.deferPurge(accountId);
      return 'pending';
    } finally {
      this.purgeInFlight.delete(accountId);
    }
  }

  async alarm() {
    const pending = this.logic.hasPendingPurges();
    if (!pending && !this.fuip) return;
    // Share the durable alarm; re-arm before cleanup or external calls.
    await this.ctx.storage.setAlarm(Date.now() + (pending ? 60000 : 3600000));
    if (pending) for (const id of this.logic.duePurges()) await this.tryPurge(id);
    if (this.fuip) this.logic.pruneFederationRetention();
  }

  async fetch(req) {
    try {
      const body = await readBoundedJSON(req, 64 * 1024);
      const { method, args } = body;
      switch (method) {
        case 'register': return json(await this.logic.register(args, args?.ip));
        case 'login': return json(await this.logic.login(args, args?.ip));
        case 'fuip': {
          if(!this.fuip)throw new PolicyError(503,'fuip_unavailable','identity provider unavailable');
          return json(await this.fuip.dispatch(args.action,args.args,args.ip));
        }
        case 'resendVerification': return json(await this.logic.resendVerification(args, args?.ip));
        case 'forgotPassword': return json(await this.logic.forgotPassword(args, args?.ip));
        case 'verifyEmail': return json(await this.logic.verifyEmail(args));
        case 'resetPassword': return json(await this.logic.resetPassword(args));
        case 'requestEmailChange': return json(await this.logic.requestEmailChange(args.bearer, { email: args.email, password: args.password }, args.ip));
        case 'confirmEmailChange': return json(await this.logic.confirmEmailChange(args));
        case 'logout': return json(await this.logic.logout(args.bearer));
        case 'me': return json(await this.logic.me(args.bearer));
        case 'sessions': return json(await this.logic.sessions(args.bearer));
        case 'changePassword': return json(await this.logic.changePassword(args.bearer, args));
        case 'revokeSessions': return json(await this.logic.revokeSessions(args.bearer, args));
        case 'enrollRecoveryKey': return json(await this.logic.enrollRecoveryKey(args.bearer, args));
        case 'revokeRecoveryKey': return json(await this.logic.revokeRecoveryKey(args.bearer, args));
        case 'recoverPassword': return json(await this.logic.recoverPassword(args, args?.ip));
        case 'delete': {
          const out = await this.logic.delete(args.bearer, args, () => this.ensurePurgeAlarm());
          return json({ ...out, workspacePurge: await this.tryPurge(out.accountId) });
        }
        case 'authorize': return json(await this.logic.authorize(args.bearer));
        default: return json(errBody('not_found', `unknown account method ${method}`), 404);
      }
    } catch (e) {
      if (e && e.name === 'PolicyError') return json(errBody(e.code, e.message), e.status);
      return json(errBody('internal_error', 'account store error'), 500);
    }
  }
}

export class WorkspaceStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.logic = new WorkspaceLogic(ctx.storage);
    this.serial = Promise.resolve();
    this.pending = 0;
  }

  // Serialize the whole workspace operation, including asynchronous hashes and
  // exports, so a previously authorized request cannot write after erasure.
  async fetch(req) {
    if (this.pending >= 64) return json(errBody('workspace_busy', 'workspace temporarily busy'), 429);
    this.pending++;
    const work = this.serial.then(() => this.dispatch(req));
    this.serial = work.catch(() => {});
    try { return await work; } finally { this.pending--; }
  }

  async dispatch(req) {
    try {
      const body = await readBoundedJSON(req, MAX_BODY);
      const { method, args } = body;
      switch (method) {
        case 'invoke': {
          this.logic.assertActive();
          const tool = TOOL_LOOKUP[args.tool];
          if (!tool) return json(errBody('unknown_tool', `unknown tool ${args.tool}`), 404);
          const result = await executeTool(tool, this.logic, args.arguments ?? {}, args.scopes ?? []);
          return json(result);
        }
        case 'ai_budget': {
          this.logic.assertActive();
          return json(this.logic.spendAiBudget(AI_CALLS_PER_HOUR, AI_WINDOW_MS));
        }
        case 'purge': {
          return json(this.logic.purge());
        }
        default: return json(errBody('not_found', `unknown workspace method ${method}`), 404);
      }
    } catch (e) {
      if (e && e.name === 'PolicyError') return json({ ...errBody(e.code, e.message), ...(e.current ? { current: e.current } : {}) }, e.status);
      return json(errBody('internal_error', 'workspace store error'), 500);
    }
  }
}

// Tool dispatch table (from tools.mjs): every invocation is executed inside
// the calling author's own Durable Object.
const TOOL_LOOKUP = Object.fromEntries(TOOL_NAMES.map((n) => [n, findTool(n)]));
