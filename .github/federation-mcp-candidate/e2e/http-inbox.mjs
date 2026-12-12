// HTTP inbox adapter used by production/browser acceptance. The adapter reads
// a real IMAP mailbox (or, only for local plumbing tests, an ingest seam); this
// module never owns a mailbox and never stores message bodies.
import { setTimeout as delay } from 'node:timers/promises';

export async function openHttpInbox({ url, token, allowLocal = false, timeoutMs = 60000, pollMs = 500 }) {
  if (typeof url !== 'string' || !url.startsWith('http://') && !url.startsWith('https://')) {
    throw new Error('invalid inbox URL');
  }
  if (typeof token !== 'string' || token.length < 32) throw new Error('invalid inbox token');
  const base = url.replace(/\/+$/, '');
  const headers = { authorization: `Bearer ${token}`, accept: 'application/json' };

  async function get(path) {
    const res = await fetch(`${base}${path}`, { headers });
    if (!res.ok) throw new Error(`inbox ${path} returned ${res.status}`);
    return res.json();
  }

  const health = await get('/health');
  const mode = String(health.mode || '');
  if (mode !== 'imap' && mode !== 'ingest') throw new Error(`inbox adapter has unsupported mode ${mode}`);
  if (mode === 'ingest' && !allowLocal) throw new Error('ingest inbox is a local test seam; production requires imap');

  const seen = new Set();
  async function takeLink(email, prefix, baseUrl) {
    const target = String(email).toLowerCase();
    const deadline = Date.now() + timeoutMs;
    let lastError = '';
    while (Date.now() < deadline) {
      try {
        const messages = await get('/messages');
        for (const message of messages) {
          if (String(message.to || '').toLowerCase() !== target) continue;
          const match = String(message.text || '').match(new RegExp(`#${prefix}=([A-Za-z0-9_-]+)`));
          if (!match) continue;
          const key = `${message.uid ?? message.id ?? ''}:${prefix}:${match[1]}`;
          if (seen.has(key)) continue;
          seen.add(key);
          return `${baseUrl.replace(/\/+$/, '')}/login#${prefix}=${match[1]}`;
        }
      } catch (error) {
        lastError = error.message;
      }
      await delay(pollMs);
    }
    throw new Error(`timed out waiting for ${prefix} link for ${target}: ${lastError}`);
  }

  return {
    mode,
    takeLink,
    async close() {
      // The adapter owns its IMAP connection; this HTTP client has no state.
    },
  };
}
