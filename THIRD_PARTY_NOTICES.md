# Third-party notices

Musica-Lab bundles the software and sound data below. Each entry gives the origin, the licence, what is required of redistributors, the version and (for the sound bank) the checksum. Nothing here was taken from commercial products, game rips, torrents or mirrors of unknown origin: every file was obtained from the project's own official site or package registry.

## Sound bank (shipped inside the app)

| Item | Detail |
|---|---|
| Name / version | **MuseScore_General 0.2.0** (SoundFont 3, Ogg Vorbis compressed) |
| Files shipped | `apps/web/public/soundfonts/MuseScore_General.sf3` (39,900,972 bytes) with its `MuseScore_General_License.md`, `MuseScore_General_Readme.md`, `MuseScore_General_Sample_Sources.csv` and `VERSION` |
| Origin | `https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/` (the MuseScore project's official download host), downloaded 2026-11-25 |
| SHA-256 (sf3) | `5b85b6c2c61d10b2b91cddd41efcce7b25cd31c8271d511c73afafbef20b6fa3` |
| SHA-256 (License.md / Readme.md / Sample_Sources.csv) | `5ad8d737e13c7f01f5b9674872a82a92b4ba253603e8ed14b9db12293550b4b9` / `e4ee85d097cda49a7926ea73e59ea8b7bb90d6ad715f82d20c6bfddf5dcfeb4c` / `cbec757614fa47d2ba71a2f1276bf010918261d94987cfb678352e9755e9bdd4` |
| Licence | **MIT**, as stated in the bank's own license file ("MuseScore_General.sf2 is shared under the MIT license as described in COPYING, as was FluidR3Mono and FluidR3 before it") |
| Required | Keep the copyright notices and the MIT permission notice with all copies (the license file travels with the bank in the same folder). The licence file also says: "The acknowledgements and copyright notices above must be included in any derivative work." |
| Copyright holders named | FluidR3 (original version) by Frank Wen, Copyright (c) 2000-02, 2008; mono conversion (FluidR3Mono) by Michael Cowgill, Copyright (c) 2014-17; adaptation for MuseScore_General by S. Christian Collins, Copyright (c) 2018-19; Temple Blocks provided by Ethan Winer, Copyright (c) 2002; Drumline Cymbals provided by Michael Schorsch, Copyright (c) 2016; further sample credits per instrument in `MuseScore_General_Sample_Sources.csv` (for example the grand piano samples are "Public Domain (confirmed via AKAI rep.)", and some orchestral samples are CC0 or MIT) |
| Modifications by Musica-Lab | None. The file is used byte for byte as downloaded. |
| Redistribution check | The sample-sources file (224 lines) was searched for non-commercial, GPL, Creative Commons attribution or similar restrictions: none found. This is an automated search plus reading the licence, not legal advice. |
| Considered and NOT used | **GeneralUser GS 2.0.3** (S. Christian Collins): its own licence says the author "cannot be 100% sure where all of the samples originated", which fails Musica-Lab's rule not to bundle a bank with unclear redistribution rights. FluidR3_GM.sf2 (141 MB) was not needed. |

MIT permission notice (from the bank's COPYING; applies to the bank):

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Extra pianos (shipped inside the app, added 2026-11-28)

Both are official FreePats downloads under **Creative Commons CC0 1.0** (public domain dedication; the licence text ships as `soundfonts/pianos/CC0-1.0.txt` with each bank's readme). Downloaded 2026-11-28 from the addresses below and used unchanged (only the file name of the second one lost its space).

| App name | Source | Instrument and recording | File shipped (bytes, SHA-256) | Downloaded archive (SHA-256) |
|---|---|---|---|---|
| Warm Upright (Kawai) | Upright Piano KW 2022-02-21, https://freepats.zenvoid.org/Piano/UprightPianoKW/UprightPianoKW-SF2-20220221.7z (project page https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html) | Kawai upright in a living room, recorded January 2017 by Gonzalo and Roberto (Zoom H1); two velocity layers | `UprightPianoKW-20220221.sf2` (57,377,848; d9f5157720963671906727ca2e12b3293fd822c831bb0de477dd1c5f3ad37108) | 17c084c6e4205233dc49b34e4bc44a9b2d7c7a2c02b04729ecda77079b07c826 |
| Historic Player Piano (Francis Bacon) | Piano FB (small) 2020-04-01, https://github.com/freepats/old-piano-FB/releases/download/2020-04-01/PianoFB-small-SF2-20200401.7z | Francis Bacon player piano (honky-tonk character), recorded by Piotr Barcz (Zoom H1n); one velocity layer; the instrument's year is not documented | `PianoFB-small-20200401.sf2` (13,537,230; d67fb5bae04e13a6649e45c476ef3eb28cd475da336940b0a8874837f29d6426) | e904474b1eb44088e3f508b65b9c387baa72cb58f7734f1495eab4c348cc89ce |

Considered and NOT included: Salamander Grand (CC BY 3.0, 296 MiB packed: too large to bundle); YDP Grand (CC BY 3.0 for the derivative, upstream recording terms not stated); Splendid Grand Piano ("public domain by AKAI" claim without a licence file or source document); University of Iowa piano (no redistribution licence stated). No clearly licensed recording of a documented early-1900s upright or grand was found.

## Music symbols in the sheet music (added 2026-11-28)

Score symbols are outlines from **Bravura** (SIL Open Font License 1.1). Copyright (c) 2015, Steinberg Media Technologies GmbH (http://www.steinberg.net/), with Reserved Font Name "Bravura". Source https://github.com/steinbergmedia/bravura, commit 37b194378b710cc40e406ab6c4b07608bb9548ae, `redist/otf/Bravura.otf` (889,228 bytes, SHA-256 cdf0f893ee1fdb64b7f6713d71ee0dcfc349c0ac01429a8e451b01a9e79f5f3b). Only 42 glyph outlines are included (`packages/core/src/glyphs.ts`, generated by `tools/notation/extract-glyphs.py`); the subset is not named Bravura and the font file is not shipped. Exported PDF pages draw these outlines as vector paths; text uses the PDF standard fonts. Licence text: `licenses/Bravura-OFL.txt`.

## Synthesizer engine (bundled in the web and desktop builds)

| Package | Version | Licence | Notes |
|---|---|---|---|
| spessasynth_core | 4.4.12 | Apache-2.0 | SoundFont 2/3 synthesizer by spessasus; used for all sampled instruments, offline and in the worker. The engine's licence does not cover the sample bank; the bank is licensed separately (above). |
| stb-vorbis | 0.0.8 | Apache-2.0 | Ogg Vorbis decoder (WebAssembly) used by spessasynth_core for SF3 samples. Needs `'wasm-unsafe-eval'` in the desktop app's CSP. |
| fflate | 0.8.3 | MIT | Dependency of spessasynth_core. |

## Other runtime libraries

| Package | Version | Licence |
|---|---|---|
| three (Three.js) | 0.187.0 | MIT |
| react, react-dom | 19.3.1 | MIT |
| Tauri 2 (desktop shell, Rust crates `tauri`, `serde`, `serde_json`) | 2.x | Apache-2.0 OR MIT |
| `windows-sys` (Rust bindings to Windows APIs, used for "Show in folder") | 0.61 | MIT OR Apache-2.0 |

## Development tools (not shipped)

| Tool | Version | Licence |
|---|---|---|
| TypeScript | 5.9.3 | Apache-2.0 |
| Vitest | 2.1.9 | MIT |
| @tauri-apps/cli | 2.12.6 | Apache-2.0 OR MIT |
| @napi-rs/canvas (Skia) | 1.2.0 | MIT (used only by Node-side test and validation tooling) |
| Vite, @vitejs/plugin-react | see `package-lock.json` | MIT |

## FFmpeg (desktop video export)

Video export runs the user's own local `ffmpeg` (a development build found on PATH). FFmpeg is **not bundled** with Musica-Lab. The development build used here is a GPL build (Gyan.FFmpeg Essentials 9.0.2); a decision on how to ship or require FFmpeg for end users (bundling a LGPL build, or asking users to install it) is still open and is recorded in `MASTER_DEVELOPMENT.md`.

## User-supplied sound banks

Musica-Lab Desktop can import a user's own `.sf2`/`.sf3` files (implemented 2026-11-25; details in `INSTRUMENT_LIBRARY.md`, "Custom SoundFonts"). The web edition cannot. An imported bank is copied into the user's own app-data folder, stays on that machine, and is never uploaded, bundled or redistributed by Musica-Lab; its licence is the user's responsibility and is not covered by this file. *(Corrected 2026-12-04: this section previously said the import was "not implemented".)*
