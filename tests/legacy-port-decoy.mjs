// Decoy listeners on the LEGACY loopback ports (default 8794 and 8080) for the
// "gateway-only" acceptance: they answer everything with 200 and permissive CORS,
// so if the desktop (or anything the CSP allowed) contacted them it would succeed.
// Every request is appended to the hits file. The test expects that file to stay
// empty. This stands in for the owner's real services in CI; it is never run
// against, and never touches, the real services on a device.
// Usage: node tests/legacy-port-decoy.mjs <hitsFile> [port ...]
import http from 'node:http';
import { appendFileSync, writeFileSync } from 'node:fs';

const [hits = '/tmp/aift-legacy-hits.log', ...ports] = process.argv.slice(2);
writeFileSync(hits, '');
for (const port of (ports.length ? ports : ['8794', '8080']).map(Number)) {
  http.createServer((req, res) => {
    appendFileSync(hits, `${new Date().toISOString()} :${port} ${req.method} ${req.url} origin=${req.headers.origin || '-'}\n`);
    res.writeHead(200, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-private-network': 'true', 'content-type': 'application/json' });
    res.end('{"status":"ok","decoy":true}');
  }).listen(port, '127.0.0.1', () => console.log(`legacy decoy listening on 127.0.0.1:${port}`));
}
