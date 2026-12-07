#!/usr/bin/env node
// Check that every vendored "Our works" source is exactly what its source.json
// says it is: each file's git blob id (sha1 of "blob <size>\0" + bytes) must
// equal the blob recorded at the source commit, no unrecorded file may sit in
// the folder, and no private repository may appear at all.
//
//   node scripts/verify-works-evidence.mjs            # offline check (CI)
//   node scripts/verify-works-evidence.mjs --remote   # also ask GitHub, anonymously,
//                                                     # whether each commit is still
//                                                     # on the default branch's tip
//
// An independent checker can confirm a record against GitHub with:
//   git clone --depth 1 <url> && git -C <repo> fetch --depth 1 origin <commit> &&
//   git -C <repo> ls-tree <commit> <path>   # blob id must match source.json
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = join(ROOT, 'data/our-works');
export const ORG = 'https://github.com/AIFreedomTrustFederation';
export const PRIVATE = ['tastycutz', 'repo-brainstorm-backend-forge', 'c-848263'];

export const blobId = buf => createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

/** Every repository folder under data/our-works/, with its parsed source.json. */
export function records() {
  return readdirSync(DATA, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => {
    const path = join(DATA, d.name, 'source.json');
    return { dir: d.name, record: existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null };
  });
}

/** Returns a list of problems; empty means every record checks out. */
export function verify() {
  const problems = [];
  for (const { dir, record: r } of records()) {
    const say = m => problems.push(`${dir}: ${m}`);
    if (PRIVATE.some(p => p.toLowerCase() === dir.toLowerCase())) { say('private repository must never be vendored'); continue; }
    if (!r) { say('no source.json'); continue; }
    if (r.repository !== dir) say(`source.json names ${r.repository}`);
    if (r.url !== `${ORG}/${dir}`) say(`url ${r.url}`);
    if (r.visibility !== 'public') say(`visibility ${r.visibility}`);
    if (!/^[0-9a-f]{40}$/.test(r.commit ?? '')) say('commit is not a full 40-character SHA');
    if (!r.defaultBranch) say('no default branch');
    const roles = new Set((r.files ?? []).map(f => f.role));
    if (!roles.has('readme')) say('no README recorded');
    for (const [role, label] of [['manifest', 'aift.repo.json'], ['license', 'license']]) {
      if (roles.has(role) === (r.missing ?? []).includes(label)) say(`${label} must be either recorded or listed as missing`);
    }
    const listed = new Set(['source.json']);
    for (const f of r.files ?? []) {
      listed.add(f.path);
      const p = join(DATA, dir, f.path);
      if (!existsSync(p)) { say(`${f.path} recorded but not present`); continue; }
      const got = blobId(readFileSync(p));
      if (got !== f.blob) say(`${f.path} blob ${got} does not match recorded ${f.blob}`);
    }
    for (const f of readdirSync(join(DATA, dir))) if (!listed.has(f)) say(`${f} is not recorded in source.json`);
  }
  return problems;
}

/** Anonymous `git ls-remote` per repository: is the recorded commit still the branch tip? Informational. */
export function remoteStatus() {
  return records().filter(x => x.record).map(({ dir, record: r }) => {
    try {
      const out = execFileSync('git', ['-c', 'credential.helper=', 'ls-remote', r.url, `refs/heads/${r.defaultBranch}`], { encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeout: 30000 });
      const tip = out.split('\t')[0];
      return { dir, readable: true, tip, current: tip === r.commit };
    } catch {
      return { dir, readable: false };
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = verify();
  const n = records().length;
  if (problems.length) { console.error(`Our works evidence: ${problems.length} problem(s)\n${problems.join('\n')}`); process.exit(1); }
  console.log(`Our works evidence: ${n} repositories, every file matches its recorded blob`);
  if (process.argv.includes('--remote')) {
    let bad = 0;
    for (const s of remoteStatus()) {
      if (!s.readable) { bad++; console.error(`${s.dir}: not readable anonymously (private, renamed or removed?)`); }
      else console.log(`${s.dir}: ${s.current ? 'recorded commit is the branch tip' : `branch has moved to ${s.tip.slice(0, 7)}`}`);
    }
    if (bad) process.exit(1);
  }
}
