import { Suspense, lazy, useEffect, useState } from 'react';
import { NoBrowserMenu } from './ui/NoBrowserMenu';
import { VelocityDialog } from './ui/VelocityDialog';
import { UpdateLog } from './ui/UpdateLog';
import { TitleBar } from './ui/TitleBar';
import { MyFiles } from './workspaces/MyFiles';
import { SoundPage } from './workspaces/SoundPage';
import { Guide } from './workspaces/Guide';
import { launchProject } from './state/nativeFiles';
import { refreshUserLibrary } from './instruments/library';
import { Icon, type IconName } from './ui/icons';
import { Button, Dialog, IconButton, Toasts } from './ui/kit';
import { Studio } from './workspaces/Studio';
import { Instruments } from './workspaces/Instruments';
import { SheetMusic } from './workspaces/SheetMusic';
// The visualizer (and Three.js, for 3D mode only) loads when first opened, keeping the first load small.
const VisualizerWorkspace = lazy(() => import('./workspaces/VisualizerWorkspace').then(m => ({ default: m.VisualizerWorkspace })));
import { Renderer } from './workspaces/Renderer';
import { Projects } from './workspaces/Projects';
import { Settings, SHORTCUTS } from './workspaces/Settings';
import { studio, useStudio } from './state/studio';
import { isDesktop, resolvedTheme, updateSettings, useSettings, type Workspace } from './state/settings';

const NAV: { id: Workspace; label: string; icon: IconName; scroll?: boolean }[] = [
  { id: 'studio', label: 'Studio', icon: 'studio' },
  { id: 'instruments', label: 'Instruments', icon: 'piano', scroll: true },
  { id: 'sheet', label: 'Sheet Music', icon: 'sheet' },
  { id: 'visualizer', label: 'Visualizer', icon: 'visualizer' },
  { id: 'renderer', label: 'Video Renderer', icon: 'video', scroll: true },
  { id: 'projects', label: 'Projects', icon: 'folder', scroll: true },
  { id: 'files', label: 'My Files', icon: 'download', scroll: true },
  { id: 'sound', label: 'Sound', icon: 'volume', scroll: true },
  { id: 'settings', label: 'Settings', icon: 'settings', scroll: true },
  { id: 'guide', label: 'Guide', icon: 'help', scroll: true },
];

