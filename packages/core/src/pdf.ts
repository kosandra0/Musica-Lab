/**
 * Minimal PDF 1.4 writer for score pages delivered as lossless images (one DeviceGray image per page, Flate/zlib compressed).
 * Pure: the caller supplies already-compressed pixel data, so this runs the same in the browser, the desktop app and Node tests.
 * Used for raster page images; the score PDF export uses `buildVectorPdf` (below), which writes real vector pages.
 */
import type { Prim } from './engrave';
import { GLYPHS } from './glyphs';
export interface PdfImagePage {
  /** page size in PDF points (1/72 inch) */
  widthPt: number; heightPt: number;
  /** image size in pixels */
  imgW: number; imgH: number;
  /** zlib (RFC 1950) compressed 8-bit grey pixels, row by row from the top */
  data: Uint8Array;
}
const enc = new TextEncoder();
/** PDF text string as UTF-16BE hex with a byte-order mark: safe for any title. */
export function pdfText(s: string): string {
  let h = 'FEFF';
  for (const ch of s.slice(0, 200)) { const c = ch.codePointAt(0)!; if (c > 0xffff) { const v = c - 0x10000; h += (0xd800 + (v >> 10)).toString(16).padStart(4, '0') + (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, '0'); } else h += c.toString(16).padStart(4, '0'); }
  return `<${h.toUpperCase()}>`;
}
const num = (x: number) => (Math.round(x * 100) / 100).toString();

