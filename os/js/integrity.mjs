// SHA-256 helpers using Web Crypto (available in browsers and Node 20+).
export async function sha256Hex(data) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Fetch a document and check it against its pinned hash. The text is returned
// only when it matches.
export async function fetchVerified(url, expected, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(url, { cache: 'no-store' });
  if (!res.ok) return { ok: false, status: res.status, reason: `HTTP ${res.status}` };
  const buf = new Uint8Array(await res.arrayBuffer());
  const actual = await sha256Hex(buf);
  if (actual !== expected) return { ok: false, status: res.status, actual, reason: 'SHA-256 mismatch' };
  return { ok: true, status: res.status, actual, text: new TextDecoder().decode(buf) };
}
