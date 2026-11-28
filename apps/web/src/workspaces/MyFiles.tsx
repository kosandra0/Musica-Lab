import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, EmptyState, Segmented, Select } from '../ui/kit';
import { useStudio } from '../state/studio';
import { isDesktop, type Workspace } from '../state/settings';
import { NativeHandle } from '../state/nativeFiles';
import { KIND_LABEL, RANGES, TYPES, inRange, ofType, sizeText, type FileItem, type RangeId, type TypeId } from '../state/fileHistory';

type Invoke = (cmd: string, args?: unknown) => Promise<unknown>;
const invoke = (): Invoke | undefined => (window as unknown as { __TAURI_INTERNALS__?: { invoke: Invoke } }).__TAURI_INTERNALS__?.invoke;
interface Listing { items: FileItem[]; folders: string[] }
const read = (key: string, fallback: string): string => { try { return localStorage.getItem('musica-lab.files.' + key) ?? fallback; } catch { return fallback; } };
const keep = (key: string, value: string): void => { try { localStorage.setItem('musica-lab.files.' + key, value); } catch { /* not remembered */ } };
function useKept(key: string, fallback: string): [string, (v: string) => void] {
  const [v, set] = useState(() => read(key, fallback));
  return [v, useCallback((x: string) => { set(x); keep(key, x); }, [key])];
}
const PAGE = 200;

/** Every project, MIDI file and video: saved by Musica-Lab, or found in the save folders. */
export function MyFiles({ go }: { go: (w: Workspace) => void }) {
  const s = useStudio();
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState('');
  const [range, setRange] = useKept('range', 'all');
  const [type, setType] = useKept('type', 'all');
  const [from, setFrom] = useKept('from', '');
  const [to, setTo] = useKept('to', '');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const desktop = isDesktop() && !!invoke();

  const call = useCallback((cmd: string, args?: unknown) => {
    void invoke()?.(cmd, args).then(r => { setData(r as Listing); setError(''); }, e => setError(String(e)));
  }, []);
  useEffect(() => { if (!desktop) return; call('history_list'); const again = () => call('history_list'); window.addEventListener('focus', again); return () => window.removeEventListener('focus', again); }, [desktop, call]);

  const matching = useMemo(() => inRange(data?.items ?? [], (RANGES.some(r => r.value === range) ? range : 'all') as RangeId, new Date(), from, to, query), [data, range, from, to, query]);
  const shown = ofType(matching, (TYPES.some(t => t.value === type) ? type : 'all') as TypeId);

  const act = (cmd: string, path: string) => { void invoke()?.(cmd, { path }).catch(e => { s.toast('error', String(e)); call('history_list'); }); };
  const open = async (f: FileItem) => {
    try {
      const r = (await invoke()!('history_pick', { path: f.path })) as { token: string; name: string };
      const handle = new NativeHandle(r.token, r.name), file = await handle.getFile();
      if (f.kind === 'mlab') s.openProjectText(await file.text(), r.name, handle); else await s.importMidi(file);
      go('studio');
    } catch (e) { s.toast('error', `Could not open ${f.name}: ${e instanceof Error ? e.message : String(e)}`); call('history_list'); }
  };

  if (!desktop) return <div className="page scroll"><EmptyState icon="folder" title="My Files is in Musica-Lab Desktop">The browser edition cannot look at the files on your computer. Files you save here go to your browser's downloads.</EmptyState></div>;
  return (
    <div className="page scroll">
      <div className="card card-pad stack">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2>My Files</h2>
          <div className="row"><Button size="sm" onClick={() => call('history_list')}>Refresh</Button><Button size="sm" icon="folder" onClick={() => call('history_add_folder')}>Add a folder to look in…</Button></div>
        </div>
        <p className="dim" style={{ fontSize: '0.86em' }}>Projects, MIDI files and videos that Musica-Lab saves are listed here, together with those in your save folders. Files you saved somewhere else before this list existed appear after you add their folder. Dates are when each file was last saved.</p>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Select label="When" value={range} onChange={v => { setRange(v); setLimit(PAGE); }} options={RANGES} />
          {range === 'custom' && <>
            <label className="field"><span className="label">From</span><input className="input" type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
            <label className="field"><span className="label">To</span><input className="input" type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
          </>}
          <label className="field grow"><span className="label">Search by name</span><input className="input" style={{ width: '100%' }} type="search" value={query} placeholder="Type part of a file name" onChange={e => { setQuery(e.target.value); setLimit(PAGE); }} /></label>
        </div>
        <Segmented label="File type" value={type} onChange={v => { setType(v); setLimit(PAGE); }} options={TYPES.map(t => ({ value: t.value as string, label: `${t.label} · ${ofType(matching, t.value).length}` }))} />
        {matching.some(f => f.kind === 'video') && <p className="dim" style={{ fontSize: '0.82em' }}>{matching.filter(f => f.kind === 'video').length} older video(s) do not say whether they are 2D or 3D; they are listed under All.</p>}
        {!!data?.folders.length && <div className="row" style={{ flexWrap: 'wrap' }}><span className="dim">Extra folders:</span>{data.folders.map(f => <span key={f} className="chip">{f}<button type="button" className="iconbtn" aria-label={`Stop looking in ${f}`} title="Stop looking in this folder (the files are not deleted)" onClick={() => call('history_remove_folder', { folder: f })}>×</button></span>)}</div>}
      </div>

      {error && <div className="card card-pad" role="alert">{error}</div>}
      {data && !shown.length && !error && <EmptyState icon="folder" title="No files here">{data.items.length ? 'Nothing matches this range, type and search.' : 'Save a project, export MIDI or render a video and it appears here.'}</EmptyState>}
      {!data && !error && <div className="card card-pad dim" role="status">Looking for your files…</div>}
      {!!shown.length && (
        <div className="card card-pad stack" style={{ gap: 0 }}>
          {shown.slice(0, limit).map(f => (
            <div key={f.path} className="file-row">
              <span className="badge neutral">{KIND_LABEL[f.kind]}</span>
              <div className="file-name"><b title={f.path}>{f.name}</b><span className="dim" title={f.path}>{f.folder}</span></div>
              <span className="dim file-when">{new Date(f.time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}<br />{f.exists ? sizeText(f.size) : 'Moved or deleted'}</span>
              <span className="file-acts">{f.exists && <>
                {(f.kind === 'mlab' || f.kind === 'midi') ? <Button size="sm" variant="primary" onClick={() => void open(f)}>Open</Button> : <Button size="sm" variant="primary" onClick={() => act('history_play', f.path)}>Play</Button>}
                <Button size="sm" onClick={() => act('history_reveal', f.path)}>Show in folder</Button>
              </>}</span>
            </div>
          ))}
          {shown.length > limit && <Button variant="ghost" onClick={() => setLimit(limit + PAGE)}>Show more ({shown.length - limit} left)</Button>}
        </div>
      )}
    </div>
  );
}
