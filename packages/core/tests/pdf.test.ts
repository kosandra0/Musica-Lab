import { describe, expect, it } from 'vitest';
import { deflateSync, inflateSync } from 'node:zlib';
import { buildImagePdf, buildNotation, engrave, pdfText } from '../src';

const page = (w: number, h: number, v: number) => { const px = new Uint8Array(w * h).fill(v); return { widthPt: 615, heightPt: 795, imgW: w, imgH: h, data: new Uint8Array(deflateSync(px)), px }; };
const latin = (b: Uint8Array) => Buffer.from(b).toString('latin1');

describe('score PDF writer', () => {
  it('writes a structurally valid PDF: header, objects at their xref offsets, page count, trailer', () => {
    const pages = [page(40, 30, 255), page(40, 30, 0), page(20, 10, 128)];
    const pdf = buildImagePdf(pages, { title: 'Für Elise (test) ♪', creationDate: new Date(Date.UTC(2026, 10, 28, 3, 0, 0)) });
    const s = latin(pdf);
    expect(s.startsWith('%PDF-1.4\n')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(s)![1]);
    expect(s.slice(startxref, startxref + 4)).toBe('xref');
    const [, first, count] = /xref\n(\d+) (\d+)\n/.exec(s.slice(startxref))!.map(Number) as [number, number, number];
    expect(first).toBe(0); expect(count).toBe(4 + 3 * 3);
    const rows = s.slice(startxref).split('\n').slice(2, 2 + count);
    rows.slice(1).forEach((r, i) => { const off = Number(r.slice(0, 10)); expect(s.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`); });
    expect(s).toContain('/Type /Pages /Count 3');
    expect((s.match(/\/Type \/Page /g) ?? []).length).toBe(3);
    expect(s).toContain('/CreationDate (D:20261128030000Z)');
    expect(s).toContain(pdfText('Für Elise (test) ♪'));
  });
  it('stores each page image losslessly', () => {
    const p = page(40, 30, 77);
    const s = latin(buildImagePdf([p], { title: 't' }));
    const m = /\/Length (\d+) >>\nstream\n/.exec(s.slice(s.indexOf('/Subtype /Image')))!;
    const at = s.indexOf('/Subtype /Image') + m.index + m[0].length;
    const raw = inflateSync(Buffer.from(s.slice(at, at + Number(m[1])), 'latin1'));
    expect(new Uint8Array(raw)).toEqual(p.px);
  });
  it('a real engraved score gives one PDF page per engraved page', () => {
    const notes = Array.from({ length: 200 }, (_, i) => ({ id: 'n' + i, channel: 0, pitch: 48 + (i * 7) % 36, velocity: 80, releaseVelocity: 0, startTick: i * 240, durationTicks: 240 }));
    const sc = engrave(buildNotation(notes, { ppq: 480, beatsPerBar: 4, beatUnit: 4, title: 'Long' }));
    expect(sc.pageCount).toBeGreaterThan(1);
    const pdf = latin(buildImagePdf(Array.from({ length: sc.pageCount }, () => page(8, 8, 255)), { title: 'Long' }));
    expect(pdf).toContain(`/Count ${sc.pageCount}`);
    expect(() => buildImagePdf([], { title: 'x' })).toThrow();
  });
});
