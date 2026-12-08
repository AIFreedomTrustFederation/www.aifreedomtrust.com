// MCP (Model Context Protocol) Streamable HTTP protocol layer for the
// Federation MCP gateway: JSON-RPC 2.0 over HTTP POST, exactly one message per
// request. Sessions are correlation handles only — authorization is the
// bearer token, re-proven on every request, so nothing is gained by hijacking
// a session id. GET (server-initiated streams) is intentionally not offered.
import { SERVICE, PROTOCOL, MCP_PROTOCOL_VERSIONS } from './policy.mjs';
import { toolsList, findTool } from './tools.mjs';

export const SERVER_INFO = Object.freeze({ name: SERVICE, version: '0.1.0' });
export const INSTRUCTIONS = [
  'Booksmith: the Federation\u2019s private authoring workspace.',
  'Every tool operates only on the signed-in author\u2019s own books. Revisions are proposals until you accept them;',
  'acceptance re-verifies the chapter hash (author sovereignty); save_chapter uses the same expected-hash check.',
  'Illustrations are the author\u2019s own JPEG images attached to figure briefs. Exports (markdown, epub, docx, pdf) are',
  'deterministic, verifiable jobs with the illustrations embedded. Nothing here publishes anything.',
].join(' ');

function rpcResult(id, result, headers = {}) {
  return { status: 200, body: { jsonrpc: '2.0', id, result }, headers };
}

function rpcError(id, code, message, httpStatus = 400) {
  return { status: httpStatus, body: { jsonrpc: '2.0', id, error: { code, message } } };
}

// Handle one parsed JSON-RPC message. ctx = { auth, callTool(name, args, auth) }
// — callTool routes the invocation into the author's isolated workspace DO.
// Returns { status, body, headers } — index.js serializes it.
export async function handleRpcMessage(msg, ctx) {
  if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) {
    return rpcError(null, -32600, 'request must be a single JSON-RPC object, not a batch or primitive');
  }
  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return rpcError(msg?.id ?? null, -32600, 'jsonrpc must be "2.0" and method must be a string');
  }
  const id = msg.id;
  if (id !== undefined && id !== null && typeof id !== 'string' && typeof id !== 'number') {
    return rpcError(null, -32600, 'id must be a string, a number or null');
  }
  const isNotification = id === undefined || id === null;
  const respond = (r) => {
    if (isNotification && r.status === 200) return { status: 202, body: null };
    return r;
  };

  switch (msg.method) {
    case 'initialize': {
      const params = msg.params;
      const requested = typeof params?.protocolVersion === 'string' ? params.protocolVersion : null;
      const negotiated = requested && MCP_PROTOCOL_VERSIONS.includes(requested) ? requested : MCP_PROTOCOL_VERSIONS[0];
      return respond(rpcResult(id, {
        protocolVersion: negotiated,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      }));
    }
    case 'notifications/initialized':
      return { status: 202, body: null };
    case 'ping':
      return respond(rpcResult(id, {}));
    case 'tools/list':
      return respond(rpcResult(id, { tools: toolsList() }));
    case 'tools/call': {
      const params = msg.params;
      if (params === null || typeof params !== 'object' || Array.isArray(params)) {
        return rpcError(id, -32602, 'tools/call params must be an object');
      }
      if (typeof params.name !== 'string') {
        return rpcError(id, -32602, 'tools/call requires a tool name');
      }
      const tool = findTool(params.name);
      if (!tool) {
        return rpcError(id, -32602, `unknown tool: ${params.name}`);
      }
      const args = params.arguments ?? {};
      if (args === null || typeof args !== 'object' || Array.isArray(args)) {
        return rpcError(id, -32602, 'tool arguments must be an object');
      }
      try {
        const result = await ctx.callTool(params.name, args, ctx.auth);
        return respond(rpcResult(id, result));
      } catch (e) {
        if (e && e.name === 'PolicyError') {
          // Tool-level failure: an MCP result with isError, not a protocol error.
          return respond(rpcResult(id, {
            content: [{ type: 'text', text: JSON.stringify({ error: e.message, code: e.code, ...(e.current ? { current: e.current } : {}) }) }],
            structuredContent: { error: e.message, code: e.code, ...(e.current ? { current: e.current } : {}) },
            isError: true,
          }));
        }
        throw e;
      }
    }
    default:
      return respond(rpcError(id, -32601, `method not found: ${msg.method}`));
  }
}

export const MCP_SERVER = Object.freeze({ service: SERVICE, protocol: PROTOCOL, versions: MCP_PROTOCOL_VERSIONS, tools: toolsList().length });
