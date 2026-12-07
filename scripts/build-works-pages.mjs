#!/usr/bin/env node
// Generate the public "Our works" pages (/works/): one page per PUBLIC
// Federation repository, built only from that repository's own README,
// aift.repo.json and license file, vendored unmodified in
// data/our-works/<Repository>/ with a source.json record of the exact commit
// and blob ids (scripts/vendor-our-works.mjs, scripts/verify-works-evidence.mjs).
//
// The title, summary, "at a glance" table, opening paragraphs and section list
// are copied from the README verbatim (inline links, bold and code kept). The
// layer comes from aift.repo.json. Forks get their README's title, first plain
// paragraph and headings, under a note saying they are forks. This script only adds plain-language
// framing for newcomers (headings and short notes). It never states maturity,
// status or achievements beyond what the README itself says.
//
//   node scripts/build-works-pages.mjs          # write works/*.html
//   node scripts/build-works-pages.mjs --check  # fail if works/ is stale
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { esc, head, siteHeader, siteFooter, worksSlug } from './site-shell.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'works');
const DATA = join(ROOT, 'data/our-works');
const ORG = 'https://github.com/AIFreedomTrustFederation';
/** Never published, whatever is vendored. */
export const PRIVATE = ['tastycutz', 'repo-brainstorm-backend-forge', 'c-848263'];
/**
 * Public repositories with a page, in reading order. The commit, branch and
 * files of each copy come from data/our-works/<repo>/source.json (checked by
 * scripts/verify-works-evidence.mjs). `fork` marks repositories that began as
 * another project (operator handoff e7b8401); `upstream` is set only where the
 * repository's own README names the original.
 */
export const WORKS = [
  { repo: 'AI-Freedom-Trust' },
  { repo: 'AIFT-Genesis' },
  { repo: 'AIFT-Runtime' },
  { repo: 'www.aifreedomtrust.com' },
  { repo: 'AIFT-OS' },
  { repo: 'AIFT-Forge' },
  { repo: 'AetherianGovernance' },
  { repo: 'VPS' },
  { repo: 'Aether_Coin_biozonecurrency' },
  { repo: 'biozone-harmony-boost' },
  { repo: 'TheMindofAll' },
  { repo: 'booksmith-ai' },
  { repo: 'BookSmith-Federation-OS' },
  { repo: 'capital-city-provisions' },
  { repo: 'aifreedomtrustfederation.github.io' },
  { repo: '.github' },
  { repo: 'OpenMontage', fork: true, upstream: 'https://github.com/calesthio/OpenMontage' },
  { repo: 'mobox', fork: true },
  { repo: 'chktex', fork: true },
];

const atlas = JSON.parse(readFileSync(join(ROOT, 'data/living-atlas/living-atlas.manifest.json'), 'utf8'));
const atlasSlug = id => id.replace(/[^a-z0-9-]/g, '-');

