// Deterministic PDF 1.4 writer for Booksmith exports (no dependencies).
// Produces a real, standards-conforming PDF: US Letter pages, the standard
// Helvetica / Helvetica-Bold fonts (WinAnsiEncoding, no embedding needed),
// word-wrapped paragraphs with page breaks, a title page, chapter headings,
// and author illustrations embedded as JPEG (DCTDecode) image XObjects.
// No timestamps are written, so identical manuscripts give identical bytes.
// This is a portable reading/printing PDF; the canonical Booksmith Runtime's
// LaTeX pipeline remains the professional typesetting path.

const W = {
  regular: [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584],
  bold: [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584],
};

const WINANSI_EXTRA = new Map([
  [0x20ac, 0x80], [0x2026, 0x85], [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93], [0x201d, 0x94],
  [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97], [0x2122, 0x99],
]);

// Map a JS string to WinAnsi byte codes; unsupported characters become '?'.
export function toWinAnsi(s) {
  const out = [];
  for (const ch of String(s)) {
    const cp = ch.codePointAt(0);
    if (cp === 0x09) out.push(0x20);
    else if (cp >= 0x20 && cp <= 0x7e) out.push(cp);
    else if (cp >= 0xa0 && cp <= 0xff) out.push(cp);
    else if (WINANSI_EXTRA.has(cp)) out.push(WINANSI_EXTRA.get(cp));
    else out.push(0x3f);
  }
  return out;
}

function widthOf(codes, bold, size) {
  const table = bold ? W.bold : W.regular;
  let w = 0;
  for (const c of codes) w += c >= 32 && c <= 126 ? table[c - 32] : 556;
  return (w * size) / 1000;
}

function pdfString(codes) {
  let s = '(';
  for (const c of codes) {
    if (c === 0x28 || c === 0x29 || c === 0x5c) s += '\\' + String.fromCharCode(c);
    else if (c < 0x20 || c > 0x7e) s += '\\' + c.toString(8).padStart(3, '0');
    else s += String.fromCharCode(c);
  }
  return s + ')';
}

function wrap(text, bold, size, maxWidth) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = [];
  const spaceW = widthOf([0x20], bold, size);
  let lineW = 0;
  for (const word of words) {
    let codes = toWinAnsi(word);
    // Hard-break words wider than the line.
    while (widthOf(codes, bold, size) > maxWidth) {
      let k = codes.length;
      while (k > 1 && widthOf(codes.slice(0, k), bold, size) > maxWidth) k--;
      if (line.length) { lines.push(line); line = []; lineW = 0; }
      lines.push(codes.slice(0, k));
      codes = codes.slice(k);
    }
    const w = widthOf(codes, bold, size);
    if (line.length && lineW + spaceW + w > maxWidth) { lines.push(line); line = []; lineW = 0; }
    if (line.length) { line.push(0x20); lineW += spaceW; }
    line.push(...codes);
    lineW += w;
  }
  if (line.length) lines.push(line);
  return lines;
}

const PAGE_W = 612, PAGE_H = 792, MARGIN = 72, BODY_SIZE = 11, LEADING = 15;
const TEXT_W = PAGE_W - 2 * MARGIN;

