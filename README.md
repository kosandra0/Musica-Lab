# Musica-Lab

<p align="center">
  <img src="apps/web/public/icons/icon-512.png" width="160" alt="Musica-Lab logo">
</p>

<p align="center">
  <a href="https://kosandra0.github.io/Musica-Lab/"><b>Open the web edition</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/kosandra0/Musica-Lab/releases/latest"><b>Download the Windows app</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/kosandra0/Musica-Lab/releases">All releases</a>
</p>

Musica-Lab is a piano MIDI editor, recorder and visualizer. Record or import a performance, edit it, add sound and effects, and render it as a falling-notes video in 2D or 3D. It runs as a web page and as a Windows desktop app. Everything stays on your computer: there are no accounts, no cloud storage, no telemetry and no uploads.

## Features

- **Live playing:** your MIDI keyboard sounds at once with the sampled instruments; the synthesizer runs on the audio thread, samples are unpacked in the background, and every key from the lowest to the highest MIDI note sounds.
- **Recording and import:** record from a MIDI keyboard with accurate timing, metronome and takes, or import `.mid` files.
- **Studio editor:** piano-roll editing, quantize, transpose, velocity editing and **Even velocity** (brings all notes to one level, with undo), plus instant playback changes while the song plays.
- **Sound:** sampled and SoundFont instruments (import your own `.sf2`/`.sf3`), equaliser, reverb, other effects, pitch shift and volume.
- **App master volume:** Settings, Audio sets how loud Musica-Lab is on your computer (0 to 200 %, Mute, Reset). It never changes recordings, projects, MIDI files or exported videos. Optional **audio diagnostics** show voices, latency and background loading.
- **Sheet music:** sharper PDF score with voices and tuplets.
- **Visualizer:** 2D Classic and 3D Perspective falling-notes views with separate 2D and 3D theme sets (20 of the themes are new calm, minimal ones), sustain styles and hands display. The 3D view shows a modelled piano and two realistic, jointed hands that play the notes (made in Blender; on by default). You can choose the keyboard size (44, 61, 76, 88 or 102 keys, or your own range), the piano case, key finishes, note style and glow, lighting, camera angle, skin tone, sleeves and how the hands move.
- **Video export:** MP4 video (H.264 via FFmpeg) at 24, 30, 48, 60, 90 or 120 FPS, from 240p up to 4K UHD or a custom size. A 3D video uses exactly the look you set and does not start until the piano and hand models have loaded. A large preview shows the finished picture, including your name, song name and logo, before you render. The logo can be a picture (PNG, JPEG, WebP) or a **looping video** (MP4, WebM, MOV, MKV, AVI, GIF and more, under 10 MB).
- **My Files:** one list of your saved projects (`.mlab`), MIDI files and rendered 2D and 3D videos, filterable by today, yesterday, this week, this month or a custom date range.
- **Safe closing:** a warning in the app's own style if a video is rendering, a recording is running, or Studio or Visualizer changes are unsaved. Recovery backups restore your notes and your Studio, Sound and Visualizer settings.
- **Roomy workspace:** collapse the sidebar and hide or show the Studio inspector, with smooth sliding panels. **Show Folder** buttons open your save folders in File Explorer.
- **Update log:** the app's sidebar button **Update log** lists every build with its version and date.

## Download and install (Windows)