// ------------------------------------------------------------ README parsing
const isTable = l => l.startsWith('|');
const isRule = l => l.trim() === '---';
/** Lines with fenced code blocks blanked, so `# comments` in code are never headings. */
const unfence = lines => { let inFence = false; return lines.map(l => { if (/^\s*(```|~~~)/.test(l)) { inFence = !inFence; return ''; } return inFence ? '' : l; }); };
/** Blank-line separated paragraphs, each joined into one line. */
const paragraphs = lines => lines.join('\n').split(/\n\s*\n/).map(p => p.trim().replace(/\s*\n\s*/g, ' ')).filter(Boolean);
/** Two-column Markdown table rows (header row and separator skipped). */
function readTable(lines, from) {
  const rows = [];
  let i = from;
  for (; i < lines.length && isTable(lines[i]); i++) {
    const m = lines[i].match(/^\|\s*(.*?)\s*\|\s*(.*?)\s*\|$/);
    if (!m || /^-+$/.test(m[1]) || i === from) continue;
    rows.push([m[1], m[2]]);
  }
  return { rows, end: i };
}

/**
 * Pull the newcomer-facing parts out of a Federation README: the title, the
 * bold one-line summary, the metadata table, the opening paragraphs (from the
 * title to the first `---` or `##` heading) and the `##` section list.
 */
export function parseReadme(md) {
  const lines = unfence(md.replace(/\r\n/g, '\n').split('\n'));
  const t = lines.findIndex(l => /^# /.test(l));
  const title = lines[t]?.slice(2).trim();
  let stop = lines.findIndex((l, j) => j > t && (isRule(l) || /^## /.test(l)));
  if (stop < 0) stop = lines.length;
  const headLines = lines.slice(t + 1, stop);
  const summaryLine = headLines.find(l => /^\*\*.+\*\*$/.test(l.trim()));
  const summary = summaryLine?.trim().slice(2, -2);
  let table = [];
  const ts = headLines.findIndex(isTable);
  const kept = headLines.map(l => (l === summaryLine ? '' : l));
  if (ts >= 0) {
    const { rows, end } = readTable(headLines, ts);
    table = rows;
    for (let j = ts; j < end; j++) kept[j] = '';
  } else {
    // A status table under a "Federation …" heading, when the head has none.
    const h = lines.findIndex(l => /^## .*federation/i.test(l));
    const s = h >= 0 ? lines.findIndex((l, j) => j > h && l.trim()) : -1;
    if (s >= 0 && isTable(lines[s])) table = readTable(lines, s).rows;
  }
  const intro = paragraphs(kept);
  const sections = lines.filter(l => /^## /.test(l)).map(l => l.slice(3).trim()).filter(Boolean);
  return { title, summary, table, intro, sections };
}

/**
 * A fork's README is written for the original project and seldom follows the
 * Federation layout. Take its title (a setext or <h1> title, if it has one), its first plain paragraph
 * and its headings; leave HTML blocks, badges and images out.
 */
export function parseForkReadme(md, isMarkdown) {
  const raw = md.replace(/\r\n/g, '\n').split('\n');
  const lines = isMarkdown ? unfence(raw) : raw;
  const setext = lines.findIndex((l, j) => j > 0 && /^=+$/.test(l.trim()) && lines[j - 1].trim());
  const htmlTitle = md.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1];
  // Only a title that heads the README counts; a later `# Installation` is a section.
  const title = (setext >= 0 ? lines[setext - 1].trim() : null) ?? htmlTitle?.trim() ?? null;
  const plainLine = l => l.trim() && !/^\s*(<|!\[|#|\||>|[-*+] |\d+\.|[=-]{3,}$|&nbsp;)/.test(l) && !/^\s*\[.*\]\(.*\)\s*$/.test(l);
  const blocks = lines.join('\n').split(/\n\s*\n/).map(b => b.split('\n'));
  const first = blocks.find(b => b.every(plainLine) && !(setext >= 0 && b.includes(lines[setext - 1])));
  const intro = first ? [first.map(l => l.trim()).join(' ')] : [];
  const sections = isMarkdown ? lines.filter(l => /^#{1,2} \S/.test(l)).map(l => l.replace(/^#+ /, '').trim()).filter(s => s !== title) : [];
  return { title, summary: null, table: [], intro, sections };
}

/** GitHub's heading anchor for a README section. */
export const anchor = h => h.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

/** Markdown inline text with links, bold and code reduced to plain words (used by tests). */
export const plain = s => s.replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1').replace(/\*\*/g, '').replace(/`/g, '');

/** Render inline Markdown (links, **bold**, `code`) safely; relative links resolve into the repository at its commit. */
export function inline(s, base) {
  const url = u => /^https?:\/\//.test(u) ? u : u.startsWith('#') ? `${base}#${u.slice(1)}` : `${base.replace(/\/blob\/([^/]+)\/[^/]+$/, '/blob/$1/')}${u}`;
  return s.split(/(\[[^\]]+\]\([^)\s]+\)|`[^`]+`|\*\*[^*]+\*\*)/).map(t => {
    let m;
    if ((m = t.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/))) return `<a href="${esc(url(m[2]))}">${inline(m[1], base)}</a>`;
    if ((m = t.match(/^`([^`]+)`$/))) return `<code>${esc(m[1])}</code>`;
    if ((m = t.match(/^\*\*([^*]+)\*\*$/))) return `<strong>${inline(m[1], base)}</strong>`;
    return esc(t);
  }).join('');
}

/** One paragraph of README text; `> ` quotes become a blockquote. */
const para = (p, base) => /^> /.test(p) ? `<blockquote><p>${inline(p.replace(/(^|\s)> /g, '$1').trim(), base)}</p></blockquote>` : `<p>${inline(p, base)}</p>`;

export const works = WORKS.filter(w => !PRIVATE.includes(w.repo)).map(w => {
  const dir = join(DATA, w.repo);
  const source = JSON.parse(readFileSync(join(dir, 'source.json'), 'utf8'));
  const file = role => source.files.filter(f => f.role === role);
  const readmePath = file('readme')[0].path;
  const readme = readFileSync(join(dir, readmePath), 'utf8');
  const manifest = file('manifest')[0];
  const meta = manifest ? JSON.parse(readFileSync(join(dir, manifest.path), 'utf8')) : null;
  const commit = source.commit.slice(0, 7);
  const repoUrl = `${ORG}/${w.repo}`;
  const readmeUrl = `${repoUrl}/blob/${commit}/${readmePath}`;
  const atlasEntity = atlas.entities.find(e => (e.links ?? []).some(l => l.uri === repoUrl));
  const parsed = w.fork ? parseForkReadme(readme, readmePath.endsWith('.md')) : parseReadme(readme);
  return { ...w, commit, source, readmePath, licenses: file('license'), slug: worksSlug(w.repo), meta, repoUrl, readmeUrl, atlasEntity, ...parsed, title: parsed.title ?? w.repo };
});

// ----------------------------------------------------------------- pages
const HEAD = (title, description, canonicalPath) => head({ title, description, canonicalPath, depth: '../', styles: ['../tree/tree.css', '../connections/connections.css', '../living-atlas/atlas.css', 'works.css'] });
const FOOTER = () => siteFooter({ depth: '../', note: 'Each project describes itself in its own repository. These pages copy that description word for word; only the headings and short notes are written for newcomers.', links: [['index.html', 'Our works'], ['../living-atlas/index.html', 'The Living Atlas']] });
const layerChip = w => w.meta ? `<span class="atlas-type">${esc(w.meta.layer)}</span>` : '<span class="atlas-type none">no aift.repo.json</span>';
/** One line for the hub card: the README's bold summary, else its first paragraph. */
const cardText = w => plain(w.summary ?? w.intro[0] ?? w.meta?.role ?? '');

function workPage(w, index) {
  const prev = works[index - 1], next = works[index + 1];
  const label = [w.fork ? 'fork' : null, w.meta ? `layer <code>${esc(w.meta.layer)}</code>` : null].filter(Boolean).join(' · ');
  return `${HEAD(`${w.repo} — Our works`, `${w.repo}: ${cardText(w)}`, `works/${w.slug}`)}
<body data-part="branches">
${siteHeader({ depth: '../', section: 'works' })}
  <main id="main">
    <nav class="crumbs" aria-label="You are here"><a href="index.html">Our works</a> <span aria-hidden="true">›</span> <span aria-current="page">${esc(w.repo)}</span></nav>
    <section class="work-hero">
      <p class="part-label">Our works${label ? ` · ${label}` : ''}</p>
      <h1>${inline(w.title, w.readmeUrl)}</h1>${w.summary ? `
      <p class="lede">${inline(w.summary, w.readmeUrl)}</p>` : ''}
    </section>
${w.fork ? `
    <section class="sure fork-note">
      <h2>A fork kept in the Federation</h2>
      <p>This repository is a fork: a copy of a project that began outside the Federation. The words below come from its README and describe that tool.</p>${w.upstream ? `
      <p>Its README names the original: <a href="${esc(w.upstream)}">${esc(w.upstream.replace(/^https:\/\/github\.com\//, ''))}</a>.</p>` : ''}
    </section>
` : ''}
    ${w.intro.length ? `<section class="own-words">
      <h2>In its own words</h2>
      ${w.intro.map(p => para(p, w.readmeUrl)).join('\n      ')}
      <p class="note">Copied word for word from ${w.fork ? 'the' : 'the opening of the'} project's README (commit <code>${esc(w.commit)}</code>).</p>
    </section>` : ''}

    ${w.table.length ? `<section class="sure glance">
      <h2>At a glance</h2>
      <dl class="facts">${w.table.map(([k, v]) => `
        <dt>${inline(k, w.readmeUrl)}</dt><dd>${inline(v, w.readmeUrl)}</dd>`).join('')}
      </dl>
      <p class="note">This table is the project's own, copied exactly.</p>
    </section>` : w.meta ? `<section class="sure glance">
      <h2>How it is registered</h2>
      <dl class="facts">
        <dt>Layer</dt><dd><code>${esc(w.meta.layer)}</code></dd>
        <dt>Role</dt><dd>${esc(w.meta.role)}</dd>
      </dl>
      <p class="note">Copied exactly from the project's Federation registration file, <code>aift.repo.json</code>.</p>
    </section>` : ''}${w.meta ? '' : `
    <p class="note no-manifest">This repository has no Federation registration file (<code>aift.repo.json</code>)${w.table.length ? '. The details above come only from its README.' : ', so no layer is recorded for it here.'}</p>`}

    ${w.sections.length ? `<section class="covers">
      <h2>What its README covers</h2>
      <p class="muted">The full README goes much further. Each part opens on GitHub.</p>
      <ol>${w.sections.map(s => `
        <li><a href="${esc(`${w.readmeUrl}#${anchor(s)}`)}">${esc(s)}</a></li>`).join('')}
      </ol>
    </section>` : ''}

    ${w.atlasEntity ? `<section class="visit">
      <h2>Also in the Living Atlas</h2>
      <p class="muted">The Living Atlas shows where this project fits on the Tree of Emergence and what it does not claim.</p>
      <ul><li><a href="../living-atlas/${esc(atlasSlug(w.atlasEntity.id))}.html">${esc(w.atlasEntity.label)}</a></li></ul>
    </section>` : ''}

    <nav class="walk" aria-label="Walk our works">
      ${prev ? `<a class="walk-prev" href="${prev.slug}.html"><span>Previous</span>${esc(prev.repo)}</a>` : '<span></span>'}
      <a class="walk-all" href="index.html">All our works</a>
      ${next ? `<a class="walk-next" href="${next.slug}.html"><span>Next</span>${esc(next.repo)}</a>` : '<span></span>'}
    </nav>

    <section class="sources">
      <h2>Read it at the source</h2>
      <ul>
        <li><a href="${esc(w.repoUrl)}">${esc(w.repo)} on GitHub</a></li>
        <li><a href="${esc(w.readmeUrl)}">The full README (commit ${esc(w.commit)})</a></li>${w.meta ? `
        <li><a href="${esc(`${w.repoUrl}/blob/${w.commit}/aift.repo.json`)}">Its Federation registration file, aift.repo.json</a></li>` : ''}${w.licenses.length ? w.licenses.map(l => `
        <li><a href="${esc(`${w.repoUrl}/blob/${w.commit}/${l.path}`)}">Its license file, ${esc(l.path)}</a></li>`).join('') : `
        <li class="muted">No license file at the top of the repository at this commit.</li>`}
      </ul>
    </section>
  </main>
${FOOTER()}
</body>
</html>
`;
}

function hubPage() {
  const forks = works.filter(w => w.fork).length;
  return `${HEAD('Our works — AI Freedom Trust Federation', `The Federation's ${works.length} public projects, each described in its own words.`, 'works/')}
<body class="hub" data-part="branches">
${siteHeader({ depth: '../', section: 'works' })}
  <main id="main">
    <nav class="crumbs" aria-label="You are here"><a href="../index.html">Home</a> <span aria-hidden="true">›</span> <span aria-current="page">Our works</span></nav>
    <section class="conn-hero">
      <p class="part-label">Explore</p>
      <h1>Our works</h1>
      <p class="lede">The Federation is made of separate projects. Each one keeps its own code and describes itself in its own words. These pages let you read those descriptions in one place.</p>
      <p class="hub-note">${works.length} public Federation projects have a page here, ${forks} of them forks of outside projects. To see how they fit together, open the <a href="../index.html#projects">project map on the home page</a>.</p>
    </section>

    <section class="finder" aria-label="Find a project">
      <label class="search"><span>Find a project</span><input type="search" id="find" placeholder="Try “book”, “governance” or “wallet”" autocomplete="off"></label>
      <div class="filters" role="group" aria-label="Show only"><button type="button" class="filter" data-filter="federation" aria-pressed="false">Federation projects <span>${works.length - forks}</span></button><button type="button" class="filter" data-filter="fork" aria-pressed="false">Forks <span>${forks}</span></button></div>
      <p class="found" id="found" role="status" aria-live="polite">${works.length} projects</p>
    </section>

    <section class="part">
      <ul class="cards">${works.map(w => `
        <li data-type="${w.fork ? 'fork' : 'federation'}" data-text="${esc([w.repo, plain(w.title), cardText(w), w.meta?.layer, w.meta?.role, w.fork ? 'fork' : ''].filter(Boolean).join(' ').toLowerCase())}"><a href="${w.slug}.html">${layerChip(w)}<strong>${esc(w.repo)}</strong><span class="desc">${esc(cardText(w))}</span>${w.fork ? '<span class="on-tree">Fork</span>' : ''}</a></li>`).join('')}
      </ul>
    </section>
  </main>
${FOOTER()}
  <script type="module" src="works.js"></script>
</body>
</html>
`;
}

// ------------------------------------------------------------------- write
export function build() {
  // Optional sections leave indent-only lines behind; trim them.
  const tidy = html => html.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n');
  const files = { 'index.html': tidy(hubPage()) };
  works.forEach((w, i) => { files[`${w.slug}.html`] = tidy(workPage(w, i)); });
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
  if (check) {
    if (stale.length || extra.length) {
      console.error(`works/ is stale: ${[...stale, ...extra.map(f => f + ' (orphan)')].join(', ')}\nRun: node scripts/build-works-pages.mjs`);
      process.exit(1);
    }
    console.log(`works/ is current: ${Object.keys(files).length} pages`);
  } else console.log(`wrote ${Object.keys(files).length} pages to works/${extra.length ? `; orphans: ${extra.join(', ')}` : ''}`);
}
