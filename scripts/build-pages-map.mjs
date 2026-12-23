// Builds pages.html, "Every page on this site": the newcomer map of the whole
// site, in the shared design. The older pages come from scripts/site-bar.mjs so
// the map and each page's own bar always describe a page the same way.
//
//   node scripts/build-pages-map.mjs          # write pages.html
//   node scripts/build-pages-map.mjs --check  # CI: fail if pages.html is stale
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { head, siteHeader, siteFooter, esc, worksSlug } from './site-shell.mjs';
import { PAGES } from './site-bar.mjs';

const root = new URL('../', import.meta.url);

/** Project websites, carried over word for word from the earlier pages map. */
export const PROJECTS = [
  {"status": "Public portal", "name": "www.aifreedomtrust.com", "about": "Main public portal and federation project map.", "repo": "www.aifreedomtrust.com", "links": [["https://aifreedomtrustfederation.github.io/www.aifreedomtrust.com/", "Project page"], ["https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com", "Repository"]]},
  {"status": "Publishing", "name": "Booksmith AI", "about": "Federated publishing studio, registry-backed books, source intake, citation registry, and author workflow.", "repo": "booksmith-ai", "links": [["https://aifreedomtrustfederation.github.io/booksmith-ai/", "Project page"], ["https://aifreedomtrustfederation.github.io/booksmith-ai/studio/", "Studio"], ["https://github.com/AIFreedomTrustFederation/booksmith-ai", "Repository"]]},
  {"status": "Research and doctrine", "name": "AI Freedom Trust", "about": "Public papers, research packets, PDFs, doctrine, review packets, and reproducibility materials.", "repo": "AI-Freedom-Trust", "links": [["https://aifreedomtrustfederation.github.io/AI-Freedom-Trust/", "Project page"], ["https://github.com/AIFreedomTrustFederation/AI-Freedom-Trust", "Repository"]]},
  {"status": "Federation core", "name": "AIFT Forge", "about": "Agentic forge, operating doctrine, profile templates, and coordination patterns.", "repo": "AIFT-Forge", "links": [["https://aifreedomtrustfederation.github.io/AIFT-Forge/", "Project page"], ["https://github.com/AIFreedomTrustFederation/AIFT-Forge", "Repository"]]},
  {"status": "Infrastructure", "name": "VPS Foundry", "about": "Cloud app foundry, provider-node network, routing, deployment, registry, and naming foundations.", "repo": "VPS", "links": [["https://aifreedomtrustfederation.github.io/VPS/", "Project page"], ["https://github.com/AIFreedomTrustFederation/VPS", "Repository"]]},
  {"status": "Aetherion", "name": "Aether Coin / Biozone Currency", "about": "Wallet, regenerative value protocol, stewardship UX, and cryptographic trust interface research.", "repo": "Aether_Coin_biozonecurrency", "links": [["https://aifreedomtrustfederation.github.io/Aether_Coin_biozonecurrency/", "Project page"], ["https://github.com/AIFreedomTrustFederation/Aether_Coin_biozonecurrency", "Repository"]]},
  {"status": "Applied business", "name": "Capital City Provisions", "about": "Premium provisions operations, quote capture, customer concierge, and delivery workflow.", "repo": "capital-city-provisions", "links": [["https://aifreedomtrustfederation.github.io/capital-city-provisions/", "Project page"], ["https://github.com/AIFreedomTrustFederation/capital-city-provisions", "Repository"]]},
  {"status": "Prototype", "name": "Biozone Harmony Boost", "about": "Circleunchain and Biozoe concept UI connected to regenerative value and federation stewardship.", "repo": "biozone-harmony-boost", "links": [["https://aifreedomtrustfederation.github.io/biozone-harmony-boost/", "Project page"], ["https://github.com/AIFreedomTrustFederation/biozone-harmony-boost", "Repository"]]},
  {"status": "Local AI", "name": "TheMindofAll", "about": "Local-first model and memory hub for manifests, datasets, artifacts, and reproducible model records.", "repo": "TheMindofAll", "links": [["https://aifreedomtrustfederation.github.io/TheMindofAll/", "Project page"], ["https://github.com/AIFreedomTrustFederation/TheMindofAll", "Repository"]]},
];

const START_HERE = [
  ['index.html', 'Home', 'What the Federation is, in a few sentences, and where to go next.'],
  ['login.html', 'Federation Identity', 'Sign in, create an account, or continue as a guest.'],
  ['index.html#umbrella', 'Our vision', 'Why the Federation exists and the principles it answers to.'],
  ['vision/index.html', 'The founding vision', 'The Federation’s vision in full, as approved by the founder.'],
  ['tree/index.html', 'The Tree', 'The big picture, one stage at a time, with how sure we are about each part.'],
  ['works/index.html', 'Our works', 'Every public project, described in its own words.'],
  ['library/index.html', 'Library', 'The Federation’s papers and writings, kept whole.'],
  ['explore/index.html', 'Explore', 'Three ways to wander across all of it.'],
  ['explorer/index.html', 'CircleUnchain Explorer', 'Inspect the preserved commissioning excerpt and public development evidence; production commissioning remains unverified.'],
];

