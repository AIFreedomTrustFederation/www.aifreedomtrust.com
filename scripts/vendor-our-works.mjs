#!/usr/bin/env node
// Copy one PUBLIC Federation repository's own description files, unmodified,
// into data/our-works/<Repository>/ and record where they came from.
//
//   node scripts/vendor-our-works.mjs --repo AIFT-OS --clone /path/to/AIFT-OS [--commit <sha>] [--branch main]
//
// The clone must be a git checkout of https://github.com/AIFreedomTrustFederation/<Repository>
// (an anonymous `git clone --depth 1` is enough). Files are read from the git
// object store at the commit, never from the working tree, so local edits
// cannot leak in. Copied: the README (README.md, else README), aift.repo.json
// and any top-level license file (LICENSE*, LICENCE*, COPYING*). Anything
// missing is listed in source.json; nothing is invented to fill the gap.
//
// Visibility: run this only after an anonymous read (no credentials) of the
// repository succeeded. Private Federation repositories refuse anonymous
// reads, and PRIVATE below is refused outright.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ORG = 'https://github.com/AIFreedomTrustFederation';
export const PRIVATE = ['tastycutz', 'repo-brainstorm-backend-forge', 'c-848263'];

const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const repo = arg('repo'), clone = arg('clone');
if (!repo || !clone) { console.error('usage: vendor-our-works.mjs --repo <Repository> --clone <path> [--commit <sha>] [--branch <name>]'); process.exit(2); }
if (PRIVATE.includes(repo)) { console.error(`${repo} is private and is never vendored`); process.exit(1); }

const git = (...a) => execFileSync('git', ['-C', clone, ...a], { encoding: 'buffer', maxBuffer: 64 << 20 });
const commit = git('rev-parse', `${arg('commit') ?? 'HEAD'}^{commit}`).toString().trim();
const branch = arg('branch') ?? git('symbolic-ref', '--short', 'HEAD').toString().trim();
const remote = git('remote', 'get-url', 'origin').toString().trim().replace(/\.git$/, '');
if (remote.toLowerCase() !== `${ORG}/${repo}`.toLowerCase()) { console.error(`clone origin ${remote} is not ${ORG}/${repo}`); process.exit(1); }

const tree = git('ls-tree', commit).toString().trim().split('\n').map(l => {
  const [meta, path] = l.split('\t');
  const [mode, type, blob] = meta.split(' ');
  return { mode, type, blob, path };
}).filter(e => e.type === 'blob');
const pick = re => tree.filter(e => re.test(e.path));
const readme = pick(/^README\.md$/)[0] ?? pick(/^README$/)[0];
const manifest = pick(/^aift\.repo\.json$/)[0];
const licenses = pick(/^(LICEN[CS]E|COPYING)(\.[A-Za-z]+)?$/i);

const files = [
  readme && { path: readme.path, role: 'readme', blob: readme.blob },
  manifest && { path: manifest.path, role: 'manifest', blob: manifest.blob },
  ...licenses.map(l => ({ path: l.path, role: 'license', blob: l.blob })),
].filter(Boolean);
const missing = [!readme && 'readme', !manifest && 'aift.repo.json', !licenses.length && 'license'].filter(Boolean);

const out = join(ROOT, 'data/our-works', repo);
if (existsSync(out)) rmSync(out, { recursive: true });
mkdirSync(out, { recursive: true });
for (const f of files) writeFileSync(join(out, f.path), git('cat-file', 'blob', f.blob));
const record = {
  repository: repo,
  url: `${ORG}/${repo}`,
  visibility: 'public',
  visibilityEvidence: 'Read anonymously over HTTPS with no credentials. Private Federation repositories refuse anonymous reads.',
  defaultBranch: branch,
  commit,
  files,
  missing,
  retrieved: new Date().toISOString().slice(0, 10),
};
writeFileSync(join(out, 'source.json'), JSON.stringify(record, null, 2) + '\n');
console.log(`${repo} @ ${commit.slice(0, 7)}: ${files.map(f => f.path).join(', ')}${missing.length ? `; missing ${missing.join(', ')}` : ''}`);
