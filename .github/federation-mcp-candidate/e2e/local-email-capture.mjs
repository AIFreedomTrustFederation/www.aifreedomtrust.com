// Isolated, in-memory CI fixture. Never deployed with the gateway.
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

export async function openLocalCapture({ token, port }) {
  if (typeof token !== 'string' || token.length < 32 || !Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('invalid local capture configuration');
  const messages = new Map();
  const expected = Buffer.from('Bearer ' + token);
  const server = createServer(async (req, res) => {
    const reply = (status) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end('{}'); };
    const supplied = Buffer.from(req.headers.authorization || '');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return reply(401);
    if (req.method !== 'POST' || req.url !== '/capture') return reply(404);
    try {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 16384) { req.destroy(); return; } chunks.push(chunk); }
      const m = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (typeof m.to !== 'string' || !m.to.endsWith('@example.test') || typeof m.text !== 'string') return reply(422);
      if (messages.size >= 16 && !messages.has(m.to)) return reply(429);
      const rows = messages.get(m.to) || [];
      if (rows.length >= 16) return reply(429);
      rows.push(m.text); messages.set(m.to, rows);
      return reply(202);
    } catch { return reply(400); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return {
    async takeLink(email, prefix, base) {
      for (let i = 0; i < 120; i++) {
        const rows = messages.get(email) || [];
        for (let j = 0; j < rows.length; j++) {
          const match = rows[j].match(new RegExp('#' + prefix + '=([A-Za-z0-9_-]+)'));
          if (match) { rows.splice(j, 1); return base + '/login#' + prefix + '=' + match[1]; }
        }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      throw new Error('expected verification message missing from isolated capture');
    },
    async close() { messages.clear(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  };
}