export function App() {
  const s = useStudio();
  const st = useSettings();
  const [ws, setWs] = useState<Workspace>('studio');
  const [online, setOnline] = useState(navigator.onLine);
  const [help, setHelp] = useState(false);
  const [log, setLog] = useState(false);
  const desktop = isDesktop();
  const theme = resolvedTheme(st);
  const cur = NAV.find(n => n.id === ws)!;

  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  useEffect(() => () => studio.dispose(), []);
  useEffect(() => { void refreshUserLibrary().then(() => studio.refreshLive()); }, []);

  // autosave when the window is hidden/closed, and offer recovery of an unsaved project left by an earlier session
  useEffect(() => {
    studio.startLifecycle();
    const hide = () => { if (document.visibilityState === 'hidden') void studio.flushAutosave(); };
    const gone = () => { void studio.flushAutosave(); };
    document.addEventListener('visibilitychange', hide); window.addEventListener('pagehide', gone);
    return () => { document.removeEventListener('visibilitychange', hide); window.removeEventListener('pagehide', gone); };
  }, []);

  // global shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA';
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); void studio.saveProject(e.shiftKey); return; }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'o') { e.preventDefault(); void studio.openProjectDialog(); return; }
      if (e.altKey && /^[0-9]$/.test(e.key)) { const n = NAV[(Number(e.key) || 10) - 1]; if (n) { e.preventDefault(); setWs(n.id); } return; }
      if (typing || e.ctrlKey || e.metaKey) return;
      if (e.key === ' ' && el.tagName !== 'BUTTON') { e.preventDefault(); studio.togglePlay(); }
      else if (e.key === 'Home') { e.preventDefault(); studio.returnToStart(); }
      else if (e.key === '?') setHelp(true);
    };
    window.addEventListener('keydown', onKey);
    void launchProject().then(f => { if (f) { studio.openProjectText(f.text, f.name, f.handle); setWs('studio'); } }, () => undefined);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const page = {
    studio: <Studio go={setWs} />, instruments: <Instruments />, sheet: <SheetMusic go={setWs} />, visualizer: <Suspense fallback={<div className="page"><div className="viz-stage"><div className="viz-fallback">Loading 3D view…</div></div></div>}><VisualizerWorkspace go={setWs} /></Suspense>,
    renderer: <Renderer go={setWs} />, projects: <Projects go={setWs} />, settings: <Settings />, files: <MyFiles go={setWs} />, sound: <SoundPage />, guide: <Guide />,
  }[ws];

  return (
    <>
    {desktop && <TitleBar />}
    <div className={`shell ${st.sidebarCollapsed ? 'collapsed' : ''}`}>
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand">
          <div className="brand-mark">{desktop ? <img src={`./app-icons/${st.appIcon}.png`} alt="" style={{ width: '100%', height: '100%', borderRadius: 'inherit' }} /> : <img src="./app-icons/equalizer-5.png" alt="" style={{ width: '100%', height: '100%', borderRadius: 'inherit' }} />}</div>
          <div className="brand-text"><div className="brand-name">Musica-Lab</div><div className="brand-sub">{desktop ? 'Desktop' : 'Web'} · v2.1.0</div></div>
        </div>
        <nav className="nav">
          {NAV.map((n, i) => (
            <button key={n.id} type="button" className="nav-item" aria-current={ws === n.id ? 'page' : undefined} data-tip={st.sidebarCollapsed ? `${n.label} (Alt+${(i + 1) % 10})` : undefined} onClick={() => setWs(n.id)}>
              <Icon name={n.icon} /><span className="nav-label">{n.label}</span>
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <button type="button" className="nav-item side-toggle" aria-expanded={!st.sidebarCollapsed} onClick={() => updateSettings({ sidebarCollapsed: !st.sidebarCollapsed })} data-tip={st.sidebarCollapsed ? 'Expand sidebar' : undefined} aria-label={st.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}><Icon name="chevronLeft" /><span className="nav-label">Collapse sidebar</span></button>
          <button type="button" className="nav-item" onClick={() => setLog(true)} data-tip={st.sidebarCollapsed ? 'Update log' : undefined}><Icon name="info" /><span className="nav-label">Update log</span></button>
          <button type="button" className="nav-item" onClick={() => setHelp(true)} data-tip={st.sidebarCollapsed ? 'Keyboard shortcuts (?)' : undefined}><Icon name="help" /><span className="nav-label">Shortcuts</span></button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <IconButton icon="menu" label={st.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => updateSettings({ sidebarCollapsed: !st.sidebarCollapsed })} />
          <h1>{cur.label}</h1>
          {s.notes.length > 0 && <span className="dim" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>· {s.title}{s.edited ? ' •' : ''}</span>}
          <div className="grow" />
          <span className={`chip ${online ? 'ok' : 'warn'}`} role="status"><span className="dot" />{online ? 'Online' : 'Offline'}</span>
          <span className="chip"><Icon name={desktop ? 'desktop' : 'link'} size="sm" />{desktop ? 'Desktop' : 'Web'}</span>
          <IconButton icon={theme === 'dark' ? 'sun' : 'moon'} label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => updateSettings({ theme: theme === 'dark' ? 'light' : 'dark' })} />
        </header>

        <main className={`content ${cur.scroll ? '' : 'flush'}`} style={cur.scroll ? undefined : { padding: 'var(--sp-3)' }}>
          <div className="ws" key={ws}>{page}</div>
        </main>

        <footer className="statusbar" role="status">
          <span>{s.recording ? 'Recording…' : s.playState === 'playing' ? 'Playing' : s.status}</span>
          <span className="grow" />
          {s.midiConnected && <span>MIDI: {s.lastEvent}</span>}
          <span>{s.playNotes.length} notes</span>
        </footer>
      </div>

      {s.dialog && (
        <Dialog title={s.dialog.title} onClose={s.closeDialog}
          actions={<><Button onClick={s.closeDialog} {...(s.dialog.cancelLabel ? { 'data-autofocus': true } : {})}>{s.dialog.cancelLabel ?? 'Cancel'}</Button><Button variant={s.dialog.danger ? 'danger' : 'primary'} {...(s.dialog.cancelLabel ? {} : { 'data-autofocus': true })} onClick={() => { const d = s.dialog!; s.closeDialog(); d.onConfirm(); }}>{s.dialog.confirmLabel}</Button></>}>
          <p>{s.dialog.body}</p>
        </Dialog>
      )}
      <NoBrowserMenu />
      {s.evenOpen && <VelocityDialog onClose={() => s.setEvenOpen(false)} />}
      {log && <UpdateLog onClose={() => setLog(false)} />}
      {help && (
        <Dialog title="Keyboard shortcuts" onClose={() => setHelp(false)} actions={<Button variant="primary" data-autofocus onClick={() => setHelp(false)}>Close</Button>}>
          <div className="list">{SHORTCUTS.map(([k, d]) => <div className="list-item" key={k}><span className="kbd">{k}</span><span className="grow">{d}</span></div>)}</div>
        </Dialog>
      )}
      <Toasts items={s.toasts} dismiss={s.dismissToast} />
    </div>
    </>
  );
}
