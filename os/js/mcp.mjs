// Federation MCP client (browser side), protocol aift-mcp/0.1.
//
// Talks only to a same-origin Streamable HTTP endpoint under /mcp/ — the base
// path is relative and must match /mcp/<app>/; there is no absolute-URL or
// third-party origin option. Auth is a bearer token the user signs in with;
// the gateway re-proves it on every request, so any session id is only a
// correlation handle. No cookies are used.
//
// States are reported exactly as observed, never over-claimed:
//   unavailable   the endpoint is not routed on this deployment / nothing answers
//   auth-required the endpoint is routed but the caller has no usable account
//   ready         initialized and the tool list was fetched
// A 404 is a routing fact, not a server fault to hide; a 401 is an auth fact.
// Tool results are shown as the gateway returned them (including isError).
export const PROTOCOL = 'aift-mcp/0.1';
export const DEFAULT_ENDPOINT = '/mcp/booksmith';
export const STATES = ['unavailable', 'auth-required', 'ready'];

const ENDPOINT_RE = /^\/mcp\/[a-z][a-z0-9-]*\/?$/;
const TOKEN_RE = /^[A-Za-z0-9._~+/=-]{20,4096}$/;
const MCP_VERSION = '2025-06-18';
const MAX_BODY = 512 * 1024;
const TIMEOUT_MS = 8000;

export class McpError extends Error {
  constructor(message, { status = null, code = null, kind = 'error' } = {}) {
    super(message);
    this.name = 'McpError';
    this.status = status;
    this.code = code;
    this.kind = kind; // 'protocol' | 'auth' | 'endpoint' | 'tool' | 'error'
  }
}

export class AuthRequiredError extends McpError {
  constructor(message = 'the gateway requires an account (401)') {
    super(message, { status: 401, code: 'auth_required', kind: 'auth' });
    this.name = 'AuthRequiredError';
  }
}

export class EndpointUnavailableError extends McpError {
  constructor(message = 'the MCP endpoint is not routed here') {
    super(message, { status: null, code: 'endpoint_unavailable', kind: 'endpoint' });
    this.name = 'EndpointUnavailableError';
  }
}

export function validToken(token) {
  return typeof token === 'string' && TOKEN_RE.test(token);
}

function safeGet(storage, key) {
  try { return storage?.get(key) ?? null; } catch { return null; }
}
function safeSet(storage, key, value) {
  try { storage?.set(key, value); } catch { /* storage unavailable; session still works for this page */ }
}
function safeRemove(storage, key) {
  try { storage?.remove(key); } catch { /* ignore */ }
}

async function postJson(fetchImpl, url, body, { timeoutMs = TIMEOUT_MS, token = null } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const text = await res.text();
    if (text.length > MAX_BODY) throw new McpError('the gateway answered with an oversized response', { status: res.status, kind: 'protocol' });
    let json = null;
    if (text) { try { json = JSON.parse(text); } catch { json = undefined; } }
    return { status: res.status, json, text: text.slice(0, 500) };
  } catch (e) {
    if (e?.name === 'CapabilityError') throw e; // the desktop refused it: say so, don't mask it as "offline"
    if (e?.name === 'AbortError') throw new McpError('the gateway did not answer in time', { kind: 'timeout' });
    if (e instanceof McpError) throw e;
    throw new McpError('the browser could not reach the gateway (blocked, offline, or not same-origin)', { kind: 'transport' });
  } finally {
    clearTimeout(timer);
  }
}

let nextId = 1;

async function rpc(fetchImpl, endpoint, token, method, params) {
  const id = nextId++;
  const body = { jsonrpc: '2.0', id, method };
  if (params !== undefined) body.params = params;
  const { status, json } = await postJson(fetchImpl, endpoint, body, { token });
  if (status === 401) throw new AuthRequiredError();
  if (status === 404) throw new EndpointUnavailableError('this deployment does not route the MCP endpoint (404)');
  if (status === 405) throw new EndpointUnavailableError('the MCP endpoint did not accept POST (405)');
  if (status === 429) throw new McpError('the gateway is rate-limiting sign-ins or calls; wait a moment and try again', { status, code: 'rate_limited' });
  if (status < 200 || status >= 300) {
    const code = json?.error?.code ?? `http_${status}`;
    throw new McpError(json?.error?.message || `the gateway answered HTTP ${status}`, { status, code, kind: 'error' });
  }
  if (!json || json.jsonrpc !== '2.0') throw new McpError('the gateway answered with a non JSON-RPC 2.0 response', { status, kind: 'protocol' });
  if (json.id !== id) throw new McpError('the gateway answered with a mismatched request id', { status, kind: 'protocol' });
  if (json.error && typeof json.error === 'object') {
    throw new McpError(typeof json.error.message === 'string' ? json.error.message : 'the gateway returned an error',
      { status, code: typeof json.error.code === 'number' ? json.error.code : null, kind: 'protocol' });
  }
  if (!json.result || typeof json.result !== 'object' || Array.isArray(json.result)) {
    throw new McpError('the gateway answered with a malformed JSON-RPC result', { status, kind: 'protocol' });
  }
  return json.result;
}

