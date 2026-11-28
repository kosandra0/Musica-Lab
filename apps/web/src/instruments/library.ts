import { useSyncExternalStore } from 'react';
import { freeUserBankOffset, registerUserBank, unregisterUserBank, userBanks, USER_BANK_MAX_SLOTS, type UserPreset } from '@musica-lab/instruments';
import { instrumentHost } from './host';
import { isDesktop } from '../state/settings';

/**
 * Imported SoundFonts (Musica-Lab Desktop only). The native side owns the files (a private copy in the app data folder, never the original);
 * this service keeps the list, validates a bank by really parsing it in the instrument worker, and tells the instrument catalog about it.
 */
export interface UserBankEntry { id: string; name: string; originalName: string; size: number; ext: string; importedAt: string; presets: UserPreset[]; melodic: number; drumKits: number; selectable: number; state: 'ok' | 'missing' | 'changed' }
interface State { entries: UserBankEntry[]; loaded: boolean; busy: string; error: string }
type Invoke = (cmd: string, args?: unknown) => Promise<unknown>;
const inv = (): Invoke => { const f = (window as unknown as { __TAURI_INTERNALS__?: { invoke: Invoke } }).__TAURI_INTERNALS__?.invoke; if (!f) throw new Error('Imported SoundFonts are only available in Musica-Lab Desktop.'); return f; };

let state: State = { entries: [], loaded: false, busy: '', error: '' };
const listeners = new Set<() => void>();
const set = (p: Partial<State>): void => { state = { ...state, ...p }; listeners.forEach(l => l()); };
export const useUserLibrary = (): State => useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => state);
export const userLibraryState = (): State => state;

const PIECE = 8 * 1024 * 1024;
/** Reads a library file into one ArrayBuffer in 8 MB pieces (no second copy of the whole file is ever held). */
async function readBank(id: string, size: number): Promise<ArrayBuffer> {
  const out = new Uint8Array(size); let at = 0;
  while (at < size) {
    const part = new Uint8Array((await inv()('soundfont_read', { id, offset: at, len: PIECE })) as ArrayBuffer);
    if (!part.length) throw new Error('The SoundFont file ended early: it may be damaged or was changed outside Musica-Lab.');
    out.set(part, at); at += part.length;
  }
  return out.buffer;
}

export async function refreshUserLibrary(): Promise<void> {
  if (!isDesktop()) return;
  try {
    const raw = (await inv()('soundfont_library')) as UserBankEntry[];
    const known = new Set(raw.map(e => e.id));
    for (const b of userBanks()) if (!known.has(b.id) || raw.find(e => e.id === b.id)!.state !== 'ok') { unregisterUserBank(b.id); instrumentHost.dropUserBank(b.id); }
    for (const e of raw) {
      if (e.state !== 'ok' || userBanks().some(b => b.id === e.id)) continue;
      const offset = freeUserBankOffset(); if (offset === null) continue;
      registerUserBank({ id: e.id, name: e.name, offset, presets: e.presets });
    }
    instrumentHost.userBankSource = id => { const e = state.entries.find(x => x.id === id); if (!e) return Promise.reject(new Error('That SoundFont is no longer in the library.')); return readBank(id, e.size); };
    set({ entries: raw, loaded: true, error: '' });
  } catch (e) { set({ loaded: true, error: e instanceof Error ? e.message : String(e) }); }
}

/** Native file picker, validation, local copy, preset enumeration, registration. Resolves to a message for the user. */
export async function importSoundFont(): Promise<{ ok: boolean; message: string }> {
  if (!isDesktop()) return { ok: false, message: 'Importing SoundFonts is only available in Musica-Lab Desktop.' };
  if (state.busy) return { ok: false, message: 'Another import is running.' };
  if (freeUserBankOffset() === null) return { ok: false, message: `The library holds ${USER_BANK_MAX_SLOTS} imported banks (the maximum). Remove one first.` };
  set({ busy: 'Choosing a file…' });
  type Staged = { id: string; name: string; ext: string; size: number };
  let staged: Staged | null = null as Staged | null;
  try {
    staged = (await inv()('soundfont_pick')) as Staged | null;
    if (!staged) { set({ busy: '' }); return { ok: false, message: 'No file chosen.' }; }
    set({ busy: `Checking ${staged.name}…` });
    const insp = await instrumentHost.inspectBank(await readBank(staged.id, staged.size));
    if (!insp.ok) { await inv()('soundfont_remove', { id: staged.id }); set({ busy: '' }); return { ok: false, message: `${staged.name}.${staged.ext} was not imported. ${insp.error}` }; }
    await inv()('soundfont_register', { id: staged.id, meta: { name: staged.name, originalName: `${staged.name}.${staged.ext}`, importedAt: new Date().toISOString(), presets: insp.presets, silent: insp.silent, melodic: insp.melodic, drumKits: insp.drumKits, selectable: insp.selectable } });
    await refreshUserLibrary(); set({ busy: '' });
    const skipped = insp.melodic - insp.selectable;
    return { ok: true, message: `Imported ${staged.name}: ${insp.selectable} playable instrument${insp.selectable === 1 ? '' : 's'}${insp.drumKits ? `, ${insp.drumKits} drum kit${insp.drumKits === 1 ? '' : 's'} (not offered: drums use the built-in kit)` : ''}${insp.silent.length ? `, WARNING: ${insp.silent.length} of ${insp.checked} tested instrument${insp.checked === 1 ? '' : 's'} produced no sound at middle C (${insp.silent.slice(0, 3).join(', ')}${insp.silent.length > 3 ? ', …' : ''})` : ''}${skipped > 0 ? `, ${skipped} melodic preset${skipped === 1 ? '' : 's'} skipped because their bank number cannot be addressed` : ''}.` };
  } catch (e) {
    if (staged) { try { await inv()('soundfont_remove', { id: staged.id }); } catch { /* the sweep removes it later */ } }
    set({ busy: '' }); return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function removeSoundFont(id: string): Promise<void> {
  set({ busy: 'Removing…' });
  try { await inv()('soundfont_remove', { id }); unregisterUserBank(id); instrumentHost.dropUserBank(id); await refreshUserLibrary(); }
  finally { set({ busy: '' }); }
}
