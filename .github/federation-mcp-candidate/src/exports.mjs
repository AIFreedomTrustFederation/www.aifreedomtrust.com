// Deterministic export generators for the Federation MCP gateway.
// Pure functions over a book's chapters — no external binaries, no npm
// dependencies. All bytes are deterministic (fixed zip timestamps), so a
// given manuscript always produces the same artifact and sha256.
//
// Honest capability statement (docs/aift-os/security.md §MCP):
// * markdown / epub / docx are real, verifiable serializations produced here.
// * pdf is NOT produced by the gateway: professional PDF rendering belongs to
//   the canonical Booksmith Runtime pipeline (LaTeX) on a commissioned,
//   isolated execution backend. request_export('pdf') returns a job with
//   status "blocked" and the exact reason — never a fake success.
import { PolicyError } from './policy.mjs';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Deterministic DOS timestamp: 2026-01-01 00:00:00.
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

export function buildZip(entries) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = enc.encode(name);
    if (nameBytes.length > 255) throw new PolicyError(400, 'invalid_name', 'entry name too long');
    const crc = crc32(data);
    const lh = new Uint8Array(30 + nameBytes.length);
    const dv = new DataView(lh.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);          // version needed
    dv.setUint16(6, 0x0800, true);      // UTF-8 names
    dv.setUint16(8, 0, true);           // method: STORE
    dv.setUint16(10, DOS_TIME, true);
    dv.setUint16(12, DOS_DATE, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, data.length, true);
    dv.setUint32(22, data.length, true);
    dv.setUint16(26, nameBytes.length, true);
    dv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);
    parts.push(lh, data);
    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, DOS_TIME, true);
    cv.setUint16(14, DOS_DATE, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd);
    offset += lh.length + data.length;
  }
  let cdSize = 0;
  for (const c of central) cdSize += c.length;
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const total = offset + cdSize + 22;
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of [...parts, ...central, eocd]) { out.set(part, p); p += part.length; }
  return out;
}

// NOTE: entity strings are built from \u0026 escapes so no HTML-entity
// decoding anywhere in the authoring pipeline can corrupt them.
export function xmlEscape(s) {
  const A = '\u0026';
  return String(s)
    .replace(new RegExp('[\u0026]', 'g'), A + 'amp;')
    .replace(/</g, A + 'lt;')
    .replace(/>/g, A + 'gt;')
    .replace(/"/g, A + 'quot;')
    .replace(/'/g, A + '#39;');
}

function paragraphsToXhtml(text) {
  const paras = String(text).split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  return paras.map((p) => `    <p>${xmlEscape(p).replace(/\n/g, ' ')}</p>`).join('\n');
}

export function buildMarkdown(book, chapters) {
  const lines = [`# ${book.title}`, ''];
  if (book.description) lines.push(`> ${book.description}`, '');
  lines.push(`- Book slug: ${book.slug}`, `- Chapters: ${chapters.length}`, `- Exported by: AIFT Federation MCP gateway (aift-mcp/0.1)`, '');
  for (const c of chapters) {
    lines.push(`## ${c.title}`, '', c.text, '');
  }
  return new TextEncoder().encode(lines.join('\n'));
}

export function buildEpub(book, chapters) {
  const enc = new TextEncoder();
  const bookId = `urn:aift-mcp:book:${book.slug}`;
  const items = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    ...chapters.map((c, i) => `<item id="ch${i + 1}" href="ch-${i + 1}.xhtml" media-type="application/xhtml+xml"/>`),
  ].join('\n    ');
  const spine = chapters.map((_, i) => `<itemref idref="ch${i + 1}"/>`).join('\n    ');
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${xmlEscape(bookId)}</dc:identifier>
    <dc:title>${xmlEscape(book.title)}</dc:title>
    <dc:language>en</dc:language>
    <dc:creator>AIFT Federation author</dc:creator>
  </metadata>
  <manifest>
    ${items}
  </manifest>
  <spine>
    ${spine}
  </spine>
</package>`;
  const nav = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>Contents</title></head>
  <body>
    <nav epub:type="toc">
      <h1>Contents</h1>
      <ol>
${chapters.map((c) => `        <li><a href="ch-${chapters.indexOf(c) + 1}.xhtml">${xmlEscape(c.title)}</a></li>`).join('\n')}
      </ol>
    </nav>
  </body>
</html>`;
  const chapterXhtml = (c) => `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>${xmlEscape(c.title)}</title></head>
  <body>
    <h1>${xmlEscape(c.title)}</h1>
${paragraphsToXhtml(c.text)}
  </body>
</html>`;
  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
  const entries = [
    { name: 'mimetype', data: enc.encode('application/epub+zip') },
    { name: 'META-INF/container.xml', data: enc.encode(container) },
    { name: 'OEBPS/content.opf', data: enc.encode(opf) },
    { name: 'OEBPS/nav.xhtml', data: enc.encode(nav) },
    ...chapters.map((c, i) => ({ name: `OEBPS/ch-${i + 1}.xhtml`, data: enc.encode(chapterXhtml(c)) })),
  ];
  return buildZip(entries);
}

export function buildDocx(book, chapters) {
  const enc = new TextEncoder();
  const heading = (t, lvl) => `<w:p><w:pPr><w:pStyle w:val="Heading${lvl}"/></w:pPr><w:r><w:t xml:space="preserve">${xmlEscape(t)}</w:t></w:r></w:p>`;
  const para = (t) => `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(t)}</w:t></w:r></w:p>`;
  const bodyParts = [heading(book.title, 1)];
  if (book.description) bodyParts.push(para(book.description));
  for (const c of chapters) {
    bodyParts.push(heading(c.title, 2));
    for (const p of String(c.text).split(/\n{2,}/).map((x) => x.trim()).filter(Boolean)) {
      bodyParts.push(para(p.replace(/\n/g, ' ')));
    }
  }
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
${bodyParts.join('\n')}
    <w:sectPr/>
  </w:body>
</w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>
</w:styles>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;
  const relsRoot = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
  const relsDoc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
  return buildZip([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(relsRoot) },
    { name: 'word/document.xml', data: enc.encode(document) },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(relsDoc) },
    { name: 'word/styles.xml', data: enc.encode(styles) },
  ]);
}

export const EXPORT_REASONS = {
  pdf: 'Professional PDF rendering runs the canonical Booksmith Runtime pipeline (LaTeX) and requires a commissioned, isolated Booksmith execution backend. The hosted gateway does not fake one: this job stays blocked until that backend exists. Export markdown/epub/docx today, or run the local Booksmith Runtime for PDF.',
};

export function exportArtifact(format, book, chapters) {
  switch (format) {
    case 'markdown': return { bytes: buildMarkdown(book, chapters), filename: `${book.slug}.md`, mimeType: 'text/markdown', kind: 'export-markdown' };
    case 'epub': return { bytes: buildEpub(book, chapters), filename: `${book.slug}.epub`, mimeType: 'application/epub+zip', kind: 'export-epub' };
    case 'docx': return { bytes: buildDocx(book, chapters), filename: `${book.slug}.docx`, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'export-docx' };
    default: throw new PolicyError(400, 'invalid_format', 'format must be markdown, epub, docx or pdf');
  }
}

export { crc32 };