function checkTools(result) {
  const tools = result?.tools;
  if (!Array.isArray(tools) || tools.length === 0) throw new McpError('the gateway returned an empty or non-array tool list', { kind: 'protocol' });
  const seen = new Set();
  for (const t of tools) {
    if (!t || typeof t !== 'object' || typeof t.name !== 'string' || !t.name) throw new McpError('the gateway returned a malformed tool entry', { kind: 'protocol' });
    if (seen.has(t.name)) throw new McpError(`the gateway returned a duplicate tool name: ${t.name}`, { kind: 'protocol' });
    seen.add(t.name);
  }
  return tools;
}

function checkCall(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  let text = '';
  for (const c of content) {
    if (!c || typeof c !== 'object' || c.type !== 'text' || typeof c.text !== 'string') {
      throw new McpError('the gateway returned a malformed tool result', { kind: 'protocol' });
    }
    text += c.text;
  }
  const structured = result?.structuredContent;
  if (structured !== undefined && (structured === null || typeof structured !== 'object' || Array.isArray(structured))) {
    throw new McpError('the gateway returned a malformed structured tool result', { kind: 'protocol' });
  }
  return { isError: result?.isError === true, text, structuredContent: structured ?? null };
}

function readJsonError(status, json) {
  if (json && typeof json === 'object') {
    const code = typeof json.code === 'string' ? json.code : null;
    const message = typeof json.error === 'string' ? json.error : json.message;
    if (message) return new McpError(message.slice(0, 300), { status, code, kind: 'error' });
  }
  return new McpError(`the account service answered HTTP ${status}`, { status, kind: 'error' });
}

async function accountRequest(fetchImpl, endpoint, method, path, token, body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(path, {
      method,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctl.signal,
    });
    const text = await res.text();
    let json = null;
    if (text) { try { json = JSON.parse(text); } catch { json = undefined; } }
    if (!res.ok) throw readJsonError(res.status, json);
    if (!json || typeof json !== 'object') throw new McpError('the account service answered with a non-JSON response', { status: res.status, kind: 'protocol' });
    return json;
  } catch (e) {
    if (e?.name === 'CapabilityError') throw e;
    if (e?.name === 'AbortError') throw new McpError('the account service did not answer in time', { kind: 'timeout' });
    if (e instanceof McpError) throw e;
    throw new McpError('the browser could not reach the account service', { kind: 'transport' });
  } finally {
    clearTimeout(timer);
  }
}

function assertSession(json) {
  if (typeof json.token !== 'string' || !validToken(json.token)) throw new McpError('the account service returned no usable token', { kind: 'protocol' });
  if (typeof json.username !== 'string') throw new McpError('the account service returned a malformed session', { kind: 'protocol' });
  if (json.audience !== 'aift-mcp') throw new McpError('the account service returned a token for the wrong audience', { kind: 'protocol' });
  if (!Array.isArray(json.scopes)) throw new McpError('the account service returned no scope list', { kind: 'protocol' });
  return json;
}

