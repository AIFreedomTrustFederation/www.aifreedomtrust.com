// Shared header, menu and footer for generated newcomer pages
// (/tree/, /library/, /connections/, /living-atlas/, /works/, /explore/).
// One plain menu across the site: Our vision · The Tree · Our works · Library · Explore.

/** Page name under /works/ for a public Federation repository (e.g. "AIFT-Genesis" → "aift-genesis", ".github" → "github"). */
export const worksSlug = repo => repo.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** depth: '../' for pages one folder below the site root. section: 'tree' | 'library' | 'works' | 'explore'. */
/** Link-preview image (Tree of Emergence), absolute so every app can fetch it. */
export const SHARE_IMAGE = 'https://aifreedomtrust.com/assets/aift-share-tree.jpg';
export const SHARE_META = `  <meta property="og:image" content="${SHARE_IMAGE}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="The Tree of Emergence glowing in violet, green and red beside the words AI Freedom Trust Federation">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:image" content="${SHARE_IMAGE}">`;

/** The Living Universe world layer (compass, world map, journey, search, calm mode). */
export const worldAssets = depth => `  <link rel="stylesheet" href="${depth}assets/world/world.css">
  <script type="module" src="${depth}assets/world/world.mjs"></script>`;

export function head({ title, description, canonicalPath, depth = '../', styles = [] }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#020305">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="https://aifreedomtrust.com/${canonicalPath}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="https://aifreedomtrust.com/${canonicalPath}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
${SHARE_META}
  <link rel="icon" href="${depth}assets/living-spectrum/icon.svg" type="image/svg+xml">
${styles.map(s => `  <link rel="stylesheet" href="${s}">`).join('\n')}
${worldAssets(depth)}
</head>`;
}

export function siteHeader({ depth = '../', section }) {
  const item = (href, label, key) => `<a href="${href}"${section === key ? ' aria-current="page"' : ''}>${label}</a>`;
  return `
  <a class="skip" href="#main">Skip to content</a>
  <header class="site">
    <a class="brand" href="${depth}index.html"><span class="mark" aria-hidden="true"></span>AI Freedom Trust Federation</a>
    <nav aria-label="Main">
      ${item(`${depth}index.html#umbrella`, 'Our vision', 'vision')}
      ${item(`${depth}tree/index.html`, 'The Tree', 'tree')}
      ${item(`${depth}works/index.html`, 'Our works', 'works')}
      ${item(`${depth}library/index.html`, 'Library', 'library')}
      ${item(`${depth}explore/index.html`, 'Explore', 'explore')}
    </nav>
  </header>`;
}

/** Footer links: the site menu's places, then any section links whose label is not already there. */
export function footerLinks(depth, links = []) {
  const base = [[`${depth}index.html`, 'Home'], [`${depth}tree/index.html`, 'The Tree'], [`${depth}works/index.html`, 'Our works'], [`${depth}library/index.html`, 'Library'], [`${depth}explore/index.html`, 'Explore']];
  const seen = new Set(base.map(([, l]) => l));
  return [...base, ...links.filter(([, l]) => !seen.has(l))];
}

export function siteFooter({ depth = '../', note, links = [] }) {
  return `
  <footer class="site">
    <p>${note}</p>
    <p>${footerLinks(depth, links).map(([h, l]) => `<a href="${h}">${esc(l)}</a>`).join(' · ')}</p>
  </footer>`;
}

/** The approved site menu, in order: [label, path from the site root]. Tests check every generated page uses it. */
export const MENU = [
  ['Our vision', 'index.html#umbrella'],
  ['The Tree', 'tree/index.html'],
  ['Our works', 'works/index.html'],
  ['Library', 'library/index.html'],
  ['Explore', 'explore/index.html'],
];
