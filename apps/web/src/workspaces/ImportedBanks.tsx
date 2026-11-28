import { useState } from 'react';
import { userInstrumentId, selectablePresets } from '@musica-lab/instruments';
import { Button } from '../ui/kit';
import { isDesktop } from '../state/settings';
import { useStudio } from '../state/studio';
import { importSoundFont, removeSoundFont, useUserLibrary } from '../instruments/library';

const mb = (n: number): string => `${(n / 1048576).toFixed(n > 10 * 1048576 ? 0 : 1)} MB`;

/** The "Custom SoundFonts" card of the Instruments page. Import exists only in the desktop edition. */
export function ImportedBanks() {
  const desktop = isDesktop();
  const s = useStudio();
  const lib = useUserLibrary();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const doImport = async () => { setNote(null); const r = await importSoundFont(); if (r.message !== 'No file chosen.') setNote({ ok: r.ok, text: r.message }); };
  const remove = (id: string, name: string) => {
    const used = s.defaultInstrument.startsWith(`user:${id}:`) || Object.values(s.instruments).some(v => v.startsWith(`user:${id}:`));
    s.confirm({
      title: `Remove ${name}?`,
      body: `${used ? 'This project uses instruments from it; they will play with the basic voice until you pick another instrument. ' : ''}Musica-Lab deletes its own copy of the bank. Your original file is not touched.`,
      confirmLabel: 'Remove', danger: true,
      onConfirm: () => { void removeSoundFont(id).then(() => setNote({ ok: true, text: `${name} was removed.` }), e => setNote({ ok: false, text: e instanceof Error ? e.message : String(e) })); },
    });
  };
  return (
    <div className="card card-pad stack" id="imported-soundfonts">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2>Custom SoundFonts (.sf2, .sf3)</h2>
        <span className="badge">{desktop ? 'Desktop' : 'Available in Musica-Lab Desktop'}</span>
      </div>
      {!desktop && <p className="muted">Importing your own SoundFont is a Musica-Lab Desktop feature. The web edition never reads files from your computer's disk this way: it has the built-in library above.</p>}
      {desktop && (
        <>
          <p className="muted">
            Musica-Lab checks the file, keeps a private copy in its own data folder (your original is never changed or moved), lists its instruments and lets you preview and use them.
            Imported banks are loaded only when a sound from them is needed. They stay in the library across updates and re-installs unless you remove them here.
            Up to 7 banks of at most 600 MB each. Not every SoundFont is compatible: files that are damaged, DLS banks or banks without usable melodic instruments are refused with the reason.
          </p>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <Button icon="upload" variant="primary" disabled={!!lib.busy} onClick={() => void doImport()}>{lib.busy || 'Import SoundFont…'}</Button>
          </div>
          {note && <div className="chip" role="status" aria-live="polite" style={{ color: note.ok ? undefined : 'var(--danger, #c0392b)' }}>{note.text}</div>}
          {lib.error && <div className="chip" role="alert">The library could not be read: {lib.error}</div>}
          {lib.loaded && !lib.entries.length && !lib.error && <p className="dim">No imported SoundFonts yet.</p>}
          {lib.entries.map(e => {
            const usable = selectablePresets(e.presets);
            return (
              <details key={e.id} className="stack" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                <summary style={{ cursor: 'pointer' }}>
                  <b>{e.name}</b> <span className="badge neutral">{mb(e.size)}</span> <span className="badge neutral">{usable.length} instruments</span>
                  {e.state === 'missing' && <span className="badge" style={{ marginLeft: 6, background: 'var(--danger, #c0392b)', color: '#fff' }}>File missing</span>}
                  {e.state === 'changed' && <span className="badge" style={{ marginLeft: 6, background: 'var(--danger, #c0392b)', color: '#fff' }}>File changed</span>}
                </summary>
                <div className="dim" style={{ fontSize: '0.86em', margin: '6px 0' }}>
                  Imported {e.importedAt.slice(0, 10)} from {e.originalName}. {e.melodic} melodic presets{e.drumKits ? `, ${e.drumKits} drum kits` : ''}.
                  {e.state !== 'ok' && ' The library copy is no longer what was imported, so its instruments are unavailable. Remove it and import the file again.'}
                </div>
                <div className="row" style={{ gap: 8, marginBottom: 6 }}><Button size="sm" variant="danger" onClick={() => remove(e.id, e.name)}>Remove from library</Button></div>
                {e.state === 'ok' && (
                  <div className="list" style={{ maxHeight: 320, overflow: 'auto' }}>
                    {usable.map(p => {
                      const id = userInstrumentId(e.id, p);
                      return (
                        <div className="list-item" key={id} aria-current={s.defaultInstrument === id ? 'true' : undefined}>
                          <div className="grow">{p.name} <span className="dim" style={{ fontSize: '0.82em' }}>bank {p.bank}, program {p.program}</span></div>
                          <Button size="sm" disabled={s.previewing !== null} onClick={() => void s.previewInstrument(id)}>{s.previewing === id ? 'Preparing…' : 'Preview'}</Button>
                          <Button size="sm" variant={s.defaultInstrument === id ? '' : 'primary'} disabled={s.defaultInstrument === id} onClick={() => s.setDefaultInstrument(id)}>{s.defaultInstrument === id ? 'Selected' : 'Use'}</Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </details>
            );
          })}
        </>
      )}
    </div>
  );
}
