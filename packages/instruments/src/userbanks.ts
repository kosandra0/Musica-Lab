/**
 * Imported (user) SoundFont banks. The registry only knows names and preset numbers (kept in the desktop library file), so instruments can be
 * listed and chosen without reading the bank; the bank's bytes are loaded into the instrument worker only when a render or live synth needs them.
 * Each bank gets an "offset": its preset bank numbers are shifted by it (64, 72, ... up to 112) so they cannot collide with the built-in bank (banks 0 to 51).
 * Presets whose bank number is above 7 cannot be addressed with the shifted 7-bit bank select and are reported, not hidden.
 */
export interface UserPreset { bank: number; lsb: number; program: number; name: string; drum: boolean }
export interface UserBankInfo { id: string; name: string; offset: number; presets: UserPreset[] }
export const USER_BANK_OFFSET_START = 64, USER_BANK_OFFSET_STEP = 8, USER_BANK_MAX_SLOTS = 7, USER_BANK_MAX_PRESET_BANK = 7;

const banks = new Map<string, UserBankInfo>();
export const registerUserBank = (b: UserBankInfo): void => { banks.set(b.id, b); };
export const unregisterUserBank = (id: string): void => { banks.delete(id); };
export const userBanks = (): UserBankInfo[] => [...banks.values()];
export const userBankForOffset = (bankNumber: number): UserBankInfo | undefined => userBanks().find(b => bankNumber >= b.offset && bankNumber < b.offset + USER_BANK_OFFSET_STEP);
export const freeUserBankOffset = (): number | null => { for (let k = 0; k < USER_BANK_MAX_SLOTS; k++) { const o = USER_BANK_OFFSET_START + k * USER_BANK_OFFSET_STEP; if (!userBanks().some(b => b.offset === o)) return o; } return null; };
export const userInstrumentId = (bankId: string, p: { bank: number; lsb: number; program: number }): string => `user:${bankId}:${p.bank}:${p.lsb}:${p.program}`;
/** Presets that can be played from this bank: melodic ones with a bank number the shifted bank select can address. */
export const selectablePresets = (presets: UserPreset[]): UserPreset[] => presets.filter(p => !p.drum && p.bank <= USER_BANK_MAX_PRESET_BANK && p.lsb === 0);

export type BankInspection = { ok: true; presets: UserPreset[]; melodic: number; drumKits: number; selectable: number; format: string; /** names of instruments that produced no sound at middle C in the test render */ silent: string[]; checked: number } | { ok: false; error: string };
/** Cheap structural checks before any parsing: size and RIFF/sfbk header. Returns an error message or null. */
export function checkSoundFontHeader(head: Uint8Array, size: number): string | null {
  if (size < 1024) return 'The file is too small to be a SoundFont.';
  if (head.length < 12) return 'The file could not be read.';
  const tag = (o: number) => String.fromCharCode(head[o]!, head[o + 1]!, head[o + 2]!, head[o + 3]!);
  if (tag(0) === 'RIFF' && tag(8) === 'DLS ') return 'This is a DLS bank. Only SoundFont 2 and 3 (.sf2, .sf3) files can be imported.';
  if (tag(0) !== 'RIFF' || tag(8) !== 'sfbk') return 'This is not a SoundFont 2/3 file (it does not start with the RIFF "sfbk" header).';
  return null;
}
