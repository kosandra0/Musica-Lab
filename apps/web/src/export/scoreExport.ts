import { buildImagePdf, buildVectorPdf, type PdfImagePage, type Prim } from '@musica-lab/core';

/** Score pages to PNG and PDF, entirely in this window (nothing is uploaded). */
async function rasterise(svg: string, scale: number): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image(); img.src = url; await img.decode();
    const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true }); if (!ctx) throw new Error('Canvas 2D is not available.');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
export async function scorePagePng(svg: string, scale: number): Promise<Blob> {
  const c = await rasterise(svg, scale);
  return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('PNG encoding failed.'))), 'image/png'));
}
async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate')); // zlib format = PDF FlateDecode
  return new Uint8Array(await new Response(s).arrayBuffer());
}
/** All pages at `dpi` (default 300) as a PDF of lossless grey images. Page size: the engraver's page at 96 px per inch. */
export async function scorePdf(pages: string[], pageW: number, pageH: number, title: string, dpi = 300, onPage?: (i: number) => void): Promise<Uint8Array> {
  const scale = dpi / 96, out: PdfImagePage[] = [];
  for (let i = 0; i < pages.length; i++) {
    onPage?.(i);
    const c = await rasterise(pages[i]!, scale);
    const px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    const grey = new Uint8Array(c.width * c.height);
    for (let p = 0, q = 0; q < grey.length; p += 4, q++) grey[q] = Math.round(px[p]! * 0.299 + px[p + 1]! * 0.587 + px[p + 2]! * 0.114);
    out.push({ widthPt: pageW * 0.75, heightPt: pageH * 0.75, imgW: c.width, imgH: c.height, data: await deflate(grey) });
    c.width = c.height = 0; // release the page bitmap before the next one
  }
  return buildImagePdf(out, { title });
}
/** Vector PDF of all pages (staff, symbols and text as vectors; text selectable). Page streams are zlib-compressed in this window. */
export function scoreVectorPdf(display: Prim[][], pageW: number, pageH: number, title: string): Promise<Uint8Array> {
  return buildVectorPdf(display, pageW, pageH, { title, subject: 'Sheet music made with Musica-Lab', keywords: 'sheet music, piano, grand staff' }, deflate);
}