// blocks: [{type:'title'|'subtitle'|'h1'|'p'|'image'|'caption'|'pagebreak', text?, image?}]
export function buildPdfFromBlocks(blocks, { title = 'Booksmith export' } = {}) {
  const pages = [];
  let ops = [];
  let y = PAGE_H - MARGIN;
  const images = [];
  let pageImages = [];
  const pageImageSets = [];
  const newPage = () => { if (ops.length) { pages.push(ops); pageImageSets.push(pageImages); } ops = []; pageImages = []; y = PAGE_H - MARGIN; };
  const ensure = (h) => { if (y - h < MARGIN) newPage(); };
  const textLine = (codes, bold, size, x) => {
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td ${pdfString(codes)} Tj ET`);
  };
  for (const b of blocks) {
    if (b.type === 'pagebreak') { newPage(); continue; }
    if (b.type === 'image') {
      const { width, height } = b.image;
      let w = Math.min(TEXT_W, width * 0.75);
      let h = (w * height) / width;
      const maxH = PAGE_H - 2 * MARGIN - 40;
      if (h > maxH) { h = maxH; w = (h * width) / height; }
      ensure(h + 8);
      const name = `Im${images.length + 1}`;
      images.push({ name, ...b.image });
      pageImages.push(name);
      const x = MARGIN + (TEXT_W - w) / 2;
      y -= h;
      ops.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /${name} Do Q`);
      y -= 8;
      continue;
    }
    const style = {
      title: { bold: true, size: 26, lead: 32, before: 120, after: 18, center: true },
      subtitle: { bold: false, size: 13, lead: 18, before: 0, after: 10, center: true },
      h1: { bold: true, size: 18, lead: 24, before: 6, after: 12, center: false },
      p: { bold: false, size: BODY_SIZE, lead: LEADING, before: 0, after: 8, center: false },
      caption: { bold: false, size: 9.5, lead: 13, before: 0, after: 12, center: true },
    }[b.type];
    if (!style) continue;
    const lines = wrap(b.text, style.bold, style.size, TEXT_W);
    if (!lines.length) continue;
    if (b.type === 'h1' || b.type === 'title') ensure(style.before + style.lead * Math.min(lines.length, 2) + LEADING * 2);
    y -= style.before;
    for (const line of lines) {
      ensure(style.lead);
      y -= style.lead;
      const x = style.center ? MARGIN + (TEXT_W - widthOf(line, style.bold, style.size)) / 2 : MARGIN;
      textLine(line, style.bold, style.size, x);
    }
    y -= style.after;
  }
  newPage();
  if (!pages.length) { pages.push([]); pageImageSets.push([]); }

  // Assemble objects. 1 catalog, 2 pages, 3 F1, 4 F2, 5 info, then images, then page/content pairs.
  const enc = new TextEncoder();
  const objects = []; // index -> array of Uint8Array chunks
  const ascii = (s) => enc.encode(s);
  const latin1 = (codes) => Uint8Array.from(codes);
  objects[1] = [ascii('<< /Type /Catalog /Pages 2 0 R >>')];
  objects[3] = [ascii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')];
  objects[4] = [ascii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')];
  objects[5] = [ascii('<< /Title '), latin1([...ascii(pdfString(toWinAnsi(title)))]), ascii(' /Producer (AIFT Federation MCP gateway aift-mcp/0.1) >>')];
  let next = 6;
  const imageRefs = new Map();
  for (const im of images) {
    const n = next++;
    imageRefs.set(im.name, `/${im.name} ${n} 0 R`);
    objects[n] = [
      ascii(`<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /${im.components === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`),
      im.bytes,
      ascii('\nendstream'),
    ];
  }
  const resourcesFor = (names) => `<< /Font << /F1 3 0 R /F2 4 0 R >>${names.length ? ` /XObject << ${names.map((n) => imageRefs.get(n)).join(' ')} >>` : ''} >>`;
  const kids = [];
  pages.forEach((pageOps, idx) => {
    const pageNo = idx + 1;
    const footer = `BT /F1 9 Tf ${(PAGE_W / 2 - 6).toFixed(2)} 40 Td (${pageNo}) Tj ET`;
    const content = ascii([...pageOps, footer].join('\n'));
    const pn = next++;
    const cn = next++;
    kids.push(`${pn} 0 R`);
    objects[pn] = [ascii(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources ${resourcesFor(pageImageSets[idx])} /Contents ${cn} 0 R >>`)];
    objects[cn] = [ascii(`<< /Length ${content.length} >>\nstream\n`), content, ascii('\nendstream')];
  });
  objects[2] = [ascii(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`)];

  const chunks = [ascii('%PDF-1.4\n'), Uint8Array.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])];
  let offset = chunks.reduce((a, c) => a + c.length, 0);
  const offsets = [];
  for (let i = 1; i < next; i++) {
    offsets[i] = offset;
    const parts = [ascii(`${i} 0 obj\n`), ...objects[i], ascii('\nendobj\n')];
    for (const p of parts) { chunks.push(p); offset += p.length; }
  }
  const xrefStart = offset;
  let xref = `xref\n0 ${next}\n0000000000 65535 f \n`;
  for (let i = 1; i < next; i++) xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<< /Size ${next} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(ascii(xref));
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(total);
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return { bytes: out, pages: pages.length };
}
