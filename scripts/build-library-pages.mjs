#!/usr/bin/env node
// Generate the public Library (/library/): one readable page per published
// AI-Freedom-Trust writing, plus a hub with search and groups.
//
// Every page shows the complete original document (vendored, unmodified, in
// data/library/sources/ at SOURCE_COMMIT). This script adds only a plain-
// language frame: what kind of writing it is, reading time, its own status
// line with a plain explanation, and, for research, the claim limits from the
// canonical status record (AI-Freedom-Trust docs/status.md).
//
//   node scripts/build-library-pages.mjs          # write library/*.html
//   node scripts/build-library-pages.mjs --check  # fail if library/ is stale
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname, posix } from 'node:path';
import { esc, head, siteHeader, siteFooter } from './site-shell.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'data/library/sources');
const OUT = join(ROOT, 'library');
export const SOURCE_COMMIT = 'dc2acf6';
const REPO = 'https://github.com/AIFreedomTrustFederation/AI-Freedom-Trust';
const PDF = 'https://aifreedomtrustfederation.github.io/AI-Freedom-Trust/docs/pdf/';

export const GROUPS = {
  teachings: { name: 'Federation teachings', intro: 'What the Federation believes and how it means to work — its covenant, principles and ways of organising.' },
  papers: { name: 'Papers and proposals', intro: 'Longer writings that explore ideas, designs and possible futures. Many describe plans, not finished systems.' },
  research: { name: 'Research', intro: 'Early studies that test ideas against real data. Exploratory: they look for patterns and do not claim proof.' },
};

// slug, source path (or null for PDF-only), group, optional PDF file name,
// optional title, optional source commit (when a writing is vendored from a
// different AI-Freedom-Trust commit than SOURCE_COMMIT).
export const DOCS = [
  ['founders-covenant', 'docs/founders-covenant/AIFT-FC-001.md', 'teachings', undefined, undefined, 'e879e14'],
  ['overview', 'README.md', 'teachings'],
  ['prime-directive', 'FEDERATION-PRIME-DIRECTIVE.md', 'teachings'],
  ['covenant-loop', 'SOP-ALOHA-001.md', 'teachings'],
  ['one-eternal-scroll', null, 'teachings', 'one-eternal-scroll-of-aloha.pdf', 'The One Eternal Scroll of the Word of ALO’ha'],
  ['governance', 'GOVERNANCE.md', 'teachings'],
  ['identity', 'IDENTITY.md', 'teachings'],
  ['economy', 'ECONOMY.md', 'teachings'],
  ['mission-system', 'MISSION_SYSTEM.md', 'teachings'],
  ['living-atlas', 'LIVING_ATLAS.md', 'teachings'],
  ['tree-of-life', 'TREE_OF_LIFE.md', 'teachings'],
  ['holographic-principle', 'HOLOGRAPHIC_PRINCIPLE.md', 'teachings'],
  ['ontology', 'ONTOLOGY.md', 'teachings'],
  ['topology', 'TOPOLOGY.md', 'teachings'],
  ['federation-api', 'API.md', 'teachings'],
  ['aetherion-genesis', 'docs/aetherion-genesis-whitepaper-alpha.md', 'papers', 'aetherion-genesis-whitepaper-alpha.pdf'],
  ['aetherion-flight-paper', 'docs/aetherion-flight-paper-post-quantum-sovereign-network.md', 'papers', 'aetherion-flight-paper-post-quantum-sovereign-network.pdf'],
  ['restorative-economy', 'docs/aetherion-restorative-civilization-economy.md', 'papers', 'aetherion-restorative-civilization-economy.pdf'],
  ['circleunchain-biozoe', 'docs/aetherion-circleunchain-biozoe-source-summary.md', 'papers', 'aetherion-circleunchain-biozoe-source-summary.pdf'],
  ['holographic-trusts', 'docs/holographic-trust-architecture.md', 'papers'],
  ['constitutional-chapter', 'docs/constitutional-chapter-holographic-trusts.md', 'papers'],
  ['living-mathematics', 'docs/living-mathematics.md', 'papers'],
  ['organization-map', 'docs/organization-map.md', 'papers'],
  ['universal-os', 'docs/aift-universal-os-alignment.md', 'papers'],
  ['security-and-privacy', 'docs/security-and-privacy.md', 'papers'],
  ['aethercore-white-paper', null, 'research', 'aethercore-white-paper-volume-i.pdf', 'The AetherCore White Paper, Volume I'],
  ['aethercore-studies', 'research/aethercore-test-001/README.md', 'research', 'aethercore-empirical-trust-density-covid.pdf', 'AetherCore Test 001: Trust Density and COVID Shock Recovery (Study Overview)'],
  ['aethercore-review-packet', 'docs/aethercore-external-review-packet.md', 'research'],
  ['aethercore-test-001', 'research/aethercore-test-001/report/aethercore_test_001_report.md', 'research'],
  ['aethercore-test-002', 'research/aethercore-test-001/report/aethercore_test_002_behavioral_resistance.md', 'research'],
  ['aethercore-test-003', 'research/aethercore-test-001/report/aethercore_test_003_trust_taxonomy.md', 'research'],
  ['aethercore-test-004', 'research/aethercore-test-001/report/aethercore_test_004_robustness.md', 'research'],
  ['aethercore-test-005', 'research/aethercore-test-001/report/aethercore_test_005_timing_statecapacity.md', 'research'],
  ['aethercore-test-006', 'research/aethercore-test-001/report/aethercore_test_006_mechanism_interactions.md', 'research'],
  ['aethercore-test-007', 'research/aethercore-test-001/report/aethercore_test_007_preshock_baseline.md', 'research'],
  ['aethercore-test-008', 'research/aethercore-test-001/report/aethercore_test_008_postshock_sphere.md', 'research'],
].map(([slug, path, group, pdf, title, commit]) => ({ slug, path, group, pdf, title, commit }));

