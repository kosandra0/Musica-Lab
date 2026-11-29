import { useEffect, useState } from 'react';
import { Button } from '../ui/kit';
import { isDesktop } from '../state/settings';
import { useStudio } from '../state/studio';

type Invoke = (cmd: string, args?: unknown) => Promise<unknown>;
const invoke = (): Invoke | undefined => (window as unknown as { __TAURI_INTERNALS__?: { invoke: Invoke } }).__TAURI_INTERNALS__?.invoke;
const KINDS = [
  { kind: 'mlab', label: 'Projects (.mlab)', note: 'Save Project and Open start in this folder.' },
  { kind: 'midi', label: 'MIDI files (.mid)', note: 'Export MIDI and Import MIDI start in this folder.' },
  { kind: 'video', label: 'Videos (.mp4)', note: 'Exported videos are saved here. Default: Videos\\Musica-Lab.' },
] as const;

/** Where files are saved. The folder is picked in a Windows dialog and remembered by the app itself; the page never types a path. */
export function SaveLocations() {
  const s = useStudio();
  const [folders, setFolders] = useState<Record<string, string>>({});
  const call = async (cmd: string, args?: unknown) => {
    try { const r = (await invoke()?.(cmd, args)) as Record<string, string> | undefined; if (r) setFolders(r); }
    catch (e) { s.toast('error', e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => { void call('folders_get'); }, []);
  if (!isDesktop()) return <div className="card card-pad stack"><h2>Save locations</h2><p className="muted">Available in Musica-Lab Desktop. In the browser, files go where your browser saves downloads.</p></div>;
  return (
    <div className="card card-pad stack">
      <h2>Save locations</h2>
      {KINDS.map(k => (
        <div className="list-item" key={k.kind}>
          <div className="grow" style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{k.label}</div>
            <div style={{ overflowWrap: 'anywhere' }}>{folders[k.kind] || (k.kind === 'video' ? 'Videos\\Musica-Lab (default)' : 'Windows chooses (default)')}</div>
            <div className="dim" style={{ fontSize: '0.84em' }}>{k.note}</div>
          </div>
          <Button size="sm" disabled={!folders[k.kind] && k.kind !== 'video'} title={folders[k.kind] || k.kind === 'video' ? 'Open this folder in File Explorer' : 'Choose a folder first'} onClick={() => void call('folder_open', { kind: k.kind })}>Show Folder</Button>
          <Button variant="primary" size="sm" onClick={() => void call('folder_pick', { kind: k.kind })}>Choose folder…</Button>
          <Button variant="ghost" size="sm" disabled={!folders[k.kind]} onClick={() => void call('folder_reset', { kind: k.kind })}>Use default</Button>
        </div>
      ))}
    </div>
  );
}
