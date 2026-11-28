import presetRows from './data/presets.json';

/** The built-in instrument library: every melodic preset of the bundled MuseScore_General bank (MIT), with a category assigned from its General MIDI program. */
export type Category = 'Imported' | 'Piano' | 'Organ' | 'Strings' | 'Voices' | 'Guitars and basses' | 'Winds' | 'Brass' | 'Synthesizers and pads' | 'Percussion and mallets' | 'World' | 'Effects';
export const CATEGORIES: Category[] = ['Piano', 'Organ', 'Strings', 'Voices', 'Guitars and basses', 'Winds', 'Brass', 'Synthesizers and pads', 'Percussion and mallets', 'World', 'Effects'];
/** main = a General MIDI preset; variation = an extra preset in a variation bank; section = a string-section preset; expressive = same sound with dynamics on CC11. */
export type Variant = 'main' | 'variation' | 'section' | 'expressive';

export interface InstrumentDef {
  id: string; name: string; category: Category; variant: Variant;
  bank: number; lsb: number; program: number;
  /** false for sound effects and noise-like sounds (no pitch test applies) */ pitched: boolean;
  /** channel volume (CC7) set with the program, for a preset recorded much louder than the rest of the bank (default: untouched) */
  volume?: number;
  /** short sound description and search tags (shown in the instrument browser) */
  description?: string; tags?: string[];
}
/** What the pianos sound like and where their samples come from. */
const PIANO_INFO: Record<string, { description: string; tags: string[] }> = {
  'sf-0-0-0': { description: 'The main grand piano of the built-in bank.', tags: ['Grand', 'Concert', 'Classical'] },
  'sf-0-0-1': { description: 'A brighter grand with a clearer top end.', tags: ['Grand', 'Bright'] },
  'sf-8-0-0': { description: 'The built-in bank\'s mellow grand: softer highs for slow, quiet pieces.', tags: ['Grand', 'Mellow', 'Soft', 'Romantic'] },
  'sf-0-0-2': { description: 'Electric grand.', tags: ['Electric'] },
  'sf-0-0-3': { description: 'Detuned bar-room piano.', tags: ['Upright', 'Vintage'] },
  'sf-0-0-4': { description: 'Tine electric piano.', tags: ['Electric', 'Warm'] },
  'sf-0-0-5': { description: 'FM electric piano.', tags: ['Electric', 'Bright'] },
  'sf-8-0-4': { description: 'Detuned tine electric piano.', tags: ['Electric'] },
  'sf-8-0-5': { description: 'Detuned FM electric piano.', tags: ['Electric'] },
};
/** Presets that overload the output at the normal level (measured by library.validate: samples at full scale despite the soft limiter). */
const VOLUME_TRIM: Record<string, { volume: number }> = { 'sf-8-0-26': { volume: 60 } };
const BUNDLED_PIANOS: InstrumentDef[] = [
  { id: 'sf-56-0-0', name: 'Warm Upright (Kawai)', category: 'Piano', variant: 'main', bank: 56, lsb: 0, program: 0, pitched: true, tags: ['Upright', 'Warm', 'Intimate'],
    description: 'A real Kawai upright recorded in a living room (FreePats, CC0): two velocity layers, close and warm.' },
  { id: 'sf-57-0-0', name: 'Historic Player Piano (Francis Bacon)', category: 'Piano', variant: 'main', bank: 57, lsb: 0, program: 0, pitched: true, tags: ['Vintage', 'Upright', 'Classical'],
    description: 'A real historic player piano with an authentic honky-tonk character (FreePats, CC0; one velocity layer; the year of the instrument is not documented).' },
];
export const BASIC_VOICE_ID = 'basic-voice';
/** Not an instrument but a mode: every channel follows the instrument changes (program changes) written in the file, with Grand Piano before the first one. */
export const AUTO_INSTRUMENT_ID = 'auto';
export const DEFAULT_SF_INSTRUMENT_ID = 'sf-0-0-0';