export function buildImagePdf(pages: PdfImagePage[], meta: { title: string; creationDate?: Date }): Uint8Array {
  if (!pages.length) throw new Error('A PDF needs at least one page.');
  const chunks: Uint8Array[] = []; let size = 0; const offsets: number[] = [];
  const put = (x: string | Uint8Array) => { const b = typeof x === 'string' ? enc.encode(x) : x; chunks.push(b); size += b.length; };
  const obj = (id: number, body: () => void) => { offsets[id] = size; put(`${id} 0 obj\n`); body(); put('\nendobj\n'); };
  put('%PDF-1.4\n%Musica-Lab\n');
  const n = pages.length, pageId = (i: number) => 4 + i * 3, contentId = (i: number) => 5 + i * 3, imageId = (i: number) => 6 + i * 3;
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put(`<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`));
  const d = meta.creationDate ?? new Date();
  const date = `D:${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}${String(d.getUTCSeconds()).padStart(2, '0')}Z`;
  obj(3, () => put(`<< /Title ${pdfText(meta.title)} /Producer ${pdfText('Musica-Lab')} /CreationDate (${date}) >>`));
  pages.forEach((p, i) => {
    obj(pageId(i), () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(p.widthPt)} ${num(p.heightPt)}] /Resources << /XObject << /Im0 ${imageId(i)} 0 R >> >> /Contents ${contentId(i)} 0 R >>`));
    const content = `q ${num(p.widthPt)} 0 0 ${num(p.heightPt)} 0 0 cm /Im0 Do Q`;
    obj(contentId(i), () => { put(`<< /Length ${enc.encode(content).length} >>\nstream\n`); put(content); put('\nendstream'); });
    obj(imageId(i), () => { put(`<< /Type /XObject /Subtype /Image /Width ${p.imgW} /Height ${p.imgH} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${p.data.length} >>\nstream\n`); put(p.data); put('\nendstream'); });
  });
  const count = 4 + n * 3, xref = size;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id++) put(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Vector PDF: the engraver's display list written as PDF drawing operators. Staff lines, stems, beams, ties and every music symbol
// are vector paths (symbols are Bravura outlines, SIL OFL 1.1, stored once per document as Form XObjects); titles, tempo, key,
// measure and page numbers are real text in the standard PDF fonts Helvetica and Times (selectable and searchable; every PDF
// reader provides them, so nothing is downloaded or embedded for text). Text outside Windows-1252 is replaced by "?" in the page
// text (the document title in the metadata keeps every character).
// ---------------------------------------------------------------------------------------------------------------------------------

/** Windows-1252 code for a character, or 63 ("?") when it has none. */
function winAnsi(ch: string): number {
  const c = ch.codePointAt(0)!;
  if (c < 128 || (c >= 160 && c <= 255)) return c;
  const map: Record<number, number> = { 0x20ac: 128, 0x201a: 130, 0x192: 131, 0x201e: 132, 0x2026: 133, 0x2020: 134, 0x2021: 135, 0x2c6: 136, 0x2030: 137, 0x160: 138, 0x2039: 139, 0x152: 140, 0x17d: 142, 0x2018: 145, 0x2019: 146, 0x201c: 147, 0x201d: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151, 0x2dc: 152, 0x2122: 153, 0x161: 154, 0x203a: 155, 0x153: 156, 0x17e: 158, 0x178: 159 };
  return map[c] ?? 63;
}
export function pdfLiteral(s: string): string {
  let out = '(';
  for (const ch of s) { const c = winAnsi(ch); out += c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c) : c < 32 || c > 126 ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c); }
  return out + ')';
}
/** Approximate advance width (em) for anchoring centred / right-aligned text in the standard fonts. */
function textWidthEm(s: string, serif: boolean): number {
  let w = 0;
  for (const ch of s) {
    if (/[0-9]/.test(ch)) w += serif ? 0.5 : 0.556; else if (ch === ' ') w += serif ? 0.25 : 0.278; else if (/[.,:;!|'·/]/.test(ch)) w += 0.28;
    else if (/[mwMW]/.test(ch)) w += 0.8; else if (/[A-Z]/.test(ch)) w += serif ? 0.68 : 0.67; else if (/[il]/.test(ch)) w += 0.25; else w += serif ? 0.46 : 0.52;
  }
  return w;
}
const f = (x: number) => (Math.round(x * 100) / 100).toString();
/** SVG path data (absolute M/L/H/V/C/Z, as written by the glyph extractor and the engraver) -> PDF path operators. */
export function svgPathToPdf(d: string): string {
  const tok = d.match(/[MLHVCZz]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const out: string[] = []; let i = 0, cmd = '', cx = 0, cy = 0;
  const num = () => Number(tok[i++]);
  while (i < tok.length) {
    if (/[A-Za-z]/.test(tok[i]!)) cmd = tok[i++]!;
    switch (cmd) {
      case 'M': cx = num(); cy = num(); out.push(`${f(cx)} ${f(cy)} m`); cmd = 'L'; break;
      case 'L': cx = num(); cy = num(); out.push(`${f(cx)} ${f(cy)} l`); break;
      case 'H': cx = num(); out.push(`${f(cx)} ${f(cy)} l`); break;
      case 'V': cy = num(); out.push(`${f(cx)} ${f(cy)} l`); break;
      case 'C': { const a = [num(), num(), num(), num(), num(), num()]; cx = a[4]!; cy = a[5]!; out.push(`${a.map(f).join(' ')} c`); break; }
      case 'Z': case 'z': out.push('h'); cmd = ''; break;
      default: throw new Error(`Unsupported path command "${cmd}"`);
    }
  }
  return out.join('\n');
}

export interface VectorPdfMeta { title: string; subject?: string; keywords?: string; creationDate?: Date }
/**
 * Vector PDF from engraved pages (`engrave().display`). Page size: the engraver's page at 96 px per inch (820 x 1060 px = 615 x 795 pt).
 * `deflate` (zlib) compresses the page streams when given (the browser passes CompressionStream; tests may omit it).
 */
export async function buildVectorPdf(display: Prim[][], pageW: number, pageH: number, meta: VectorPdfMeta, deflate?: (b: Uint8Array) => Promise<Uint8Array>): Promise<Uint8Array> {
  if (!display.length) throw new Error('A PDF needs at least one page.');
  const used = [...new Set(display.flatMap(P => P.flatMap(p => (p.t === 'glyph' ? [p.g] : []))))].filter(g => GLYPHS[g]).sort();
  const chunks: Uint8Array[] = []; let size = 0; const offsets: number[] = [];
  const put = (x: string | Uint8Array) => { const b = typeof x === 'string' ? enc.encode(x) : x; chunks.push(b); size += b.length; };
  const obj = (id: number, body: () => void) => { offsets[id] = size; put(`${id} 0 obj\n`); body(); put('\nendobj\n'); };
  const stream = async (id: number, dict: string, text: string) => {
    const raw = enc.encode(text), data = deflate ? await deflate(raw) : raw;
    obj(id, () => { put(`<< ${dict}${deflate ? ' /Filter /FlateDecode' : ''} /Length ${data.length} >>\nstream\n`); put(data); put('\nendstream'); });
  };
  // objects: 1 catalog, 2 pages, 3 info, 4..6 fonts, then one Form XObject per music symbol, then (page, content) pairs
  const glyphId = (i: number) => 7 + i, pageId = (i: number) => 7 + used.length + i * 2, contentId = (i: number) => pageId(i) + 1;
  const count = 7 + used.length + display.length * 2;
  const H = pageH * 0.75, W = pageW * 0.75;
  put('%PDF-1.4\n%Musica-Lab vector score\n');
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>'));
  obj(2, () => put(`<< /Type /Pages /Count ${display.length} /Kids [${display.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`));
  const d = meta.creationDate ?? new Date();
  const date = `D:${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}${String(d.getUTCSeconds()).padStart(2, '0')}Z`;
  obj(3, () => put(`<< /Title ${pdfText(meta.title)}${meta.subject ? ` /Subject ${pdfText(meta.subject)}` : ''}${meta.keywords ? ` /Keywords ${pdfText(meta.keywords)}` : ''} /Creator ${pdfText('Musica-Lab sheet music')} /Producer ${pdfText('Musica-Lab')} /CreationDate (${date}) >>`));
  obj(4, () => put('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
  obj(5, () => put('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>'));
  obj(6, () => put('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'));
  for (const [i, g] of used.entries()) {
    const gl = GLYPHS[g]!, [x0, y0, x1, y1] = gl.bbox;
    await stream(glyphId(i), `/Type /XObject /Subtype /Form /BBox [${f(x0 - 2)} ${f(y0 - 2)} ${f(x1 + 2)} ${f(y1 + 2)}]`, svgPathToPdf(gl.d) + '\nf');
  }
  const resources = `<< /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> /XObject << ${used.map((g, i) => `/G${i} ${glyphId(i)} 0 R`).join(' ')} >> >>`;
  const INK = '0.106 0.106 0.122';
  for (const [pi, P] of display.entries()) {
    const ops: string[] = [`0.75 0 0 -0.75 0 ${f(H)} cm`, `${INK} rg ${INK} RG 0 J 0 j`];
    for (const p of P) {
      if (p.t === 'line') ops.push(`${p.grey ? '0.53 G ' : ''}${f(p.w)} w ${f(p.x1)} ${f(p.y1)} m ${f(p.x2)} ${f(p.y2)} l S${p.grey ? ` ${INK} RG` : ''}`);
      else if (p.t === 'rect') ops.push(`${f(p.x)} ${f(p.y)} ${f(p.w)} ${f(p.h)} re f`);
      else if (p.t === 'glyph') { const gi = used.indexOf(p.g); if (gi >= 0) { const k = p.size / 1000; ops.push(`q ${f(k)} 0 0 ${f(-k)} ${f(p.x)} ${f(p.y)} cm /G${gi} Do Q`); } }
      else if (p.t === 'shape') ops.push(svgPathToPdf(p.d).replace(/\n/g, ' ') + ' f');
      else {
        const serif = p.font === 'serif', w = textWidthEm(p.s, serif) * p.size;
        const x = p.anchor === 'middle' ? p.x - w / 2 : p.anchor === 'end' ? p.x - w : p.x;
        ops.push(`BT ${p.grey ? '0.4 g ' : ''}/${serif ? 'F2' : p.bold ? 'F3' : 'F1'} ${f(p.size)} Tf 1 0 0 -1 ${f(x)} ${f(p.y)} Tm ${pdfLiteral(p.s)} Tj ET${p.grey ? ` ${INK} rg` : ''}`);
      }
    }
    obj(pageId(pi), () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources ${resources} /Contents ${contentId(pi)} 0 R >>`));
    await stream(contentId(pi), '', ops.join('\n'));
  }
  const xref = size;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id++) put(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