const TAG_ORDER = ['Guided journey', 'Interactive', 'Interactive map', 'Overview', 'Reflection', 'Status board', 'Tool', 'Earlier version'];
const PRESERVED = ['living-universe-full.html', 'Preserved release', 'The complete Living Universe release, kept exactly as it was published.'];

const card = (href, title, desc, tag) => `
        <li><a href="${href}"><strong>${esc(title)}</strong>${tag ? `<span class="pm-tag">${esc(tag)}</span>` : ''}<span class="desc">${esc(desc)}</span><span class="go" aria-hidden="true">Open →</span></a></li>`;

/** Plain names for the older pages (their own <title>s are often generic, e.g. "AIFT"). */
const NAMES = {
  'atlas.html': 'Convergence Atlas',
  'cinematic-world.html': 'Awakening of the Tree',
  'living-spectrum.html': 'The Tree of Emergence',
  'living-universe.html': 'The Living Universe',
  'living-universe-explorer.html': 'Tree of Emergence explorer',
  'root-lineage.html': 'Root Lineage Explorer',
  'semantic-scene.html': 'The Living Lineage',
  'constellations.html': 'Federation Constellations',
  'living-mathematics.html': 'Living Mathematics',
  'release-readiness.html': 'Release readiness',
  'evidence-expedition.html': 'Evidence Expedition',
  'evidence-quest-atlas.html': 'Paths of Discovery',
  'portable-evidence-theatre.html': 'Theatre of Living Stories',
  'living-universe-expedition.html': 'Source-to-Outcome Expedition',
  'living-universe-2.html': 'Living Universe 2.0',
  'living-universe-3.html': 'Living Universe 3.0',
  'docs/organization-map.html': 'How the Federation is organised',
  'living-universe-full.html': 'The Living Universe (full release)',
};
const titleOf = file => { if (!NAMES[file]) throw new Error(`no plain name for ${file}`); return NAMES[file]; };

export function render() {
  const older = [...PAGES, PRESERVED].sort((a, b) => TAG_ORDER.concat('Preserved release').indexOf(a[1]) - TAG_ORDER.concat('Preserved release').indexOf(b[1]));
  const projects = PROJECTS.map(p => {
    const works = `works/${worksSlug(p.repo)}.html`;
    const links = [...(existsSync(new URL(works, root)) ? [[works, 'About this project']] : []), ...p.links];
    return `
        <li class="pm-project"><div><span class="pm-tag">${esc(p.status)}</span><strong>${esc(p.name)}</strong><span class="desc">${esc(p.about)}</span><span class="pm-links">${links.map(([h, l]) => `<a href="${esc(h)}">${esc(l)}</a>`).join('')}</span></div></li>`;
  }).join('');
  return `${head({ title: 'Every page on this site | AI Freedom Trust Federation', description: 'A plain map of every page on aifreedomtrust.com — where to start, the interactive experiences, tools and earlier versions, and each project’s own website.', canonicalPath: 'pages', depth: '', styles: ['tree/tree.css', 'explore/explore.css', 'pages.css'] }).replace('<meta name="viewport"', '<meta name="robots" content="index,follow">\n  <meta name="viewport"')}
<body class="hub pages-map" data-part="newSeeds">
${siteHeader({ depth: '' })}
  <main id="main">
    <section class="explore-hero">
      <p class="part-label">Site map</p>
      <h1>Every page on this site</h1>
      <p class="lede">Everything in one list. If you are new, the first group is the place to start; the rest are deeper, more interactive or older.</p>
    </section>

    <section class="part" aria-labelledby="pm-start"><h2 id="pm-start">Start here</h2>
      <ul class="cards doors">${START_HERE.map(([h, t, d]) => card(h, t, d)).join('')}
      </ul>
    </section>

    <section class="part" aria-labelledby="pm-interactive"><h2 id="pm-interactive">Interactive pages, tools and earlier versions</h2>
      <p class="hub-note">Most of these work best on a computer or tablet. Pages marked “Tool” need a file from your own device; pages marked “Earlier version” are kept for reference.</p>
      <ul class="cards doors">${older.map(([f, tag, text]) => card(f, titleOf(f), text, tag)).join('')}
      </ul>
    </section>

    <section class="part" aria-labelledby="public-pages-title"><h2 id="public-pages-title">Project websites</h2>
      <p class="hub-note">Each project also has its own website and code. A project website only opens once that project has GitHub Pages turned on, so a few of these links may not work yet.</p>
      <ul class="cards pm-projects">${projects}
      </ul>
    </section>
  </main>
${siteFooter({ depth: '', note: 'AI Freedom Trust Federation — built in public, governed by consent, and returned to human purpose.', links: [['docs/github-pages-map.md', 'Full GitHub Pages map'], ['https://github.com/AIFreedomTrustFederation', 'GitHub']] })}
</body>
</html>
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = new URL('pages.html', root);
  const next = render();
  if (process.argv.includes('--check')) {
    if (readFileSync(url, 'utf8') !== next) { console.error('pages.html is stale: run node scripts/build-pages-map.mjs'); process.exit(1); }
    console.log('pages.html current');
  } else { writeFileSync(url, next); console.log('pages.html written'); }
}
