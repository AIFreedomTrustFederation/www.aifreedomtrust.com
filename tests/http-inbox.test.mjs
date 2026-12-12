import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openHttpInbox } from '../.github/federation-mcp-candidate/e2e/http-inbox.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const adapter = path.join(root, 'scripts', 'real_inbox_adapter.py');

function startAdapter() {
  const token = `node-test-token-${'0123456789abcdef'.repeat(4)}`;
  const address = `node-${process.pid}-a@example.test`;
  const child = spawn(process.env.PYTHON || 'python3', [
    adapter,
    '--mode', 'ingest',
    '--address', address,
    '--address', `node-${process.pid}-b@example.test`,
    '--token', token,
    '--host', '127.0.0.1',
    '--port', '0',
    '--poll-seconds', '0.2',
    '--allow-local',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`adapter READY timeout: ${stdout}\n${stderr}`));
    }, 10000);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const match = stdout.match(/READY (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve({ child, token, address, base: match[1].replace(/\/+$/, '') });
      }
    });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`adapter exited ${code}: ${stderr}\n${stdout}`));
    });
  });
}

test('http-inbox reads the ingest seam and builds a single-use link', async () => {
  assert.equal(existsSync(adapter), true);
  const { child, token, address, base } = await startAdapter();
  try {
    const capture = await fetch(`${base}/capture`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        to: address,
        subject: 'Verify',
        text: 'Open https://example.test/login#verify-email=fixture-token-123',
      }),
    });
    assert.equal(capture.status, 202);
    const inbox = await openHttpInbox({ url: base, token, allowLocal: true, timeoutMs: 5000, pollMs: 100 });
    const link = await inbox.takeLink(address, 'verify-email', 'https://booksmith.example.test');
    assert.match(link, /#verify-email=fixture-token-123$/);
    assert.equal(link.startsWith('https://booksmith.example.test/login#'), true);
    await fetch(`${base}/purge`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  } finally {
    if (child.exitCode === null) child.kill();
  }
});