// Plain explanations beside each document's own status line (never replacing it).
const STATUS_PLAIN = [
  [/founder-authored personal declaration/i, 'The founder’s own words about why the Federation exists. A personal letter, not a rule, a legal document or a financial promise. This page shows a reading excerpt; the complete letter is still being prepared.'],
  [/awaiting external review/i, 'Shared openly so outside experts can check it. No outside review has been completed yet.'],
  [/doctrine draft|foundational doctrine|constitutional doctrine/i, 'A working draft of the Federation’s teaching. It may still change.'],
  [/draft basis for future constitution/i, 'Draft wording that may later be adapted into the Constitution. Not yet adopted.'],
  [/source synthesis/i, 'A gathering-together of earlier project discussions, not a finished specification.'],
  [/discovery snapshot/i, 'A snapshot of what existed when it was written.'],
];
const RESEARCH_LIMITS = ['No causal proof is claimed.', 'No formal peer review is claimed.', 'No independent replication is claimed.'];

// ------------------------------------------------------------ tiny markdown
const bySource = Object.fromEntries(DOCS.filter(d => d.path).map(d => [d.path, d]));
function rewriteHref(href, fromPath) {
  if (/^(https?:|mailto:|#)/i.test(href)) return href;
  const [p, hash = ''] = href.split('#');
  const target = posix.normalize(posix.join(posix.dirname(fromPath), p));
  if (bySource[target]) return `${bySource[target].slug}.html${hash ? '#' + hash : ''}`;
  return `${REPO}/blob/${SOURCE_COMMIT}/${target}${hash ? '#' + hash : ''}`;
}
function inline(text, fromPath) {
  const codes = [];
  let s = esc(text).replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => {
    const file = posix.basename(src);
    if (/^docs\/images\/aetherion\//.test(src.replace(/&amp;/g, '&')) && existsSync(join(ROOT, 'data/library/images', file)))
      return `<img src="../data/library/images/${file}" alt="${alt}" loading="lazy" decoding="async" width="1800" height="950">`;
    return `<a href="${esc(rewriteHref(src.replace(/&amp;/g, '&'), fromPath))}">Figure: ${alt || file}</a>`;
  });
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, label, href) => `<a href="${esc(rewriteHref(href.replace(/&amp;/g, '&'), fromPath))}">${label}</a>`);
  s = s.replace(/&lt;(https?:\/\/[^&\s]+)&gt;/g, '<a href="$1">$1</a>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<em>$2</em>').replace(/(^|\W)_([^_\s][^_]*?)_(?!\w)/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
}
const anchor = t => t.toLowerCase().replace(/<[^>]+>/g, '').replace(/&[a-z#0-9]+;/g, '').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-');

export function markdown(md, fromPath) {
  const lines = md.replace(/\r/g, '').split('\n');
  const out = [], toc = [];
  let i = 0, para = [];
  const flush = () => { if (para.length) { out.push(`<p>${inline(para.join(' '), fromPath)}</p>`); para = []; } };
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flush(); const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++; out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`); continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*$/);
    if (h) {
      flush(); const level = Math.min(6, h[1].length + 1); const html = inline(h[2], fromPath); const id = anchor(html);
      if (level === 2 && !out.length) { i++; continue; } // document title is the page h1
      if (level <= 3) toc.push({ id, text: html.replace(/<[^>]+>/g, ''), level });
      out.push(`<h${level} id="${id}">${html}</h${level}>`); i++; continue;
    }
    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) { flush(); out.push('<hr>'); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1])) {
      flush(); const row = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const headCells = row(line); i += 2; const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(row(lines[i++]));
      out.push(`<div class="table"><table><thead><tr>${headCells.map(c => `<th>${inline(c, fromPath)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c, fromPath)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush(); const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${markdown(buf.join('\n'), fromPath).html}</blockquote>`); continue;
    }
    const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (li) {
      flush(); const ordered = /\d/.test(li[2]); const items = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (m) { items.push({ depth: Math.floor(m[1].length / 2), text: m[3] }); i++; }
        else if (/^\s{2,}\S/.test(lines[i]) && items.length) { items.at(-1).text += ' ' + lines[i].trim(); i++; }
        else break;
      }
      const item = it => `<li>${inline(it.text.replace(/^\[( |x)\]\s*/i, (m, x) => (x.trim() ? '\u2611 ' : '\u2610 ')), fromPath)}`;
      let html = ''; const stack = [];
      for (const it of items) {
        if (!stack.length) { const tag = ordered ? 'ol' : 'ul'; stack.push(tag); html += `<${tag}>${item(it)}`; continue; }
        const d = Math.min(it.depth, stack.length); // at most one level deeper
        if (d > stack.length - 1) { stack.push('ul'); html += `<ul>${item(it)}`; }
        else { while (stack.length - 1 > d) html += `</li></${stack.pop()}>`; html += `</li>${item(it)}`; }
      }
      while (stack.length) html += `</li></${stack.pop()}>`;
      out.push(html); continue;
    }
    if (!line.trim()) { flush(); i++; continue; }
    para.push(line.trim()); i++;
  }
  flush();
  return { html: out.join('\n'), toc };
}

// --------------------------------------------------------------- per doc
function load(doc) {
  if (!doc.path) return { title: doc.title, status: null, summary: 'Available to read as a PDF.', words: 0, body: null, toc: [] };
  const md = readFileSync(join(SRC, doc.path), 'utf8');
  const title = doc.title ?? (md.match(/^#\s+(.+)$/m)?.[1] ?? doc.slug).replace(/[*_`]/g, '').trim();
  const status = md.match(/^\s*(?:\*\*)?Status:?(?:\*\*)?:?\s*(.+)$/mi)?.[1]?.replace(/[*_`]/g, '').trim() ?? null;
  const body = md.replace(/^#\s+.+$/m, '');
  const paras = body.split(/\n\s*\n/).map(p => p.trim()).filter(p => p && !/^(#|\||```|[-*+] |\d+[.)] |>|!\[|<)/.test(p) && !/^(\*\*)?(Status|Scope|Date|Purpose|Last updated|Last reviewed|Document ID)\b/i.test(p));
  const summary = (paras[0] ?? '').replace(/\s+/g, ' ').replace(/[*_`]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  const words = md.split(/\s+/).length;
  let { html, toc } = markdown(body, doc.path);
  // The summary is shown as the page's opening line; do not repeat it as the first paragraph.
  const first = html.match(/^<p>([\s\S]*?)<\/p>\n?/);
  const plainText = t => t.replace(/<[^>]+>/g, '').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
  if (first && summary && summary.length <= 420 && plainText(first[1]) === plainText(esc(summary))) html = html.slice(first[0].length);
  return { title, status, summary, words, body: html, toc };
}

const minutes = w => Math.max(1, Math.round(w / 230));
const plainStatus = s => STATUS_PLAIN.find(([re]) => re.test(s ?? ''))?.[1] ?? null;
const short = (s, n = 220) => (s.length > n ? s.slice(0, s.lastIndexOf(' ', n)) + '…' : s);

function docPage(doc, info, prev, next) {
  const group = GROUPS[doc.group];
  const plain = plainStatus(info.status);
  const source = doc.path ? `${REPO}/blob/${doc.commit ?? SOURCE_COMMIT}/${doc.path}` : null;
  const pdf = doc.pdf ? PDF + doc.pdf : null;
  return `${head({ title: `${info.title} — Library — AI Freedom Trust Federation`, description: short(info.summary || `${info.title}, from the AI Freedom Trust Federation library.`, 160), canonicalPath: `library/${doc.slug}`, styles: ['../tree/tree.css', 'library.css'] })}
<body class="library-doc" data-group="${doc.group}">
${siteHeader({ section: 'library' })}
  <main id="main">
    <nav class="crumbs" aria-label="You are here"><a href="index.html">Library</a> <span aria-hidden="true">›</span> <a href="index.html#${doc.group}">${esc(group.name)}</a></nav>
    <header class="doc-head">
      <p class="part-label">${esc(group.name)}${info.words ? ` · ${minutes(info.words)} min read` : ''}</p>
      <h1>${esc(info.title)}</h1>
      ${info.summary ? `<p class="lede">${esc(short(info.summary, 420))}</p>` : ''}
      <div class="doc-facts">
        ${info.status ? `<div class="sure"><h2>Where this stands</h2><p class="status-line">${esc(info.status)}</p>${plain ? `<p>${esc(plain)}</p>` : ''}</div>` : ''}
        ${doc.group === 'research' ? `<div class="sure limits"><h2>Please keep in mind</h2><p>This is early, exploratory research. It looks for patterns in data.</p><ul>${RESEARCH_LIMITS.map(l => `<li>${esc(l)}</li>`).join('')}</ul></div>` : ''}
        <p class="doc-links">${pdf ? `<a class="begin" href="${pdf}">Read the PDF</a>` : ''}${source ? `<a href="${source}">View the original</a>` : ''}</p>
      </div>
    </header>
    ${info.body ? `<div class="doc-layout">
      ${info.toc.length > 3 ? `<nav class="toc" aria-label="In this document"><details open><summary>In this document</summary><ol>${info.toc.filter(t => t.level === Math.min(...info.toc.map(x => x.level))).map(t => `<li><a href="#${t.id}">${t.text}</a></li>`).join('')}</ol></details></nav>` : ''}
      <article class="doc-body">
${info.body}
      </article>
    </div>` : `<p class="muted">This work is published as a designed PDF.</p>`}
    <nav class="walk" aria-label="More from the Library">
      ${prev ? `<a class="walk-prev" href="${prev.doc.slug}.html"><span>Previous</span>${esc(prev.info.title)}</a>` : '<span></span>'}
      <a class="walk-all" href="index.html">The whole Library</a>
      ${next ? `<a class="walk-next" href="${next.doc.slug}.html"><span>Next</span>${esc(next.info.title)}</a>` : '<span></span>'}
    </nav>
  </main>
${siteFooter({ note: 'Every Library page shows the complete original writing from the Federation’s public research and doctrine record. Drafts, plans and hopes are labelled as such.', links: [[`${REPO}`, 'The research and doctrine record']] })}
  <script type="module" src="library.js"></script>
</body>
</html>
`;
}

function hubPage(all) {
  const sections = Object.entries(GROUPS).map(([key, g]) => {
    const list = all.filter(a => a.doc.group === key);
    return `
    <section class="part" id="${key}" data-group="${key}">
      <header><h2>${esc(g.name)}</h2><p>${esc(g.intro)}</p></header>
      <ul class="cards">${list.map(({ doc, info }) => `
        <li data-text="${esc((info.title + ' ' + info.summary).toLowerCase())}">
          <a href="${doc.slug}.html"><strong>${esc(info.title)}</strong><span class="desc">${esc(short(info.summary, 180))}</span><span class="meta">${info.words ? `${minutes(info.words)} min read` : 'PDF'}${doc.pdf && info.words ? ' · PDF available' : ''}</span></a>
        </li>`).join('')}
      </ul>
    </section>`;
  }).join('');
  return `${head({ title: 'Library — AI Freedom Trust Federation', description: `Read ${all.length} writings from the AI Freedom Trust Federation: its teachings, papers and early research, each shown in full.`, canonicalPath: 'library/', styles: ['../tree/tree.css', 'library.css'] })}
<body class="library-hub">
${siteHeader({ section: 'library' })}
  <main id="main">
    <section class="doc-head hub">
      <p class="part-label">Read</p>
      <h1>The Library</h1>
      <p class="lede">${all.length} writings from the Federation — what it believes, what it is designing, and what it is testing. Every one is shown in full, in its own words.</p>
      <p class="hub-note">Drafts, plans and hopes are labelled, and research shows its limits up front.</p>
    </section>
    <section class="finder" aria-label="Find a writing">
      <label class="search"><span>Find a writing</span><input type="search" id="find" placeholder="Try “trust”, “economy” or “governance”" autocomplete="off"></label>
      <div class="filters" role="group" aria-label="Show only">${Object.entries(GROUPS).map(([k, g]) => `<button type="button" class="filter" data-filter="${k}" aria-pressed="false">${esc(g.name)} <span>${all.filter(a => a.doc.group === k).length}</span></button>`).join('')}</div>
      <p class="found" id="found" role="status" aria-live="polite">${all.length} writings</p>
    </section>
${sections}
  </main>
${siteFooter({ note: 'The Library gathers the Federation’s public writings. Each page shows the original text and says plainly whether it is a teaching, a proposal or early research.', links: [[REPO, 'The research and doctrine record']] })}
  <script type="module" src="library.js"></script>
</body>
</html>
`;
}

export function build() {
  const all = DOCS.map(doc => ({ doc, info: load(doc) }));
  const files = { 'index.html': hubPage(all) };
  all.forEach((a, i) => { files[`${a.doc.slug}.html`] = docPage(a.doc, a.info, all[i - 1], all[i + 1]); });
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = build();
  const check = process.argv.includes('--check');
  const stale = [];
  if (!check) mkdirSync(OUT, { recursive: true });
  for (const [name, html] of Object.entries(files)) {
    const path = join(OUT, name);
    if (check) { if (!existsSync(path) || readFileSync(path, 'utf8') !== html) stale.push(name); }
    else writeFileSync(path, html);
  }
  const extra = existsSync(OUT) ? readdirSync(OUT).filter(f => f.endsWith('.html') && !files[f]) : [];
  if (check && (stale.length || extra.length)) {
    console.error(`library/ is stale: ${[...stale, ...extra.map(f => f + ' (orphan)')].join(', ')}\nRun: node scripts/build-library-pages.mjs`);
    process.exit(1);
  }
  console.log(check ? `library/ is current: ${Object.keys(files).length} pages` : `wrote ${Object.keys(files).length} pages to library/`);
}
