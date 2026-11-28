/**
 * Extra piano sample banks bundled with both editions (official FreePats downloads, Creative Commons CC0 1.0; provenance and checksums in
 * THIRD_PARTY_NOTICES.md). They are loaded only when one of their instruments is used, next to the main bank, under a bank number the
 * main bank does not use (56, 57) and that imported SoundFonts cannot take (those start at 64).
 */
export interface BundledBank { id: string; /** path relative to the app root */ file: string; offset: number; bytes: number; sha256: string }
export const BUNDLED_BANKS: BundledBank[] = [
  { id: 'bundled-upright-kw', file: 'soundfonts/pianos/UprightPianoKW-20220221.sf2', offset: 56, bytes: 57377848, sha256: 'd9f5157720963671906727ca2e12b3293fd822c831bb0de477dd1c5f3ad37108' },
  { id: 'bundled-piano-fb', file: 'soundfonts/pianos/PianoFB-small-20200401.sf2', offset: 57, bytes: 13537230, sha256: 'd67fb5bae04e13a6649e45c476ef3eb28cd475da336940b0a8874837f29d6426' },
];
export const bundledBankForBank = (bank: number): BundledBank | undefined => BUNDLED_BANKS.find(b => b.offset === bank);
