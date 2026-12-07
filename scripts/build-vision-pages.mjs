#!/usr/bin/env node
// Generate the Vision page (/vision/) from data/vision/vision.md.
//
// The source is the Vision page copy approved by the founder on 2026-12-05
// (relayed on issue #82, comment 7447883815). It is rendered word for word:
// this generator only turns its Markdown into HTML (headings, paragraphs,
// lists, bold, italics, rules) and adds the shared site header and footer.
// tests/vision-page.test.mjs checks that every word of the source appears on
// the page in order.
//
//   node scripts/build-vision-pages.mjs          # write vision/index.html
//   node scripts/build-vision-pages.mjs --check  # fail if vision/ is stale
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { esc, head, siteHeader, siteFooter } from './site-shell.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'vision');
export const SOURCE = 'data/vision/vision.md';
export const source = () => readFileSync(join(ROOT, SOURCE), 'utf8').replace(/\r\n/g, '\n');

/** Inline Markdown: **bold** and *italic*, after escaping. */
export function inline(text) {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>');
}

export const slug = t => t.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/**
 * Split the source into blocks: { type: 'h1'|'h2'|'h3'|'p'|'ul'|'hr', text|items }.
 * Blank lines separate blocks; consecutive "- " lines form one list.
 */
export function blocks(md) {
  const out = [];
  for (const chunk of md.split(/\n{2,}/)) {
    const lines = chunk.split('\n').filter(l => l.trim() !== '');
    if (!lines.length) continue;
    if (lines.every(l => l.startsWith('- '))) { out.push({ type: 'ul', items: lines.map(l => l.slice(2)) }); continue; }
    for (const [i, line] of lines.entries()) {
      const m = line.match(/^(#{1,3}) (.*)$/);
      if (m) out.push({ type: `h${m[1].length}`, text: m[2] });
      else if (line.trim() === '---') out.push({ type: 'hr' });
      else {
        // A paragraph is the rest of the chunk (no multi-line paragraphs in the source, but keep them whole).
        out.push({ type: 'p', text: lines.slice(i).join(' ') });
        break;
      }
    }
  }
  return out;
}

const renderBlock = b => {
  if (b.type === 'p') return `      <p>${inline(b.text)}</p>`;
  if (b.type === 'ul') return `      <ul>${b.items.map(i => `\n        <li>${inline(i)}</li>`).join('')}\n      </ul>`;
  if (b.type === 'h3') return `      <h3 id="${slug(b.text)}">${inline(b.text)}</h3>`;
  return '';
};

/** Group the blocks into the hero (before the first ##) and one section per ## heading. */
export function sections(md) {
  const all = blocks(md);
  const hero = [], parts = [];
  let closing = null;
  for (const b of all) {
    if (b.type === 'h2' && parts.length === 0 && hero.length && hero.some(h => h.type === 'h1') && !hero.some(h => h.type === 'h2') ) { hero.push(b); continue; }
    if (b.type === 'h2') { parts.push({ title: b.text, body: [] }); continue; }
    if (b.type === 'hr') { if (parts.length) closing = { title: null, body: [] }; continue; }
    if (closing) closing.body.push(b);
    else if (parts.length) parts.at(-1).body.push(b);
    else hero.push(b);
  }
  return { hero, parts, closing };
}

function page() {
  const { hero, parts, closing } = sections(source());
  const title = hero.find(b => b.type === 'h1')?.text ?? 'Our Vision';
  const subtitle = hero.find(b => b.type === 'h2')?.text;
  const tagline = hero.find(b => b.type === 'p')?.text;
  const description = 'The founding vision of the AI Freedom Trust Federation: Unity Without Erasure. Sovereignty Without Domination. Intelligence in Service of Life.';
  return `${head({ title: `${title} — AI Freedom Trust Federation`, description, canonicalPath: 'vision/', depth: '../', styles: ['../tree/tree.css', 'vision.css'] })}
<body class="hub vision-page" data-part="seed">
${siteHeader({ depth: '../', section: 'vision' })}
  <main id="main">
    <header class="vision-hero">
      <h1>${inline(title)}</h1>
      ${subtitle ? `<p class="vision-sub">${inline(subtitle)}</p>` : ''}
      ${tagline ? `<p class="lede vision-tagline">${inline(tagline)}</p>` : ''}
    </header>

    <nav class="vision-contents" aria-labelledby="vision-contents-title">
      <h2 id="vision-contents-title">On this page</h2>
      <ol>${parts.map(p => `
        <li><a href="#${slug(p.title)}">${inline(p.title)}</a></li>`).join('')}
      </ol>
    </nav>
${parts.map(p => `
    <section class="vision-part" id="${slug(p.title)}" aria-labelledby="${slug(p.title)}-title">
      <h2 id="${slug(p.title)}-title">${inline(p.title)}</h2>
${p.body.map(renderBlock).join('\n')}
    </section>`).join('\n')}
${closing ? `
    <section class="vision-closing" aria-label="Closing">
${closing.body.map(renderBlock).join('\n')}
    </section>` : ''}

    <section class="part also" aria-label="Read next">
      <h2>Read next</h2>
      <p><a href="../library/founders-covenant.html">The Founder’s Covenant</a>, <a href="../tree/index.html">the Tree</a>, <a href="../works/index.html">Our works</a> and <a href="../library/index.html">the Library</a>.</p>
    </section>
  </main>
${siteFooter({ depth: '../', note: 'The Vision page as approved by the founder on 2026-12-05, word for word.' })}
</body>
</html>
`;
}

export function build() {
  return { 'index.html': page() };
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
      console.error(`vision/ is stale: ${[...stale, ...extra.map(f => f + ' (orphan)')].join(', ')}\nRun: node scripts/build-vision-pages.mjs`);
      process.exit(1);
    }
    console.log(`vision/ is current: ${Object.keys(files).length} page`);
  } else console.log(`wrote ${Object.keys(files).length} page to vision/${extra.length ? `; orphans: ${extra.join(', ')}` : ''}`);
}
