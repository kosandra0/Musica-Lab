import { isDesktop } from './settings';

/**
 * Native Windows open/save dialogs (Musica-Lab Desktop only). The page never sees a path: the native side returns a token for the file the
 * user picked, and reading or writing works only through that token. In the browser edition none of this is used.
 */
type Invoke = (cmd: string, args?: unknown) => Promise<unknown>;
const inv = (): Invoke => { const f = (window as unknown as { __TAURI_INTERNALS__?: { invoke: Invoke } }).__TAURI_INTERNALS__?.invoke; if (!f) throw new Error('Native file dialogs are only available in Musica-Lab Desktop.'); return f; };
export type FileKind = 'midi' | 'mlab' | 'json';
export const nativeFiles = (): boolean => isDesktop();

/** A file chosen in a native dialog. Matches the shape the project code expects from the browser's file handles. */
export class NativeHandle {
  constructor(readonly token: string, readonly name: string) {}
  async getFile(): Promise<File> { return new File([(await inv()('file_read', { token: this.token })) as ArrayBuffer], this.name); }
  /** Writes raw bytes (for .mid files) to exactly this file. */
  async writeBytes(bytes: Uint8Array): Promise<void> { await inv()('file_write_bytes', { token: this.token, data: Array.from(bytes) }); }
  async createWritable(): Promise<{ write(d: Blob | string): Promise<void>; close(): Promise<void> }> {
    const parts: (Blob | string)[] = [];
    return { write: async d => { parts.push(d); }, close: async () => { const text = (await Promise.all(parts.map(p => typeof p === 'string' ? p : p.text()))).join(''); await inv()('file_write', { token: this.token, text }); } };
  }
}
export async function pickOpenNative(kind: FileKind): Promise<NativeHandle | null> {
  const r = (await inv()('file_pick_open', { kind })) as { token: string; name: string } | null;
  return r ? new NativeHandle(r.token, r.name) : null;
}
export async function pickSaveNative(suggested: string, kind: FileKind): Promise<NativeHandle | null> {
  const r = (await inv()('file_pick_save', { suggested, kind })) as { token: string; name: string } | null;
  return r ? new NativeHandle(r.token, r.name) : null;
}
/** Picks a file with the native dialog and returns it as a File (or null if cancelled). */
export async function pickFileNative(kind: FileKind): Promise<File | null> { const h = await pickOpenNative(kind); return h ? h.getFile() : null; }
/** The project Windows asked the app to open (double-click on a .mlab file), once. */
export async function launchProject(): Promise<{ text: string; name: string; handle: NativeHandle } | null> {
  if (!nativeFiles()) return null;
  const r = (await inv()('launch_project')) as { token: string; name: string } | null;
  if (!r) return null;
  const h = new NativeHandle(r.token, r.name);
  return { text: await (await h.getFile()).text(), name: r.name, handle: h };
}
