const SECTIONS: { title: string; steps: string[] }[] = [
  { title: '1. Connect your keyboard', steps: ['Plug in the keyboard by USB before opening the app (or start loopMIDI and MIDI-OX first if you use them).', 'Open Studio and press Connect MIDI.', 'Choose your keyboard in the list next to it. Choose only one input, so notes are not recorded twice.'] },
  { title: '2. Record', steps: ['Press the red Record button and play. If a countdown is set, wait for it.', 'Press the same button again to stop.', 'Your earlier music is kept under Takes (right-hand panel), so nothing is lost.'] },
  { title: '3. Listen and move around', steps: ['Space plays and pauses. Drag the progress bar under the notes to jump anywhere.', 'Speed changes how fast it plays (the pitch stays the same). The speaker slider sets the volume of playback and of exported videos.'] },
  { title: '4. Fix notes', steps: ['Click a note to select it; drag to move it, drag its end to make it longer or shorter.', 'Quantize snaps notes to the beat grid (the Snap value). It tidies uneven timing. Undo (Ctrl+Z) brings your own timing back.', '+1 and −1 move the selected notes up or down by one key. L and R say which hand plays them.'] },
  { title: 'Make the loudness even', steps: ['Studio: select some notes, or none for all of them, and press Even velocity.', 'Choose the middle value, the average or your own number, and how strongly to apply it. Ctrl+Z undoes it.'] },
  { title: 'Find your files', steps: ['My Files lists your projects, MIDI files and 2D and 3D videos, newest first.', 'Choose Today, Yesterday, This week, This month or a custom range, then Open, Play or Show in folder.', 'Files saved elsewhere before this list existed appear after you press Add a folder to look in.'] },
  { title: '5. Choose a sound', steps: ['Instruments: press Preview to listen, Use to choose, and the star to keep it in Favourites.', 'Sound: equaliser, reverb and other effects. They change while the music plays; switch an effect on and listen.'] },
  { title: '6. See it', steps: ['Sheet Music shows the score. Save it as PDF, PNG or MusicXML.', 'Visualizer shows falling notes (2D) or a 3D piano. The panel on the right changes colours, names, sustain look and camera.'] },
  { title: '7. Make a video', steps: ['Video Renderer: choose 2D or 3D, the size and the frames per second.', 'Add your name or logo if you like, then press Render video. Bigger sizes and 60 or 90 frames per second take longer.'] },
  { title: '8. Save', steps: ['Save Project keeps everything in a .mlab file that you can open again.', 'Export MIDI makes a normal .mid file for other programs.', 'Settings, Save locations: choose the folders for projects, MIDI files and videos.'] },
  { title: 'If something is wrong', steps: ['No sound: check the volume slider and your Windows output device (Settings, Audio).', 'Keyboard not listed: another program (MIDI-OX, Piano Logger, a browser) may be using it. Close it and press Connect MIDI again.', 'Double notes: select only one input.'] },
];

/** A short plain-words manual. */
export function Guide() {
  return (
    <div className="page scroll">
      <div className="card card-pad stack"><h2>How to use Musica-Lab</h2><p className="muted">Everything stays on this computer. Nothing is uploaded.</p></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 12 }}>
        {SECTIONS.map(x => (
          <div className="card card-pad stack" key={x.title}><h3 style={{ margin: 0 }}>{x.title}</h3><ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>{x.steps.map(t => <li key={t}>{t}</li>)}</ul></div>
        ))}
      </div>
    </div>
  );
}
