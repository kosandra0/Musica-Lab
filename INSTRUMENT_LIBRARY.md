# Instrument library

The built-in instrument library is the **MuseScore_General 0.2.0** SoundFont (MIT licence, see `THIRD_PARTY_NOTICES.md`) played by the **SpessaSynth** engine. It is bundled with both editions (web and desktop), cached on the device after first use, and never downloaded at start-up.

## What is in it (measured, not assumed)

- Presets in the bank: 309, of which 37 are drum kits (the percussion channel plays the bank's GM drum kit) and 272 are melodic instruments.
- Of the 272 melodic presets: **180 are different presets** (128 General MIDI + 29 variation-bank presets + 21 string-section presets + 2 more) and 92 are "Expr." variants (the same sound with dynamics on CC2, which the renderer drives from the note velocity).
- **Verified playable: 271 of 272** (179 of 180 different presets). Failure: Hawaiian Guitar (sf-8-0-26): hard clipping.
- Acoustically different sounds: **about 150-158 of the 180 different presets**. Measured by comparing a 32-band spectrum of the same middle C: the string-section presets (Violins/Violas/Celli/Basses x Tremolo/Pizzicato/Fast/Slow, 20 entries) are the same recordings as the "Strings ..." presets with a different key range, and Violin = Fiddle (distance 0.03). So the honest number of **distinct timbres is roughly 150 to 160**, and the number of presets listed is 180 (272 with the expressive variants).
- Verified playable per category (all 272 melodic presets): Piano: 14; Percussion and mallets: 21; Organ: 24; Guitars and basses: 24; Strings: 61; Voices: 6; Brass: 22; Winds: 32; Synthesizers and pads: 48; World: 11; Effects: 8.
- **Counting note (2026-12-04, v2.0.0):** the numbers above are for the built-in bank alone (MuseScore_General: 309 presets, 37 drum kits, 272 melodic, 180 different). The later "274 of 274 playable" result (2026-11-28 regression) counts every melodic instrument the app lists: the 272 built-in melodic presets plus the 2 bundled extra pianos (Warm Upright, Historic Player Piano) = 274 entries, 182 different presets. The same session fixed the Hawaiian Guitar clipping (start volume CC7 60), so 271 of 272 above became 272 of 272. User-imported SoundFonts are not included in either count.
- Average time to render the test phrase (about 13 s of audio, three renders per instrument): 539 ms.

### How each instrument was tested

`packages/instruments/tests/library.validate.test.ts` (run with `INSTRUMENT_VALIDATE=1`) renders, for every preset, one phrase with a middle C, a low C (C2), a high C (C6), a C-major chord, soft (velocity 25) and loud (125) notes, a very short staccato note, and a pedal test, then measures: audible level of the middle note (RMS > 0.003), pitch (autocorrelation, within 150 cents of a C, for pitched sounds), clipping, response to velocity (loud/soft ratio above 1.05), release decay, pedal ring-through, chord level, silence at C2 and C6, and renders it again with and without the sustain pedal. Results per instrument are written to `packages/instruments/tests/output/library-report.json`.
Findings that are NOT failures but worth knowing: 1 preset(s) are silent at C2 and 3 at C6 (instruments whose real range does not reach there); effects and noise-like presets are not pitch-tested.

## Extra sampled pianos (added 2026-11-28)

Two further banks (FreePats, CC0 1.0; provenance in `THIRD_PARTY_NOTICES.md`) are bundled in both editions and loaded only when used:

| Name | id | Samples | What was measured (`tests/bundled-pianos.test.ts`) |
|---|---|---|---|
| Warm Upright (Kawai) | sf-56-0-0 | 132 samples, 2 velocity layers | sounds from C1 to A7; A2/A3/A4 within -5 cents; soft/loud level 0.013 / 0.188; pedal rings; repeatable |
| Historic Player Piano (Francis Bacon) | sf-57-0-0 | 23 samples, 1 velocity layer | sounds from C1 to A7; A2/A3/A4 +15/+8/+11 cents (its own tuning); soft/loud 0.007 / 0.117 (volume only, no change of tone) |

The bank's **Mellow Grand Piano** (sf-8-0-0) already existed and is now tagged and described; on a normal phrase it measured darker than the Grand Piano (brightness 0.0066 against 0.0082) although a single very loud note is about equally bright. A designed "felt-style" variation of the upright was tried and removed: it measured almost identical to its source (waveform correlation 0.990). Requested names without a licensed, genuinely different recording (felt piano, documented 1900s uprights and salon grands, intimate or romantic grands) were **not** invented from renamed presets. Piano category filters in the app: Grand, Upright, Vintage, Mellow, Warm, Soft, Intimate, Romantic, Classical, Concert, Bright, Electric.

**Hawaiian Guitar** (sf-8-0-26) no longer clips: the preset is far louder than the rest of the bank and now starts at channel volume 60 (volume changes written in a MIDI file still apply).

## Your requested list versus this bank

Exact = the same instrument is in the bank. Closest = the nearest real preset, but its name differs (it is NOT claimed to be the requested instrument). Not available = no counterpart exists in this bank; no preset was invented or relabelled.

Totals: **56 available, 34 closest matches, 12 not in this bank** (of 102 requested names).

### PIANO

| Requested | Status | Library preset (measured) |
|---|---|---|
| Concert Grand Piano | closest match (different name) | Grand Piano (bank 0, program 0; verified playable) |
| Grand Piano | available | Grand Piano (bank 0, program 0; verified playable) |
| Mellow Grand Piano | available | Mellow Grand Piano (bank 8, program 0; verified playable) |
| Bright Grand Piano | available | Bright Grand Piano (bank 0, program 1; verified playable) |
| Soft Grand Piano | **not in this bank** | — |
| Upright Piano | **not in this bank** | — |
| Studio Piano | **not in this bank** | — |
| Felt Piano | **not in this bank** | — |
| Mellow Piano | closest match (different name) | Mellow Grand Piano (bank 8, program 0; verified playable) |
| Warm Piano | **not in this bank** | — |
| Bright Piano | closest match (different name) | Bright Grand Piano (bank 0, program 1; verified playable) |
| Honky-Tonk Piano | available | Honky-Tonk Piano (bank 0, program 3; verified playable) |
| Electric Piano | closest match (different name) | Tine Electric Piano (bank 0, program 4; verified playable) |
| Rhodes Piano | closest match (different name) | Tine Electric Piano (bank 0, program 4; verified playable) |
| Wurlitzer Piano | **not in this bank** | — |
| Clavinet | available | Clavinet (bank 0, program 7; verified playable) |
| Harpsichord | available | Harpsichord (bank 0, program 6; verified playable) |
| Celesta | available | Celesta (bank 0, program 8; verified playable) |
| Music Box | available | Music Box (bank 0, program 10; verified playable) |

### ORGAN

| Requested | Status | Library preset (measured) |
|---|---|---|
| Church Organ | available | Church Organ (bank 0, program 19; verified playable) |
| Pipe Organ | closest match (different name) | Church Organ (bank 0, program 19; verified playable) |
| Cathedral Organ | closest match (different name) | Church Organ 2 (bank 8, program 19; verified playable) |
| Hammond Organ | closest match (different name) | Drawbar Organ (bank 0, program 16; verified playable) |
| Drawbar Organ | available | Drawbar Organ (bank 0, program 16; verified playable) |
| Jazz Organ | closest match (different name) | Percussive Organ (bank 0, program 17; verified playable) |
| Rock Organ | available | Rock Organ (bank 0, program 18; verified playable) |
| Reed Organ | available | Reed Organ (bank 0, program 20; verified playable) |
| Accordion | available | Accordion (bank 0, program 21; verified playable) |
| Harmonica | available | Harmonica (bank 0, program 22; verified playable) |

### STRINGS

| Requested | Status | Library preset (measured) |
|---|---|---|
| Solo Violin | closest match (different name) | Violin (bank 0, program 40; verified playable) |
| Concert Violin | closest match (different name) | Violin (bank 0, program 40; verified playable) |
| Soft Violin | closest match (different name) | Slow Violin (bank 8, program 40; verified playable) |
| Warm Violin | **not in this bank** | — |
| Violin Ensemble | closest match (different name) | Violins Fast (bank 20, program 48; verified playable) |
| Viola | available | Viola (bank 0, program 41; verified playable) |
| Solo Cello | closest match (different name) | Cello (bank 0, program 42; verified playable) |
| Warm Cello | **not in this bank** | — |
| Cello Ensemble | closest match (different name) | Celli Fast (bank 40, program 48; verified playable) |
| Double Bass | closest match (different name) | Contrabass (bank 0, program 43; verified playable) |
| Contrabass | available | Contrabass (bank 0, program 43; verified playable) |
| Pizzicato Strings | available | Strings Pizzicato (bank 0, program 45; verified playable) |
| Tremolo Strings | available | Strings Tremolo (bank 0, program 44; verified playable) |
| String Ensemble | closest match (different name) | Strings Fast (bank 0, program 48; verified playable) |
| Slow Strings | available | Strings Slow (bank 0, program 49; verified playable) |
| Symphonic Strings | **not in this bank** | — |
| Legato Strings | closest match (different name) | Strings Slow (bank 0, program 49; verified playable) |

### GUITARS

| Requested | Status | Library preset (measured) |
|---|---|---|
| Classical Guitar | closest match (different name) | Nylon String Guitar (bank 0, program 24; verified playable) |
| Nylon Guitar | available | Nylon String Guitar (bank 0, program 24; verified playable) |
| Steel Guitar | available | Steel String Guitar (bank 0, program 25; verified playable) |
| Acoustic Guitar | closest match (different name) | Steel String Guitar (bank 0, program 25; verified playable) |
| Clean Electric Guitar | available | Clean Guitar (bank 0, program 27; verified playable) |
| Jazz Guitar | available | Jazz Guitar (bank 0, program 26; verified playable) |
| Muted Guitar | available | Palm Muted Guitar (bank 0, program 28; verified playable) |
| Overdriven Guitar | available | Overdrive Guitar (bank 0, program 29; verified playable) |
| Distortion Guitar | available | Distortion Guitar (bank 0, program 30; verified playable) |
| Acoustic Bass | available | Acoustic Bass (bank 0, program 32; verified playable) |
| Electric Bass | closest match (different name) | Fingered Bass (bank 0, program 33; verified playable) |
| Fingered Bass | available | Fingered Bass (bank 0, program 33; verified playable) |
| Picked Bass | available | Picked Bass (bank 0, program 34; verified playable) |
| Fretless Bass | available | Fretless Bass (bank 0, program 35; verified playable) |
| Synth Bass | closest match (different name) | Synth Bass 1 (bank 0, program 38; verified playable) |

### WINDS

| Requested | Status | Library preset (measured) |
|---|---|---|
| Flute | available | Flute (bank 0, program 73; verified playable) |
| Piccolo | available | Piccolo (bank 0, program 72; verified playable) |
| Recorder | available | Recorder (bank 0, program 74; verified playable) |
| Pan Flute | available | Pan Flute (bank 0, program 75; verified playable) |
| Oboe | available | Oboe (bank 0, program 68; verified playable) |
| English Horn | available | English Horn (bank 0, program 69; verified playable) |
| Clarinet | available | Clarinet (bank 0, program 71; verified playable) |
| Bass Clarinet | **not in this bank** | — |
| Bassoon | available | Bassoon (bank 0, program 70; verified playable) |
| Soprano Saxophone | available | Soprano Sax (bank 0, program 64; verified playable) |
| Alto Saxophone | available | Alto Sax (bank 0, program 65; verified playable) |
| Tenor Saxophone | available | Tenor Sax (bank 0, program 66; verified playable) |
| Baritone Saxophone | available | Baritone Sax (bank 0, program 67; verified playable) |

### BRASS

| Requested | Status | Library preset (measured) |
|---|---|---|
| Trumpet | available | Trumpet (bank 0, program 56; verified playable) |
| Soft Trumpet | **not in this bank** | — |
| Trombone | available | Trombone (bank 0, program 57; verified playable) |
| French Horn | available | French Horns (bank 0, program 60; verified playable) |
| Tuba | available | Tuba (bank 0, program 58; verified playable) |
| Muted Trumpet | available | Harmon Mute Trumpet (bank 0, program 59; verified playable) |
| Brass Ensemble | available | Brass Section (bank 0, program 61; verified playable) |
| Synth Brass | closest match (different name) | Synth Brass 1 (bank 0, program 62; verified playable) |

### SYNTHESIZERS AND PADS

| Requested | Status | Library preset (measured) |
|---|---|---|
| Warm Pad | available | Warm Pad (bank 0, program 89; verified playable) |
| Ambient Pad | closest match (different name) | Atmosphere (bank 0, program 99; verified playable) |
| Choir Pad | closest match (different name) | Choir Aahs (bank 0, program 52; verified playable) |
| Glass Pad | closest match (different name) | Bowed Glass (bank 0, program 92; verified playable) |
| Soft Synth | closest match (different name) | Halo Pad (bank 0, program 94; verified playable) |
| Analog Synth | closest match (different name) | Saw Lead (bank 0, program 81; verified playable) |
| Digital Synth | closest match (different name) | Square Lead (bank 0, program 80; verified playable) |
| Atmospheric Synth | available | Atmosphere (bank 0, program 99; verified playable) |
| Lead Synth | closest match (different name) | Saw Lead (bank 0, program 81; verified playable) |
| Retro Synth | closest match (different name) | Polysynth (bank 0, program 90; verified playable) |
| Pluck Synth | closest match (different name) | Calliope Lead (bank 0, program 82; verified playable) |
| Bell Synth | closest match (different name) | Crystal (bank 0, program 98; verified playable) |

### PERCUSSION AND MALLET

| Requested | Status | Library preset (measured) |
|---|---|---|
| Marimba | available | Marimba (bank 0, program 12; verified playable) |
| Xylophone | available | Xylophone (bank 0, program 13; verified playable) |
| Vibraphone | available | Vibraphone (bank 0, program 11; verified playable) |
| Glockenspiel | available | Glockenspiel (bank 0, program 9; verified playable) |
| Tubular Bells | available | Tubular Bells (bank 0, program 14; verified playable) |
| Timpani | available | Timpani (bank 0, program 47; verified playable) |
| Concert Percussion | **not in this bank** | — |
| Orchestral Percussion | closest match (different name) | Orchestra Hit (bank 0, program 55; verified playable) |


## Custom SoundFonts (desktop only)

Musica-Lab Desktop can import your own `.sf2`/`.sf3` files (Instruments workspace, "Custom SoundFonts"). The web edition does not offer it (no file access to your disk, nothing to load them from).

- **Native file picker** (Windows Open dialog), then checks in this order: extension, size (at least 1 KB, at most 600 MB: the whole bank is held in memory while it is parsed), RIFF "sfbk" header (a DLS bank is refused with its own message), RIFF length against the real file length (a truncated download is refused), free disk space. Then the bank is parsed in the instrument worker and **play-tested** (middle C on up to 40 instruments spread over the bank): a bank whose instruments are all silent is refused, and instruments that are silent are listed as a warning. Malformed files are never loaded silently; the message says why.
- **Safe file management:** your original file is never changed or moved. A private copy goes to `%APPDATA%\app.musicalab.desktop\soundfonts\<id>.sf2|sf3` (streamed in 4 MB pieces through a `.partial` file), metadata to `library.json` (written atomically; a damaged library file is kept aside, never overwritten). The page never handles paths: ids are 16 hex digits, reads are in 8 MB pieces. Removing a bank deletes only its own copy and entry. Updating or reinstalling the application does not touch this folder; the installer's uninstaller keeps application data unless the user chooses to delete it (not tested with a real uninstall).
- **Library:** name, size, import date, original file name, preset list, melodic/drum counts; a missing or changed library file is flagged "File missing"/"File changed" and its instruments are unavailable (a project that uses one reports it and plays with the basic voice until you choose another instrument). Up to 7 banks.
- **Use:** every melodic preset (bank 0 to 7, no LSB) is listed, can be previewed and chosen for the project or a channel, and works for playback, live monitoring and both exports through the same engine. Bank numbers of imported presets are shifted by 64, 72 ... 112 so they never collide with the built-in bank. Drum kits of imported banks are listed in the count but not offered (channel 10 keeps the built-in kit). Presets with a bank number above 7 are skipped and reported.
- Banks are loaded into the worker only when a render or the live synthesizer needs them, and again after the worker is recycled.
- **Verified on this PC (real window, real native dialog, synthetic test banks I generated with the engine's writer, no third-party audio):** import of a valid bank, refusal of truncated / not-a-SoundFont / DLS / tiny / wrong-extension files, cancel, preview, selection, live keyboard sound from imported presets (peak 0.20 and 0.25, centroids 287 and 480 Hz), persistence across restart, missing-file detection and recovery, removal (original untouched), a 151 MB bank imported in 9 to 11 s, a 650 MB file refused. Not verified: banks from real-world SoundFont collections, banks above 150 MB in playback, DLS/SFZ (unsupported).

## Instruments NOT in the bank, and what could close the gap

(2026-11-25 research, Phase 3.) Upright, Studio, Felt, Warm and Soft piano voicings, Wurlitzer, Warm Violin/Cello, Symphonic Strings, Bass Clarinet, Soft Trumpet, Concert/Orchestral percussion sets. **None of them exists as a differently named preset in MuseScore_General, and none was added.** A search for legally redistributable replacements found: FreePats (a CC0 acoustic piano page that names a Kawai upright as its source; the exact file, instrument and licence text still have to be checked before it can be bundled), a GitHub "Indigo Upright" with no stated licence, a community "public domain" upright whose claim cannot be verified, and several free felt pianos that are Kontakt / Decent Sampler formats with unclear terms. Nothing met the bar "clearly licensed, redistributable, SoundFont/SFZ" for bundling in this session, so these names stay unavailable rather than being faked by relabelling a grand piano. You can import any such bank yourself in the desktop app (above); the licence then is between you and its author. Bundling a second bank (for example the FreePats upright after verifying its licence and sample provenance) needs your decision.

## How it is used

- One instrument per project plus optional per-channel overrides (Studio inspector, Instruments workspace), stored in the `.mlab` project (`editing.defaultInstrument`, `tracks[].instrument`). "Automatic" follows the instrument changes (program changes) written in a MIDI file; channel 10 plays the drum kit.
- The same `renderComposition` code produces live playback and the audio of both video exports (2D and 3D); it keeps program changes, velocity, sustain (CC64), pitch bend, modulation and pressure, and uses the same length rule as the basic renderer so audio and video durations stay equal. The basic voice stays available as an offline fallback.
- Memory: decoded samples are released once more than 128 MB are held; a fresh synthesizer per render (bit-identical output), and the worker is recycled every 6 renders (the synth library keeps about 7 MB per render).
- **Live keyboard monitoring (2026-11-25): implemented.** Keys played on a connected MIDI keyboard sound through the selected instrument's real samples: a persistent real-time synthesizer (`LiveSynth`, `packages/instruments/src/engine.ts`) runs inside the same instrument worker on the SAME bank object (no second copy of the samples), with the same channel setup, master gain and soft limiter as playback and export; 128-frame blocks go over a MessagePort straight to an AudioWorklet (`public/live-worklet.js`). Note on/off, velocity, sustain and all other CCs, pitch bend, channel pressure and (in Automatic mode) program changes are forwarded. The basic tone is used only for the basic voice. Measured in real Edge with a scripted MIDI input: Grand Piano, Violin, Cello, Church Organ and Nylon Guitar are all audible (peak 0.25 to 0.36) with different spectra (centroids 862, 2216, 1635, 1884 and 1836 Hz); key press to first audio inside the page 73 to 151 ms (measured with a 60 ms polling step, before the sound device's own latency). Not measured: end-to-end latency to the speakers with a real keyboard.
- **Custom SoundFont import (desktop only, 2026-11-25): implemented.** Details in "Custom SoundFonts" below.

## Known limits

- **Keys outside an instrument's samples (2026-12-04, v2.0.0):** a bank has samples only for part of the 128 keys (Grand Piano and Mellow Grand: keys 12-108; Warm Upright (Kawai): 21-108; Flute: all 128). Since v2.0.0 every other key is played from the nearest sampled key 1-3 octaves towards the middle, tuned back to its true pitch, in live playing, Studio playback and both video exports alike (same code, `packages/instruments/src/range.ts`). The recorded MIDI notes are never changed. Measured: on those four instruments every key 0-127 sounds in the right octave (`packages/instruments/tests/offline-range.test.ts`). A key with no sample within 3 octaves stays silent; `SoundfontEngine.sampledKeys()` reports coverage. Very high fallback keys (2-3 octaves up) can sound brighter or slightly aliased because the sample is played much faster.

- The first playback of a project downloads/loads the 38 MB bank (about 4-7 s here) and renders the whole piece (about 40 times faster than real time on the Pentium G3240); later plays reuse the render until notes, tempo or instruments change. A 20-minute piece renders in about 30 s.
- Live monitoring needs the sampled bank loaded (about 38 MB, loaded on first use); until it is ready the basic tone is heard. Live latency on a Pentium G3240 is not measured with a physical keyboard.
- Expressive variants use one dynamics value per note (CC2 = velocity).
