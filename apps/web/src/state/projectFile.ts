import { NativeHandle, nativeFiles, pickOpenNative, pickSaveNative } from './nativeFiles';

/** Saving and opening .mlab files. Uses the File System Access API (browser and desktop webview) and falls back to a download / file input. */
interface FsHandle { name: string; getFile(): Promise<File>; createWritable(): Promise<{ write(d: Blob | string): Promise<void>; close(): Promise<void> }> }
interface FsWindow {
  showSaveFilePicker?: (o: { suggestedName?: string; types?: { description: string; accept: Record<string, string[]> }[] }) => Promise<FsHandle>;
  showOpenFilePicker?: (o: { types?: { description: string; accept: Record<string, string[]> }[]; multiple?: boolean }) => Promise<FsHandle[]>;
}
const TYPES = [{ description: 'Musica-Lab project', accept: { 'application/json': ['.mlab'] } }];
const fsw = (): FsWindow => window as unknown as FsWindow;
export const canPickFiles = (): boolean => nativeFiles() || typeof fsw().showSaveFilePicker === 'function';

export interface SavedFile { name: string; handle: FsHandle | null }

/** Writes the project text. With a handle (a file saved earlier) it saves in place; otherwise it asks where to save. Returns null if cancelled. */
export async function saveProjectText(text: string, suggestedName: string, handle: FsHandle | null, forceAsk = false): Promise<SavedFile | null> {
  try {
    let h = forceAsk ? null : handle;
    if (!h && nativeFiles()) { h = await pickSaveNative(suggestedName, 'mlab'); if (!h) return null; }
    else if (!h && fsw().showSaveFilePicker) h = await fsw().showSaveFilePicker!({ suggestedName, types: TYPES });
    if (h) { const w = await h.createWritable(); await w.write(new Blob([text], { type: 'application/json' })); await w.close(); return { name: h.name, handle: h }; }
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null; // user closed the dialog
    throw e;
  }
  // fallback: a normal download (browsers without the File System Access API)
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = suggestedName; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { name: suggestedName, handle: null };
}

/** Lets the user pick a .mlab file. Returns null if cancelled or unsupported (the caller then uses a file input). */
export async function pickProjectFile(): Promise<{ text: string; name: string; handle: FsHandle } | null> {
  if (nativeFiles()) { const h = await pickOpenNative('mlab'); if (!h) return null; const f = await h.getFile(); return { text: await f.text(), name: h.name, handle: h as unknown as FsHandle }; }
  if (!fsw().showOpenFilePicker) return null;
  try {
    const [h] = await fsw().showOpenFilePicker!({ types: TYPES, multiple: false });
    if (!h) return null;
    const f = await h.getFile();
    return { text: await f.text(), name: h.name, handle: h };
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null;
    throw e;
  }
}
export type { FsHandle };
