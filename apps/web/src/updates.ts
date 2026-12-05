/**
 * The update log shown in the app, newest first. Add an entry here with every build. Version numbers started with 1.0.0; the builds made
 * before it had no version number of their own.
 */
export interface Release { date: string; version: string; title: string; changes: string[] }
export const RELEASES: Release[] = [
  { date: '2026-12-05', version: '2.2.0', title: 'Realistic 3D piano and hands', changes: [
    'The 3D view now shows a modelled piano and two realistic, fully jointed hands that play the notes (on by default; you can turn them off).',
    'Choose the keyboard size (44, 61, 76, 88 or 102 keys, or your own range), the piano case, key finishes, note style, lighting, camera angle, skin tone and sleeves.',
    'Five new 3D themes and new camera views; Ultra rendering quality.',
    'Video export: 24, 48 and 120 FPS added, 4K and custom sizes; a 3D video uses exactly the look you set and will not start until the piano and hand models are loaded.',
  ] },
  { date: '2026-12-04', version: '2.1.0', title: 'Reliable Show in folder, diagnostics and safer projects', changes: [
    'Show in folder now asks Windows directly to open the folder and select the video, which is more reliable than before.',
    'Projects saved by earlier versions (1.0.0 to 2.0.1) were checked to open and save back without losing anything.',
    'Smoother 3D hands: less work for the computer on every frame.',
  ] },
  { date: '2026-12-04', version: '2.0.1', title: 'App volume and Show in folder', changes: [
    'Settings, Audio: a new App master volume (0 to 200 %, with Mute and Reset) sets how loud Musica-Lab sounds on this computer. It never changes your recordings, projects, MIDI files or exported videos.',
    'Fixed: Show in folder after rendering a video opened Documents when the folder name had spaces or a comma. It now opens the video\'s own folder with the video selected, and says so plainly if the file was moved or deleted.',
    'Settings, Audio: optional audio diagnostics (voices, early fades, out-of-range keys, background unpacking, latency).',
  ] },
  { date: '2026-12-04', version: '2.0.0', title: 'Every key sounds everywhere, steadier live sound', changes: [
    'Notes above C8 or below C0 (from transpose, octave shift or an imported file) now sound at their true pitch in Studio playback and in exported 2D and 3D videos too, not only when playing live. Your recorded notes are not changed.',
    'Fixed: a very high or very low key struck again while it was still sounding could keep ringing after you let go.',
    'Live playing: the sound no longer stops for a moment while a sample is being unpacked during a pause; this is now done only in the background.',
    'In the video picture, the SUSTAIN sign moves below your name or song title instead of covering it.',
    'In 3D Score + keyboard view, the 2D/3D buttons sit below the score so they no longer cover its first bars.',
  ] },
  { date: '2026-12-02', version: '1.1.2', title: 'Fast playing without cracks, every key sounds', changes: [
    'Playing fast with the pedal down and big chords no longer cracks or cuts notes off. Older notes now fade out smoothly to make room for new ones.',
    'Every sample of your instrument is now unpacked in the background after you connect. A key played for the first time no longer arrives late or stops the sound for a moment.',
    'Keys above C8 and below C0, from an octave shift or transpose on your keyboard, now sound at their true pitch instead of staying silent. This works with every instrument, including the bundled pianos.',
    'Striking a key again while it still rings (pedal down) now damps its previous sound, as on a real piano.',
  ] },
  { date: '2026-12-01', version: '1.1.1', title: 'Keys sound at once', changes: [
    'Playing a MIDI keyboard no longer has a long delay before the sound. The piano now plays directly on the audio thread, with nothing queued in front of the speakers.',
    'The delay no longer grows while you play.',
    'The middle of the keyboard is loaded before the piano reports ready, so first key presses are on time. A simple tone plays for a few seconds while the piano loads.',
  ] },
  { date: '2026-11-30', version: '1.1.0', title: 'Video logos, Show Folder and sliding panels', changes: [
    'The logo in your video can now be a video (MP4, WebM, MOV, MKV, AVI, GIF and more, under 10 MB). It loops silently in the preview and in the finished video.',
    'Show Folder buttons in Settings, Save locations, open each folder in File Explorer.',
    'A Collapse sidebar button, and a handle that hides and shows the Studio inspector. Both slide smoothly.',
    'The Advanced mode setting now says what it shows.',
  ] },
  { date: '2026-11-28', version: '1.0.0', title: 'Song name, video preview and new themes', changes: [
    'Write the name of the song in your video, with its own font, size, colour, opacity and position.',
    'A large video preview shows the finished picture with theme, logo, name and song; it can play with sound and go full screen.',
    'Twenty new calm themes for the 2D and 3D visualizer.',
    'This update log.',
    'Even velocity (Studio toolbar and right-click menu): analyses how hard notes were played and brings them to one level, with undo.',
    'Right-click no longer shows the browser menu, and the editing menu opens where you click.',
  ] },
  { date: '2026-11-28', version: '1.0.0', title: 'Safer closing and My Files', changes: [
    'A warning before closing while a video renders, a recording runs, or there are unsaved Studio or Visualizer changes.',
    'The recovery backup brings back Studio, Sound and Visualizer settings as well as your notes.',
    'My Files lists projects, MIDI files and videos, filtered by date (including a custom range), type and name.',
    'Pitch changes are heard almost at once; transposing a note while it sounds now moves it to the new pitch.',
  ] },
  { date: '2026-11-28', version: '1.0.0', title: 'Instant playback', changes: [
    'Sound is generated while it plays: note edits, quantize, transpose, tuning, instruments, effects and speed apply without waiting.',
    'Speed can be saved into the recording.',
    'The close warning uses the app\'s own look, and .mlab files show the Musica-Lab icon.',
  ] },
  { date: '2026-11-28', version: '1.0.0', title: 'Sound, save locations and guide', changes: [
    'Sound and Guide menus, a volume control, remembered instrument views and animated previews.',
    'Choose where projects, MIDI files and videos are saved.',
    'Video name fonts, sustain length, and a sidebar logo that follows the chosen app icon.',
  ] },
  { date: '2026-11-28', version: '1.0.0', title: 'Version 1.0.0', changes: [
    'Playback bar and speed control in the Studio, more interface themes and accent colours, modern scroll bars.',
    'Rounded window, more sustain styles, selectable app icons and a project file icon.',
    'Fixed: a held sustain pedal is kept when recording starts; every falling note shows its name; option to name all keys.',
  ] },
  { date: '2026-11-28', version: 'Pre-release', title: 'Sound effects, sheet music and pianos', changes: [
    'Equaliser, reverb, other effects and pitch shift, applied to playback and videos.',
    'Sharper PDF sheet music with a proper music font, voices and tuplets.',
    'Score with keyboard view, extra sampled pianos and output device choice.',
  ] },
  { date: '2026-11-27', version: 'Pre-release', title: 'Playback of large videos', changes: ['Fixed freezing when playing 1440p, 90 frames per second videos.'] },
  { date: '2026-11-25', version: 'Pre-release', title: 'Instruments, recording and projects', changes: [
    'Sampled instrument library, live monitoring while you play, and import of your own SoundFonts.',
    'Recording fixes: choose your MIDI input, accurate timing, and no doubled notes from forwarding ports.',
    'Project files, autosave, takes and a metronome; long video exports made more reliable; 3D hands and new themes.',
  ] },
  { date: '2026-11-24', version: 'Pre-release', title: 'First builds', changes: [
    'MIDI import, editing and playback, sheet music, and the first desktop app.',
    '2D Classic and 3D Perspective visualizers with MP4 video export, and faster frame transfer.',
  ] },
];