interface Row { bank: number; lsb: number; program: number; name: string; drum: boolean }

function categoryOf(bank: number, program: number, name: string): Category {
  if (program === 8 || program === 10) return 'Piano';                // celesta, music box sit with the pianos
  if (program <= 7) return 'Piano';
  if (program <= 15) return 'Percussion and mallets';
  if (program <= 23) return 'Organ';                                  // organs, reed organ, accordion, harmonica, bandoneon
  if (program <= 39) return 'Guitars and basses';
  if (program <= 51 || program === 46) return 'Strings';
  if (program <= 54) return 'Voices';
  if (program === 55 || program === 47) return 'Percussion and mallets';
  if (program <= 63) return 'Brass';
  if (program <= 79) return 'Winds';
  if (program <= 103) return 'Synthesizers and pads';
  if (program <= 111) return 'World';
  if (program <= 119) return 'Percussion and mallets';
  void bank; void name;
  return 'Effects';
}
/** programs whose sound has no single clear pitch (percussion, effects, bells with inharmonic partials) are not given the pitch test */
const NOT_PITCHED = new Set([9, 14, 55, 76, 98, 112, 113, 115, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127]);

function build(): InstrumentDef[] {
  const main = (presetRows as Row[]).filter(r => !r.drum).map((r): InstrumentDef => {
    const expressive = /Expr\.$/.test(r.name);
    const section = [20, 25, 30, 40, 50].includes(r.bank) || (expressive && [21, 26, 31, 41, 51].includes(r.bank));
    let category = categoryOf(r.bank, r.program, r.name);
    if (r.bank === 16 && r.program === 25) category = 'Guitars and basses';   // mandolin
    if (r.bank === 1) category = 'Percussion and mallets';                    // temple blocks
    const variant: Variant = expressive ? 'expressive' : section ? 'section' : r.bank === 0 ? 'main' : 'variation';
    return {
      id: `sf-${r.bank}-${r.lsb}-${r.program}`, name: r.name.replace(/ Expr\.$/, ' (expressive)').replace(/^Syn\. /, 'Synth ').replace(/^Hmn\. /, 'Harmon '),
      category, variant, bank: r.bank, lsb: r.lsb, program: r.program, pitched: !NOT_PITCHED.has(r.program) && category !== 'Effects',
      ...PIANO_INFO[`sf-${r.bank}-${r.lsb}-${r.program}`],
      ...VOLUME_TRIM[`sf-${r.bank}-${r.lsb}-${r.program}`],
    };
  });
  return [...main, ...BUNDLED_PIANOS];
}
export const INSTRUMENTS: InstrumentDef[] = build();
const byId = new Map(INSTRUMENTS.map(i => [i.id, i]));
import { userBanks, selectablePresets, userInstrumentId } from './userbanks';
/** Instruments of imported banks (desktop). They are looked up live because banks are added and removed while the app runs. */
export function userInstruments(): InstrumentDef[] {
  return userBanks().flatMap(b => selectablePresets(b.presets).map(p => ({ id: userInstrumentId(b.id, p), name: `${p.name} (${b.name})`, category: 'Imported' as Category, variant: 'main' as Variant, bank: p.bank + b.offset, lsb: p.lsb, program: p.program, pitched: true })));
}
export const findInstrument = (id: string): InstrumentDef | undefined => byId.get(id) ?? (id.startsWith('user:') ? userInstruments().find(i => i.id === id) : undefined);
/** A General MIDI program number (0-127) in bank 0 of the library. */
export const instrumentForProgram = (program: number): InstrumentDef | undefined => byId.get(`sf-0-0-${program}`);
export const isSoundfontId = (id: string): boolean => findInstrument(id) !== undefined;
/** Instruments that are different sounds (not just the same sound with dynamics on CC11). */
export const distinctInstruments = (): InstrumentDef[] => INSTRUMENTS.filter(i => i.variant !== 'expressive');
