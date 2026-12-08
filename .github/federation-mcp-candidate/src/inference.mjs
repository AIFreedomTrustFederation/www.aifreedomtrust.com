// Hosted generative inference for Aetherion (Cloudflare Workers AI binding).
//
// Authors without a local Aetherion model get drafting help from a hosted
// model through the Worker's `AI` binding — no API key, no third-party
// endpoint. Every call is authenticated (bearer -> account) and rate-limited per
// author inside that author's Workspace Durable Object before it reaches the
// model. If the binding is absent, the budget is spent or the model fails,
// Aetherion falls back to its deterministic scripted path. Model output is
// never applied directly: chapter drafts become revision proposals the author
// accepts or rejects.
export const AETHERION_MODEL_DEFAULT = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
export const AI_CALLS_PER_HOUR = 20;
export const AI_WINDOW_MS = 60 * 60 * 1000;
export const AI_TIMEOUT_MS = 45000;
export const AI_MAX_TOKENS = 1800;
const MAX_REPLY_CHARS = 24000;

export class InferenceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'InferenceError';
    this.code = code;
  }
}

export function hostedModel(env) {
  const m = typeof env?.AETHERION_MODEL === 'string' && /^@cf\/[a-z0-9._/-]{3,120}$/i.test(env.AETHERION_MODEL) ? env.AETHERION_MODEL : AETHERION_MODEL_DEFAULT;
  return m;
}

export function hostedEngine(env) {
  return Object.freeze({ id: 'aetherion-hosted/0.1', llm: true, provider: 'cloudflare-workers-ai', model: hostedModel(env) });
}

export function hostedStatus(env) {
  return { available: Boolean(env?.AI && typeof env.AI.run === 'function'), provider: 'cloudflare-workers-ai', model: hostedModel(env), perAuthorPerHour: AI_CALLS_PER_HOUR };
}

// Accepts both Workers AI response shapes: { response } and OpenAI-style { choices }.
export function extractText(out) {
  if (typeof out === 'string') return out;
  if (out && typeof out.response === 'string') return out.response;
  const c = out?.choices?.[0];
  if (c && typeof c.message?.content === 'string') return c.message.content;
  if (c && typeof c.text === 'string') return c.text;
  return '';
}

export async function generateText(env, messages, { maxTokens = AI_MAX_TOKENS, timeoutMs = AI_TIMEOUT_MS } = {}) {
  if (!env?.AI || typeof env.AI.run !== 'function') throw new InferenceError('ai_unavailable', 'hosted inference is not configured');
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new InferenceError('ai_timeout', 'the hosted model did not answer in time')), timeoutMs); });
  try {
    const out = await Promise.race([env.AI.run(hostedModel(env), { messages, max_tokens: maxTokens, temperature: 0.7 }), timeout]);
    const text = extractText(out).trim();
    if (!text) throw new InferenceError('ai_empty', 'the hosted model returned no text');
    return text.slice(0, MAX_REPLY_CHARS);
  } catch (e) {
    if (e instanceof InferenceError) throw e;
    throw new InferenceError('ai_error', 'the hosted model is unavailable right now');
  } finally {
    clearTimeout(timer);
  }
}
