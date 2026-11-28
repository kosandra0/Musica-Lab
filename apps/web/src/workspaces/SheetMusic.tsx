import { scorePagePng, scoreVectorPdf } from '../export/scoreExport';
import { useEffect, useMemo, useState } from 'react';
import { buildNotation, engrave, inferKeyFifths, KEY_NAMES, toMarkdown, toMusicXml, toText } from '@musica-lab/core';
import { Button, Collapsible, EmptyState, IconButton, Select } from '../ui/kit';
import { download, safeName } from '../ui/download';
import { useStudio } from '../state/studio';
import type { Workspace } from '../state/settings';

const SPLITS = [55, 57, 58, 60, 62, 64].map(p => ({ value: String(p), label: `${['G3', 'A3', 'A#3', 'C4 (middle C)', 'D4', 'E4'][[55, 57, 58, 60, 62, 64].indexOf(p)]}` }));

export function SheetMusic({ go }: { go: (w: Workspace) => void }) {
  const s = useStudio();
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [pngScale, setPngScale] = useState(2);
  const [zoom, setZoom] = useState(1);
  const [panel, setPanel] = useState(true);
  const sig = s.timeSig;

  const detectedKey = useMemo(() => inferKeyFifths(s.playNotes), [s.playNotes]);
  const model = useMemo(() => (s.notes.length
    ? buildNotation(s.playNotes, { ppq: s.timeline.ppq, beatsPerBar: sig.num, beatUnit: sig.den, gridDivisor: s.score.gridDivisor, splitPitch: s.score.splitPitch, title: s.score.title, keyFifths: s.score.keyFifths ?? detectedKey,
      voices: s.score.voices ?? 'auto', tuplets: s.score.tuplets ?? 'auto', spelling: s.score.spelling ?? 'key', beaming: s.score.beaming ?? 'beat', spellOverrides: s.score.spellOverrides,
      tempos: s.timeline.tempos.map(t => ({ tick: t.tick, bpm: 6e7 / t.uspq })) })
    : null), [s.playNotes, s.notes.length, s.timeline, sig.num, sig.den, s.score, detectedKey]);
  const selCount = s.selected.size;
  const spellSelected = (v: 1 | -1 | 0) => { const m = { ...(s.score.spellOverrides ?? {}) }; for (const id of s.selected) { if (v) m[id] = v; else delete m[id]; } s.setScore({ spellOverrides: m }); };
  const engraved = useMemo(() => (model ? engrave(model, { title: s.score.title }) : null), [model, s.score.title]);
  useEffect(() => { if (engraved && page >= engraved.pageCount) setPage(engraved.pageCount - 1); }, [engraved, page]);
  // Show the page as an <img> from a blob URL: SVG loaded this way cannot run scripts, so no HTML injection is possible.
  const pageSvg = engraved?.pages[Math.min(page, (engraved?.pageCount ?? 1) - 1)] ?? '';
  const [pageUrl, setPageUrl] = useState('');
  useEffect(() => {
    if (!pageSvg) { setPageUrl(''); return; }
    const url = URL.createObjectURL(new Blob([pageSvg], { type: 'image/svg+xml' }));
    setPageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pageSvg]);

  if (!model || !engraved) {
    return <div className="page"><div className="card" style={{ flex: 1, display: 'grid' }}><EmptyState icon="sheet" title="No music to engrave yet"
      actions={<><Button variant="primary" icon="note" onClick={() => s.loadDemo()}>Load demo piece</Button><Button onClick={() => go('studio')}>Open Studio</Button></>}>
      Import or record notes in the Studio and the grand-staff score appears here.</EmptyState></div></div>;
  }

  const base = safeName(s.score.title);
  return (
    <div className="page" style={{ flexDirection: 'row' }}>
      <div className="stack" style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
        <div className="card row" style={{ padding: '6px 10px' }} role="toolbar" aria-label="Page and zoom">
          <IconButton icon="chevronLeft" label="Previous page" disabled={page === 0} onClick={() => setPage(p => Math.max(0, p - 1))} />
          <span style={{ minWidth: '7ch', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>Page {page + 1} / {engraved.pageCount}</span>
          <IconButton icon="chevron" label="Next page" disabled={page >= engraved.pageCount - 1} onClick={() => setPage(p => Math.min(engraved.pageCount - 1, p + 1))} />
          <div className="sep" />
          <IconButton icon="zoomOut" label="Zoom out" onClick={() => setZoom(z => Math.max(0.5, +(z - 0.15).toFixed(2)))} />
          <span style={{ minWidth: '4ch', textAlign: 'center' }}>{Math.round(zoom * 100)}%</span>
          <IconButton icon="zoomIn" label="Zoom in" onClick={() => setZoom(z => Math.min(2, +(z + 0.15).toFixed(2)))} />
          <div className="grow" />
          <span className="dim" style={{ fontSize: '0.84em' }}>{engraved.measures} measures · {engraved.systems} systems</span>
          <IconButton icon="sliders" label={panel ? 'Hide score settings' : 'Show score settings'} active={panel} onClick={() => setPanel(p => !p)} />
        </div>
        <div className="sheet-wrap">
          <div className="paper" style={{ width: engraved.pageWidth * zoom }}>{pageUrl && <img src={pageUrl} alt={`Sheet music, page ${page + 1} of ${engraved.pageCount}`} draggable={false} style={{ width: '100%', height: 'auto', display: 'block' }} />}</div>
        </div>
      </div>
      {panel && (
        <aside className="card card-pad stack" style={{ width: 272, overflow: 'auto', alignSelf: 'stretch' }} aria-label="Score settings">
          <h2>Score</h2>
          <label className="field"><span className="label">Title</span><input className="input" type="text" value={s.score.title} onChange={e => s.setScore({ title: e.target.value })} /></label>
          <Collapsible title="Notation" defaultOpen>
            <Select label="Smallest note value" value={String(s.score.gridDivisor)} onChange={v => s.setScore({ gridDivisor: Number(v) })} options={[{ value: '2', label: 'Eighth' }, { value: '4', label: 'Sixteenth' }, { value: '8', label: 'Thirty-second' }]} />
            <Select label="Key signature" value={s.score.keyFifths == null ? 'auto' : String(s.score.keyFifths)} onChange={v => s.setScore({ keyFifths: v === 'auto' ? null : Number(v) })} options={[{ value: 'auto', label: `Automatic (${KEY_NAMES[detectedKey]})` }, ...[-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5].map(f => ({ value: String(f), label: KEY_NAMES[f]! }))]} />
            <Select label="Hand split (treble / bass)" value={String(s.score.splitPitch)} onChange={v => s.setScore({ splitPitch: Number(v) })} options={SPLITS} />
            <div className="dim" style={{ fontSize: '0.84em' }}>Time signature {sig.num}/{sig.den} (change it in the Studio). Notes from muted channels are left out.</div>
          </Collapsible>
          <Collapsible title="Interpretation" defaultOpen>
            <Select label="Voices" value={s.score.voices ?? 'auto'} onChange={v => s.setScore({ voices: v as 'auto' | 'single' })} options={[{ value: 'auto', label: 'Up to two per staff (held notes)' }, { value: 'single', label: 'One per staff' }]} />
            <Select label="Tuplets" value={s.score.tuplets ?? 'auto'} onChange={v => s.setScore({ tuplets: v as 'auto' | 'triplets' | 'off' })} options={[{ value: 'auto', label: 'Triplets and quintuplets (when the timing shows them)' }, { value: 'triplets', label: 'Triplets only' }, { value: 'off', label: 'None' }]} />
            <Select label="Spelling of black keys" value={s.score.spelling ?? 'key'} onChange={v => s.setScore({ spelling: v as 'key' | 'sharps' | 'flats' })} options={[{ value: 'key', label: 'Follow the key' }, { value: 'sharps', label: 'Always sharps' }, { value: 'flats', label: 'Always flats' }]} />
            <Select label="Beams" value={s.score.beaming ?? 'beat'} onChange={v => s.setScore({ beaming: v as 'beat' | 'none' })} options={[{ value: 'beat', label: 'Group by beat' }, { value: 'none', label: 'No beams (flags)' }]} />
            <div className="field"><span className="label">Spell the {selCount ? `${selCount} selected note${selCount === 1 ? '' : 's'}` : 'selected notes (select them in the Studio)'}</span>
              <div className="row" style={{ gap: 6 }}>
                <Button disabled={!selCount} onClick={() => spellSelected(1)}>With ♯</Button>
                <Button disabled={!selCount} onClick={() => spellSelected(-1)}>With ♭</Button>
                <Button disabled={!selCount} onClick={() => spellSelected(0)}>Automatic</Button>
              </div></div>
            <div className="dim" style={{ fontSize: '0.84em' }}>{model.voice2Measures ? `${model.voice2Measures} bar${model.voice2Measures === 1 ? ' has' : 's have'} a second voice. ` : ''}{model.tupletBeats ? `${model.tupletBeats} beat${model.tupletBeats === 1 ? ' is' : 's are'} written as tuplets. ` : ''}These choices change only the score; the MIDI notes stay as recorded.</div>
          </Collapsible>
          <Collapsible title="Tracks">
            <div>Piano — all audible channels, grand staff</div>
            <div className="dim" style={{ fontSize: '0.84em' }}>Per-track and per-instrument staves are not available yet.</div>
          </Collapsible>
          <Collapsible title="Export" defaultOpen>
            <Button icon="download" onClick={() => { download(`${base}.musicxml`, toMusicXml(model), 'application/vnd.recordare.musicxml+xml'); s.toast('success', 'MusicXML saved.'); }}>MusicXML</Button>
            <Button icon="download" onClick={() => { download(`${base}-page-${page + 1}.svg`, `<?xml version="1.0" encoding="UTF-8"?>\n${engraved.pages[page]}`, 'image/svg+xml'); s.toast('success', `Page ${page + 1} saved as SVG.`); }}>This page (SVG)</Button>
            <Button icon="download" onClick={() => { download(`${base}.txt`, toText(model), 'text/plain'); s.toast('success', 'Text score saved.'); }}>Plain text</Button>
            <Button icon="download" onClick={() => { download(`${base}.md`, toMarkdown(model), 'text/markdown'); s.toast('success', 'Markdown score saved.'); }}>Markdown</Button>
            <Button icon="download" disabled={busy} onClick={() => void (async () => { setBusy(true); try { const pdf = await scoreVectorPdf(engraved.display, engraved.pageWidth, engraved.pageHeight, s.score.title || 'Untitled'); download(`${base}.pdf`, pdf as BlobPart, 'application/pdf'); s.toast('success', `PDF saved (${engraved.pages.length} page${engraved.pages.length === 1 ? '' : 's'}).`); } catch (e) { s.toast('error', `The PDF could not be made: ${e instanceof Error ? e.message : String(e)}`); } finally { setBusy(false); } })()}>{busy ? 'Making PDF…' : 'PDF (all pages)'}</Button>
            <Button icon="download" disabled={busy} onClick={() => void scorePagePng(engraved.pages[page]!, pngScale).then(b => { download(`${base}-page-${page + 1}.png`, b, 'image/png'); s.toast('success', `Page ${page + 1} saved as PNG.`); }, e => s.toast('error', `The PNG could not be made: ${e instanceof Error ? e.message : String(e)}`))}>This page (PNG)</Button>
            <Select label="PNG size" value={String(pngScale)} onChange={v => setPngScale(Number(v))} options={[{ value: '1', label: '1× (screen)' }, { value: '2', label: '2× (sharp)' }, { value: '3.125', label: '300 dpi (print)' }]} />
            <div className="dim" style={{ fontSize: '0.84em' }}>The PDF is vector: it stays sharp at any zoom, and its title, tempo, key and numbers are text you can select and search. Music symbols use the Bravura font's outlines (SIL Open Font License).</div>
          </Collapsible>
          <p className="dim" style={{ fontSize: '0.82em' }}>MIDI does not record how music was meant to be written, so voices, tuplets and spelling are interpretations you can change above. Beams are horizontal and slurs are not drawn. Check the score before using it for performance.</p>
        </aside>
      )}
    </div>
  );
}