export function createMcpClient({
  fetchImpl = (...args) => fetch(...args),
  endpoint = DEFAULT_ENDPOINT,
  storage = null,
  token = null,
} = {}) {
  if (typeof endpoint !== 'string' || !ENDPOINT_RE.test(endpoint)) {
    throw new Error('the MCP endpoint must be a relative same-origin path like /mcp/booksmith');
  }
  let currentToken = typeof token === 'string' && validToken(token) ? token : safeGet(storage, 'mcpToken');
  if (currentToken && !validToken(currentToken)) { currentToken = null; safeRemove(storage, 'mcpToken'); }
  const save = (t) => { currentToken = t; safeSet(storage, 'mcpToken', t); };
  const clear = () => { currentToken = null; safeRemove(storage, 'mcpToken'); };

  async function probe() {
    // A POSTed ping with no token is the routing probe: the gateway answers
    // 401 when the endpoint is routed and auth is required; an unrouted path
    // answers 404. A GET is not used because some servers answer it differently.
    let sent;
    try {
      sent = await postJson(fetchImpl, endpoint, { jsonrpc: '2.0', id: 0, method: 'ping' });
    } catch (e) {
      if (e?.name === 'CapabilityError') throw e;
      return { state: 'unavailable', reason: 'nothing answered on this origin — the MCP endpoint is not routed or the device is offline', routed: false };
    }
    const { status } = sent;
    if (status === 401) {
      if (!currentToken) return { state: 'auth-required', reason: 'the endpoint is routed; sign in to use Booksmith’s tools', routed: true };
      try {
        await rpc(fetchImpl, endpoint, currentToken, 'ping');
        return { state: 'ready', reason: '', routed: true };
      } catch (e) {
        if (e instanceof AuthRequiredError) {
          clear();
          return { state: 'auth-required', reason: 'the stored token was rejected; sign in again', routed: true };
        }
        throw e;
      }
    }
    if (status === 404 || status === 405) return { state: 'unavailable', reason: 'this deployment does not route a Federation MCP endpoint at this path', routed: false };
    if (status >= 200 && status < 300) {
      // An anonymous 200 is not the gateway (it never answers an anonymous ping).
      return { state: 'unavailable', reason: 'something answered this path, but it is not the Federation MCP gateway', routed: false };
    }
    return { state: 'unavailable', reason: `the gateway answered HTTP ${status}`, routed: false };
  }

  async function open() {
    const info = await rpc(fetchImpl, endpoint, currentToken, 'initialize', {
      protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: 'aetherion', version: '0.1' },
    });
    if (typeof info.protocolVersion !== 'string' || !info.serverInfo || typeof info.serverInfo.name !== 'string') {
      throw new McpError('the gateway returned a malformed initialize result', { kind: 'protocol' });
    }
    const tools = checkTools(await rpc(fetchImpl, endpoint, currentToken, 'tools/list'));
    return { protocolVersion: info.protocolVersion, serverInfo: { name: info.serverInfo.name, version: info.serverInfo.version ?? '' }, tools };
  }

  async function signIn(username, password) {
    const s = assertSession(await accountRequest(fetchImpl, endpoint, 'POST', '/accounts/v1/login', null, { username, password }));
    save(s.token);
    return { token: s.token, username: s.username, audience: s.audience, scopes: s.scopes };
  }

  async function registerAndSignIn(username, password) {
    await accountRequest(fetchImpl, endpoint, 'POST', '/accounts/v1/register', null, { username, password });
    return signIn(username, password);
  }

  async function logout() {
    try { await accountRequest(fetchImpl, endpoint, 'POST', '/accounts/v1/logout', currentToken, {}); }
    catch { /* best effort: the token is cleared locally either way */ }
    clear();
  }

  async function callTool(name, args = {}) {
    if (typeof name !== 'string' || !name) throw new McpError('a tool name is required', { kind: 'error' });
    if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new McpError('tool arguments must be a JSON object', { kind: 'error' });
    const result = await rpc(fetchImpl, endpoint, currentToken, 'tools/call', { name, arguments: args });
    return checkCall(result);
  }

  return {
    endpoint,
    STATES,
    getToken: () => currentToken,
    setToken: (t) => { if (!validToken(t)) throw new Error('invalid token'); save(t); },
    clearToken: clear,
    probe,
    open,
    signIn,
    registerAndSignIn,
    logout,
    callTool,
  };
}

// ---- Manuscript development with the author's own Aetherion (local model) ----
// A Booksmith chapter read through MCP can be handed to the local Aetherion
// gateway as context; the generated draft can then be staged as a revision
// PROPOSAL, which changes nothing until the author accepts it. There is no
// cloud-AI path. A proposal is refused unless the whole chapter was in the
// model's context, so a truncated context can never become a truncated chapter.
export const CHAPTER_CONTEXT_LIMIT = 16000;
const BOOK_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const CHAPTER_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const DEVELOP_SYSTEM_PROMPT = 'You are helping an author develop their own manuscript. '
  + 'The chapter after the request is the author’s private text. If asked to revise, rewrite, '
  + 'expand or continue it, reply with the complete new chapter text only, with no commentary. '
  + 'Otherwise answer the request about the chapter directly.';

export function chapterAttachment(result) {
  const c = result && !result.isError ? result.structuredContent : null;
  if (!c || typeof c !== 'object' || typeof c.text !== 'string') return null;
  if (!BOOK_SLUG_RE.test(String(c.bookSlug ?? '')) || !CHAPTER_SLUG_RE.test(String(c.chapterSlug ?? ''))) return null;
  const title = String(c.title || c.chapterSlug).slice(0, 200);
  return {
    path: `Booksmith · ${title} (${c.bookSlug}/${c.chapterSlug})`,
    text: c.text.slice(0, CHAPTER_CONTEXT_LIMIT),
    booksmith: {
      bookSlug: c.bookSlug,
      chapterSlug: c.chapterSlug,
      hash: typeof c.hash === 'string' ? c.hash : null,
      complete: c.text.length <= CHAPTER_CONTEXT_LIMIT,
    },
  };
}

export function revisionArgs(develop, text) {
  if (!develop || typeof develop !== 'object') throw new McpError('no Booksmith chapter was attached to this reply', { kind: 'refused' });
  if (!develop.complete) throw new McpError(`the chapter is longer than ${CHAPTER_CONTEXT_LIMIT} characters, so Aetherion saw only part of it; a partial draft is not proposed as a revision`, { kind: 'refused' });
  if (typeof text !== 'string' || !text.trim()) throw new McpError('the reply is empty', { kind: 'refused' });
  return {
    bookSlug: develop.bookSlug,
    chapterSlug: develop.chapterSlug,
    text,
    note: 'Drafted with Aetherion (local model) in AIFT-OS. Review before accepting.',
  };
}