1. Go to the [latest release](https://github.com/kosandra0/Musica-Lab/releases/latest) (marked **Latest**).
2. Download one of these:
   - `Musica-Lab_2.2.0_x64-setup.exe`: the installer. It adds a Start menu entry and associates `.mlab` project files with Musica-Lab.
   - `musica-lab-desktop.exe`: the app itself, without an installer.
3. Run the file. Windows may show a SmartScreen warning for an app that is not yet widely downloaded; check the file against the SHA-256 checksum listed in the release notes before you run it.

Requires 64-bit Windows 10 or 11 and Microsoft Edge WebView2 (installed on most Windows 10/11 PCs). Video export needs [FFmpeg](https://ffmpeg.org/download.html) installed and on your PATH; it is not bundled.

## Web edition

The web edition runs in any modern browser at **https://kosandra0.github.io/Musica-Lab/**. It is built from this repository by GitHub Pages and uses only local files. Your projects are stored in the browser on your device, so use **Save Project** to keep a copy as a `.mlab` file.

## Build from source

Requirements: Node.js 24 or newer, npm, and (for the desktop app) Rust and the Tauri 2 prerequisites for Windows.

```bash
npm ci                 # install all workspace packages
npm run dev            # web edition at http://localhost:5173
npm run typecheck      # TypeScript check (core and web)
npm run build          # web edition into apps/web/dist
npx vitest run packages/core/tests apps/web/tests packages/visualizer/tests   # fast test groups used by CI
```

Desktop app (run inside `apps/desktop`):

```bash
CARGO_BUILD_JOBS=1 npx tauri build   # installer and exe under apps/desktop/src-tauri/target/release
```

The render tests (`packages/render`) are slow (several minutes) and run separately.

## Project layout

| Path | What it is |
| --- | --- |
| `apps/web` | The React web app (Studio, Visualizer, Sound, My Files, Update log) |
| `apps/desktop` | The Tauri 2 Windows app (Rust shell around the web app) |
| `packages/core` | MIDI parsing and writing, notes, timing, project format, velocity tools |
| `packages/instruments` | Sampled and SoundFont instruments and the streamed synthesizer |
| `packages/visualizer` | 2D and 3D falling-notes renderers and themes |
| `packages/render` | Offline video rendering and FFmpeg output |
| `apps/web/public/soundfonts` | Bundled SoundFonts (licences in each folder) |
| `apps/web/public/models/piano` | The 3D piano kit and rigged hands (glTF), exported from Blender |
| `assets/blender` | The Blender master file and a preview render of the piano and hands |
| `tools` | Helper scripts for export validation, instrument catalog, notation and the Blender piano build (`tools/blender/build_piano_assets.py`) |

## Known issues (version 2.2.0)

- The app cannot switch the audio output device by itself in the desktop edition (Windows only reveals device names to apps with microphone permission, which Musica-Lab does not ask for). Use **Choose in Windows (volume mixer)** in Settings.
- While playing live, most of the remaining delay is the audio output of Windows and your device (about 30 to 50 ms on the test PC). Bluetooth speakers and headphones add much more.
- Keys above C8 and below C0 sound in live playing, playback and exported videos by borrowing the nearest recorded key 1 to 3 octaves away. A key with no recording within 3 octaves stays silent, and the highest borrowed keys can sound a little brighter than a real piano.
- Right after connecting, the instrument's samples are unpacked in the background for about 10 seconds. Until then, the first press of a key can still be a little late.
- Rendering is slow on low-powered PCs: a 2 minute 48 second video took about 28 minutes to render on a 2-core test PC.
- On wider keyboards (102 keys or a custom range) notes below A0 and above C8 are drawn and played by the hands; their sound in exported videos has not yet been checked separately.
- The 3D hands are modelled, not scanned: knuckles can look slightly ridged when the fingers curl tightly.
- The installer has not been tested on a clean Windows installation or a separate Windows user account.
- The App master volume above 100 % uses a soft limiter; the in-app video player follows it only up to 100 %.
- Audio diagnostics cannot measure the time of each audio block inside the WebView2 audio thread; dropouts are shown only when the runtime reports them.
- A video logo has a transparent background only if the video format stores transparency (for example WebM with alpha, or GIF); an MP4 is drawn as a rectangle.
- In the web edition a video logo must be a format the browser can play (MP4 H.264 or WebM). The desktop app converts other formats with FFmpeg.

## Privacy

Musica-Lab does not send your music, projects or videos anywhere. The web edition and the desktop app work offline after they load. Project files, MIDI files and videos are saved only where you choose on your computer.

## Licence

No licence file has been added to this repository yet. Bundled third-party material (SoundFonts and other components) keeps its own licence; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and the licence files in `apps/web/public/soundfonts`.
