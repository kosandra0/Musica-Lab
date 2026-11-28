import { useSyncExternalStore } from 'react';
import { isDesktop } from '../state/settings';

/** The video opened in the player and the playback-copy job. Kept outside React so switching workspaces loses nothing. */
export interface OpenVideo { token: string | null; name: string; url: string; width: number; height: number; fps: number; durationSec: number; path: string | null }
export interface CopyStatus { state: '' | 'running' | 'done' | 'cancelled' | 'error'; percent: number; path: string | null; message: string | null }
interface State { video: OpenVideo | null; copy: CopyStatus; error: string }

type Internals = { invoke: (c: string, a?: unknown) => Promise<unknown>; convertFileSrc: (p: string) => string };
const tauri = (): Internals => { const t = (window as unknown as { __TAURI_INTERNALS__?: Internals }).__TAURI_INTERNALS__; if (!t) throw new Error('Only available in Musica-Lab Desktop.'); return t; };

const idle: CopyStatus = { state: '', percent: 0, path: null, message: null };
let state: State = { video: null, copy: idle, error: '' };
const listeners = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; listeners.forEach(f => f()); };
export const usePlayback = (): State => useSyncExternalStore(f => { listeners.add(f); return () => { listeners.delete(f); }; }, () => state);

interface NativeInfo { token: string; name: string; path: string; width: number; height: number; fps: number; duration_sec: number }
const fromNative = (i: NativeInfo): OpenVideo => ({ token: i.token, name: i.name, path: i.path, url: tauri().convertFileSrc(i.path), width: i.width, height: i.height, fps: i.fps, durationSec: i.duration_sec });
const fail = (e: unknown) => set({ error: String(e instanceof Error ? e.message : e) });

export async function pickVideo(): Promise<void> {
  try { const i = (await tauri().invoke('video_pick')) as NativeInfo | null; if (i) set({ video: fromNative(i), error: '' }); } catch (e) { fail(e); }
}
export async function openExport(path: string): Promise<void> {
  try { set({ video: fromNative((await tauri().invoke('video_open_export', { path })) as NativeInfo), error: '' }); } catch (e) { fail(e); }
}
/** Browser edition: play a chosen file straight from the browser's memory (nothing is uploaded). */
export function openBrowserFile(f: File): void {
  if (!isDesktop() && state.video) URL.revokeObjectURL(state.video.url);
  set({ video: { token: null, name: f.name, path: null, url: URL.createObjectURL(f), width: 0, height: 0, fps: 0, durationSec: 0 }, error: '' });
}
export function closeVideo(): void { if (state.video && state.video.token === null) URL.revokeObjectURL(state.video.url); set({ video: null, error: '' }); }

let poll: number | undefined;
export async function startCopy(format: string): Promise<void> {
  if (!state.video?.token) return;
  try {
    await tauri().invoke('playback_copy_start', { token: state.video.token, format });
    set({ copy: { ...idle, state: 'running' }, error: '' });
    window.clearInterval(poll);
    poll = window.setInterval(() => {
      void tauri().invoke('playback_copy_status').then(r => { const c = r as CopyStatus; if (c.state !== 'running') window.clearInterval(poll); set({ copy: c }); }).catch(fail);
    }, 700);
  } catch (e) { fail(e); }
}
export const cancelCopy = (): void => { void tauri().invoke('playback_copy_cancel').catch(fail); };
/** Opens a finished copy in the player. Copies sit next to their original, so only ones in the export folder can be opened by path. */
export const playCopy = (path: string): Promise<void> => openExport(path);
