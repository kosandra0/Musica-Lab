import { Button, EmptyState } from '../ui/kit';
import { FilePick } from './FilePick';
import { Icon } from '../ui/icons';
import { download, safeName } from '../ui/download';
import { useStudio } from '../state/studio';
import { isDesktop, type Workspace } from '../state/settings';
import { canPickFiles } from '../state/projectFile';
import { TakesList } from './Takes';

const time = (ms: number | null) => (ms ? new Date(ms).toLocaleTimeString() : '—');

export function Projects({ go }: { go: (w: Workspace) => void }) {
  const s = useStudio();
  const has = s.notes.length > 0 || s.takes.length > 0;
  return (
    <div className="page scroll">
      {s.recoverable && (
        <div className="card card-pad stack" role="alert">
          <h2>Unsaved project found</h2>
          <p className="muted">An autosaved copy of <b>{s.recoverable.title}</b> ({s.recoverable.noteCount} notes, {new Date(s.recoverable.savedAt).toLocaleString()}) was left by an earlier session that ended before saving.</p>
          <div className="row"><Button variant="primary" onClick={() => void s.recoverNow()}>Recover it</Button>
            <Button variant="ghost" onClick={() => s.confirm({ title: 'Discard the autosaved copy?', body: 'The unsaved project is deleted. This cannot be undone.', confirmLabel: 'Discard', danger: true, onConfirm: () => void s.discardRecovery() })}>Discard</Button></div>
        </div>
      )}

      <div className="card card-pad stack">
        <h2>Start</h2>
        <div className="row">
          <FilePick primary kind="midi" accept=".mid,.midi" onFile={f => { void s.importMidi(f).then(() => go('studio')); }} onError={m => s.toast('error', m)}>Import MIDI file</FilePick>
          <Button icon="note" onClick={() => { s.loadDemo(); go('studio'); }}>Load demo piece</Button>
          <Button icon="midi" disabled={!s.midiSupported || s.midiConnected} onClick={() => void s.connectMidi()} title={s.midiSupported ? '' : 'Web MIDI needs Chrome or Edge on a secure (https) page'}>{s.midiConnected ? 'MIDI connected' : 'Connect MIDI keyboard'}</Button>
        </div>
        <p className="muted">Files are read in this app only. Nothing is uploaded, and there is no account.</p>
      </div>

      <div className="card card-pad stack">
        <div className="row" style={{ justifyContent: 'space-between' }}><h2>Current project</h2>{s.edited && <span className="badge">Unsaved edits</span>}</div>
        {has ? (
          <>
            <div className="row" style={{ gap: 28 }}>
              <div className="stat"><b>{s.title}</b><span>name</span></div>
              <div className="stat"><b>{s.notes.length}</b><span>notes</span></div>
              <div className="stat"><b>{s.durationSec.toFixed(1)} s</b><span>length</span></div>
              <div className="stat"><b>{s.timeline.tempos.length === 1 ? `${Math.round(s.bpm)} BPM` : `${s.timeline.tempos.length} tempos`}</b><span>tempo</span></div>
              <div className="stat"><b>{s.timeSig.num}/{s.timeSig.den}</b><span>time signature</span></div>
              <div className="stat"><b>{s.takes.length}</b><span>takes</span></div>
            </div>
            <div className="row">
              <Button variant="primary" onClick={() => go('studio')}>Open in Studio</Button>
              <Button icon="download" onClick={() => void s.exportMidi() /* MIDI only: no takes, no visual settings */}>Export MIDI</Button>
            </div>
          </>
        ) : <EmptyState icon="folder" title="No project open">Import a MIDI file, load the demo piece, or record from a keyboard.</EmptyState>}
      </div>

      <div className="card card-pad stack">
        <h2>Project file (.mlab)</h2>
        <p className="muted">A .mlab file keeps everything: notes, controllers, tempo map, time signatures, track mute state, instrument choice, editing settings, metronome settings, visual settings and takes. It opens the same in the web and desktop editions.</p>
        <div className="row">
          <Button variant="primary" icon="download" disabled={!has} onClick={() => void s.saveProject(false)} title="Ctrl+S">{s.fileName ? 'Save' : 'Save project…'}</Button>
          <Button disabled={!has} onClick={() => void s.saveProject(true)} title="Ctrl+Shift+S">Save as…</Button>
          {canPickFiles()
            ? <Button icon="upload" onClick={() => void s.openProjectDialog()} title="Ctrl+O">Open project…</Button>
            : <FilePick kind="mlab" accept=".mlab,application/json" onFile={f => { void f.text().then(t => { s.openProjectText(t, f.name); go('studio'); }); }}>Open project…</FilePick>}
        </div>
        <div className="dim" style={{ fontSize: '0.86em' }}>
          {s.fileName ? `File: ${s.fileName}${s.lastSavedAt ? ` · saved ${time(s.lastSavedAt)}` : ''}` : 'Not saved to a file yet'}
          {' · '}Autosave: {s.autosaveError ? `failed (${s.autosaveError})` : s.autosavedAt ? `last copy ${time(s.autosavedAt)}` : s.edited ? 'waiting for a pause in your edits' : 'nothing to save'}
        </div>
      </div>

      <div className="card card-pad stack">
        <h2>Recording takes</h2>
        <TakesList />
      </div>

      <div className="card card-pad stack">
        <h2>Saving and recovery</h2>
        <p className="muted">Your work is autosaved on this device shortly after each change. If the app or the computer stops before you save, Musica-Lab offers to recover it the next time you start. A successful save removes the autosaved copy.</p>
        <div className="dim" style={{ fontSize: '0.86em' }}>{isDesktop() ? 'Desktop edition' : 'Web edition'} · local-only: no telemetry, no cloud storage.</div>
      </div>
    </div>
  );
}
