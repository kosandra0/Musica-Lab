# Recording validation

What was tested, how, and what the numbers were. Nothing here claims a physical keyboard was tested: **no physical MIDI keyboard was available.** The Electro FM ST50 was not connected to this PC during any test (Windows lists only hubs and a webcam under USB, and the app's Web MIDI input list contains only virtual ports). Manual verification with the real keyboard is still required.

## What the recorder keeps (code: `apps/web/src/midiInput.ts`, `state/recorder.ts`)

Note on, note off (a note-on with velocity 0 is a note off), velocity, channel, every control change (sustain CC64, modulation CC1, expression CC11 and all others), pitch bend (14 bit), program change, channel pressure and polyphonic pressure. Each message becomes a tick at the recording tempo (tick = exact time rounded to the nearest tick: 1 tick is 1.04 ms at 480 PPQ and 120 BPM). There is no quantization, no artificial delay, no note correction; message order is kept; quantization exists only as a separate, optional editing command. A recording never overwrites anything: earlier content is kept as a take.

## 1. Scripted performance through the recording code (automated, Node)

`apps/web/tests/recording-accuracy.test.ts` (7 tests, pass): a script with melody notes, a chord (three notes within 3 ms, released at different times), overlapping notes on the same pitch, a 12 ms staccato note, a fast 16-note run, sustain pedal down/half/up, modulation, pitch bend (centre, max, min, centre), program change, channel and polyphonic pressure, and a second channel is turned into raw MIDI messages with exact timestamps and compared event by event: every message captured once and in order; every tick equals the exact time rounded to a tick (0 ticks of error); note numbers, velocities, channels exact; FIFO pairing keeps overlapping same-pitch notes separate and durations exact; the take survives a `.mid` write and re-parse unchanged; the result does not depend on the clock origin (a take two hours later on the clock is identical).

## 2. The real Windows MIDI path (virtual device, real Web MIDI)

`p1-device.mjs` (scratch tool; the loopMIDI port "Music Lab" already installed on this PC, which had to be started again after the reboot): a PowerShell sender writes a 30-message performance to that port through winmm with a 1 ms spin-wait and logs the **actual** send times; the real desktop app (WebView2) receives it through its real **Connect MIDI** button and records it; the autosaved `.mlab` is compared with the log.

Results (4 runs on the final build, plus the earlier ones):
- Enumeration: the app saw all four Windows MIDI inputs (`Piano Logger`, `Music Lab`, `Chrome`, `Roblox`), each `connected`; the ST50 is not among them (not connected).
- All 11 note-ons captured, pitches/channels matched, **velocities exact**, overlapping and chord notes correct, **all 8 non-note events captured** (CC64 down and up, CC1, pitch bend 16383 and 8192 exact, program change, channel pressure, polyphonic pressure).
- Timing against the sender's real send times (first message = time zero): note start error worst case 2.8 ms (first run), 1.4 ms, 7.2 ms, 9.0 ms and 14.2 ms in other runs; durations 1.7 to 14.5 ms. The browser's own event timestamps deviate from the real send times by about the same amount in each run (1.7 ms, 7.6 ms, 15.0 ms worst case), while the app adds only the 1 ms tick rounding and the in-page dispatch delay is small (mean 0.4 to 6 ms; one 106 ms hiccup that did not change the timestamps). So the **spread is timestamp jitter of the Windows MIDI stack and the loopback driver on this loaded 2-core PC**, not an offset or a recorder error. The sender itself also jittered (6 to 30 ms worst send error versus plan, which is why actual send times were used). Whether a real USB keyboard shows the same jitter is unknown.
- No offset was added anywhere to make a test pass.

## 3. Count-in, countdown and the audio-clock offset

With a count-in, time zero must be when the player **hears** the last click. The first version mapped the audio clock to the MIDI clock with `AudioContext.currentTime`, and takes landed 59 ms (38 ticks) late. Measured in the desktop window: base latency 10 ms, reported output latency 40 to 48 ms, and `currentTime` minus the output timestamp 53 to 56 ms, i.e. the audio the speaker is playing lags `currentTime` by that much. The fix maps with `getOutputTimestamp()` (which includes it): recorded ticks then match the expected grid exactly (768, 1728 for the test notes, durations 480 and 192). This corrects the **output-latency** of the click only; MIDI capture timestamps are unaffected, and input device latency (the keyboard's own) cannot be measured from software.

## 4. Replay, save, reopen

49 of 49 checks (real desktop window; one more check added later, 49 of 50 at the last full run before a one-line script navigation fix): recorded take replaces nothing (the previous content is kept as a take), loads back, saves to `.mlab`, reopens identically (open then save reproduces the file exactly except `savedAt`), autosave appears after a pause and is recovered after the process is killed (9 of 9 checks), metronome clicks exactly one beat apart on the audio clock with the first beat accented, countdown 3-2-1, count-in 4 clicks. File dialogs were replaced by in-page stand-ins (native dialogs cannot be driven), so the real native Save/Open dialogs are not tested.

## 5. Same recording in both visualizers and both exporters

A recording is stored once (one timeline: notes, controllers, tempo). 2D and 3D read the same prepared scene, and both exporters render audio from the same `renderComposition`. Verified with decoded exports of fixtures (see `AUDIO_VIDEO_SYNC_VALIDATION.md`). Playing a *physical* performance through both modes has not been done.

## Remaining manual checks (need the real keyboard)

Connect the Electro FM ST50 in Chrome/Edge or the desktop app, record 30 seconds with chords, sustain and pitch bend, compare the take with what was played, and listen to the playback with the metronome on.

## 2026-11-25 additions (second session)

### Scripted performance recorded in the real desktop app (`p6-record-instrument.mjs`, 17 of 17 checks)
A scripted MIDI input (fake keyboard through the real Connect MIDI path, real mouse clicks on Record/Stop) played: a pedal down at the very start, two overlapping melody notes, modulation and pitch bend, a three-note chord with different velocities and release times, the same pitch struck twice while held (re-strike), pedal up and a channel volume change. The recorded take (project tempo 96 BPM = 0.768 ticks per ms):
- 7 notes for 7 note-on/off pairs, **velocities exact** (100, 70, 90, 80, 110, 101, 55);
- **starts and durations within 1.5 ticks (2 ms) of the exact value** (every note: 76.8 / 460.8 / 1152 / 1152 / 1152 / 1996.8 / 2150.4 ticks expected, 77 / 461 / 1152 / 1152 / 1152 / 1997 / 2150 recorded);
- overlapping notes keep their own durations; the re-struck pitch is paired **first-on with first-off** (400 ms and 500 ms), which is also the rule when two notes of one pitch overlap;
- controllers kept with exact tick and value: CC64 127 at tick 0 and 0 at 2688 (script 3500 ms), CC1 = 64 at 230 (300 ms), CC7 = 90 at 2765 (3600 ms), pitch bend value 10240 (script data 0x00 0x50) at 384 (500 ms);
- **playback of the take uses the selected instrument**: with Violin the played buffer has peak 0.83 and spectral centroid 2433 Hz (energy 7 / 32 / 32 / 29 percent in the bands below 400 Hz, 400-1200, 1200-3000, above 3000), after switching the project instrument to the Grand Piano the same take plays with peak 0.35, centroid 932 Hz (29 / 44 / 21 / 5 percent);
- the project saved through the **native Save As dialog**, reopened through the **native Open dialog after an application restart**: instrument (Violin), notes and take intact.

### 30-minute recording (`apps/web/tests/recording-long.test.ts`, 5 tests pass)
A 30-minute scripted performance (5,837 notes in 450 bars: melody, chords, same-pitch re-strikes on another channel, pedal cycles, CC1 streams, pitch bends) through `buildTake`: every note-on paired (count equal), every velocity equal, **every note start and end on the exact tick of its message from the first minute to the last (worst error 0 ticks, first and last minute 0)**, every CC and pitch-bend kept, take length equals the performance, a `.mid` write/parse round trip keeps all counts. This is the recorder code with exact timestamps; it does not include the physical device or the Windows MIDI stack (see section 2 for the jitter of that path).

### Native file dialogs (desktop)
Project Save As / Save / Open and MIDI import now use the normal Windows file dialogs (a user report: the web view's own picker showed a Chromium "Can't open this file: http://tauri.localhost can't open files in this folder because it contains system files" message for files under AppData and looked like a browser window). Verified with the real dialogs: Save As writes the file (valid .mlab, notes and instrument inside), Save rewrites the same file without a dialog, Open reloads it, a broken .mlab is refused with a message and the open project is unchanged, MIDI import from a file in `AppData\Local\Temp` works (7 notes from `scale.mid`). The page never sees paths: the native side returns a token for a file the user picked and reads or writes only that file (write via a temporary file and rename). The web edition keeps the browser's file pickers.

## Manual checklist for the Electro FM ST50 (physical hardware NOT tested)
1. Connect the keyboard by USB before starting Musica-Lab; in Studio press Connect MIDI and confirm the keyboard's name is listed. Note which Windows device name it has.
2. Select an instrument (Grand Piano, Violin, Church Organ). Press keys: you should hear that instrument at once; judge latency by ear (target: no perceptible delay). If there is a delay, tell me the size and whether the Windows audio device is Bluetooth, USB or built-in.
3. Play single notes at soft, medium and hard strength: the Studio piano roll bars should differ in brightness/width (velocity), the status line shows the note and velocity.
4. Hold the sustain pedal while playing: live sound should ring; recorded CC64 events appear in the take; play back and check the pedal.
5. Move the pitch wheel and modulation wheel (if any): live pitch bends; take keeps them.
6. Record 30 seconds with a count-in of 1 bar: chords, a repeated note, a fast run. Stop. Play it back with the metronome on and off: the notes should sit on the beat you played them on; open Takes to confirm the previous content was kept.
7. Save the project, close Musica-Lab, reopen it: the take and the instrument must be unchanged.
8. Export a 2D and a 3D video (360p is enough): the audio must sound like the chosen instrument and the key presses must line up with the sound.
9. Anything that looks or sounds wrong: write down the time in the piece and what you played; do not trust the recording's timing numbers until this checklist is done.
