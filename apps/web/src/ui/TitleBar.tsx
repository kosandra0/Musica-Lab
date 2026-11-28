import { useEffect, useState } from 'react';
import { useSettings } from '../state/settings';
import { useStudio } from '../state/studio';
import { cancelExport, jobRunning, useExportJob } from '../export/video2d';
import { closeWarning } from '../state/closeWarning';

type Invoke = (cmd: string, args?: unknown) => Promise<unknown>;
const invoke = (): Invoke | undefined => (window as unknown as { __TAURI_INTERNALS__?: { invoke: Invoke } }).__TAURI_INTERNALS__?.invoke;
const win = (cmd: string) => invoke()?.(`plugin:window|${cmd}`, { label: 'main' });

/** The desktop window's own title bar (the window has no system frame so its corners can be rounded). */
export function TitleBar() {
  const st = useSettings();
  const [max, setMax] = useState(false);
  const s = useStudio();
  const job = useExportJob();
  const needsAsking = s.hasUnsaved || jobRunning();
  useEffect(() => { void invoke()?.('set_unsaved', { unsaved: needsAsking })?.catch(() => undefined); }, [needsAsking, job.stage]);
  // Closing while something would be lost: the desktop side holds the window open and asks this page, which shows its own themed Yes / No dialog.
  useEffect(() => {
    const close = () => { void invoke()?.('close_now'); };
    const ask = () => {
      void invoke()?.('close_prompt_shown')?.catch(() => undefined);
      const rendering = jobRunning(), recording = s.recording, project = s.projectUnsaved || recording, visual = s.visualUnsaved;
      if (!rendering && !project && !visual) { close(); return; }
      const lines = closeWarning({ rendering, recording, project, visual });
      s.confirm({
        title: lines.title, body: lines.body, confirmLabel: 'Yes, close', cancelLabel: 'No, keep working', danger: true,
        onConfirm: () => {
          if (jobRunning()) cancelExport();
          void s.backupForClose().then(error => {
            if (!error) { close(); return; }
            s.confirm({ title: 'The backup could not be written', body: `Your work could not be backed up (${error}). If you close now it may be lost.`, confirmLabel: 'Close anyway', cancelLabel: 'No, keep working', danger: true, onConfirm: close });
          });
        },
      });
    };
    window.addEventListener('musica-close-request', ask);
    return () => window.removeEventListener('musica-close-request', ask);
  }, [s]);
  useEffect(() => {
    document.documentElement.classList.add('frameless');
    const check = () => { void win('is_maximized')?.then(m => setMax(!!m), () => undefined); };
    check(); window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
  useEffect(() => { document.documentElement.style.setProperty('--win-radius', `${max ? 0 : st.windowRadius}px`); }, [max, st.windowRadius]);
  useEffect(() => { void invoke()?.('set_app_icon', { id: st.appIcon })?.catch(() => undefined); }, [st.appIcon]);
  return (
    <div className="titlebar" data-tauri-drag-region>
      <img src={`./app-icons/${st.appIcon}.png`} alt="" /><span>Musica-Lab</span>
      <div className="grow" data-tauri-drag-region style={{ pointerEvents: 'auto' }} />
      <button type="button" aria-label="Minimise" onClick={() => void win('minimize')}>&#x2013;</button>
      <button type="button" aria-label={max ? 'Restore' : 'Maximise'} onClick={() => void win('toggle_maximize')}>{max ? '❐' : '□'}</button>
      <button type="button" className="close" aria-label="Close" onClick={() => void win('close')}>&#x2715;</button>
    </div>
  );
}
