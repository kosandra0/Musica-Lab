import { noteHand } from '@musica-lab/core';
import { useEffect, useRef, useState } from 'react';
import { useEditorValue } from '../state/editorView';
import { FilePick } from './FilePick';
import { PlaybackBar } from './viz/PlaybackBar';
import { PianoRoll, type RollView } from '../PianoRoll';
import { Button, Collapsible, EmptyState, IconButton, Segmented, Select, Slider, Switch } from '../ui/kit';
import { TakesList } from './Takes';
import { InstrumentSelect } from './InstrumentSelect';
import { useInstrumentHost } from '../instruments/host';
import { Icon } from '../ui/icons';
import { noteName, useStudio } from '../state/studio';
import { updateSettings, useSettings, type Workspace } from '../state/settings';

const SNAPS = [
  { value: 'off', label: 'Snap: off' }, { value: 'bar', label: 'Snap: bar' }, { value: 'beat', label: 'Snap: beat' },
  { value: '8', label: 'Snap: 1/8' }, { value: '16', label: 'Snap: 1/16' }, { value: '32', label: 'Snap: 1/32' },
];

function Timecode() {
  const s = useStudio();
  const [, tick] = useState(0);
  const last = useRef('');
  useEffect(() => {
    let raf = 0;
    const loop = () => { const k = s.position().toFixed(1) + s.playState; if (k !== last.current) { last.current = k; tick(v => v + 1); } raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [s]);
  const t = s.positionTick(), ppq = s.timeline.ppq, sig = s.timeSig;
  const beatTicks = (ppq * 4) / sig.den, barTicks = beatTicks * sig.num;
  const bar = Math.floor(t / barTicks) + 1, beat = Math.floor((t % barTicks) / beatTicks) + 1;
  const sec = s.position();
  return <div className="timecode" aria-label="Playback position">{bar}.{beat}<small>{Math.floor(sec / 60)}:{(sec % 60).toFixed(1).padStart(4, '0')}</small></div>;
}


/** Elapsed recording time beside the Record control. It runs from a monotonic clock on its own timer, so silence never freezes it. */
function RecClock() {
  const s = useStudio();
  const [, tick] = useState(0);
  useEffect(() => { if (!s.recording) return; const id = setInterval(() => tick(n => n + 1), 100); return () => clearInterval(id); }, [s.recording]);
  if (!s.recording && s.countdown === null) return null;
  const phase = s.recPhase;
  const sec = s.recElapsedSec(), m = Math.floor(sec / 60), r = sec - m * 60;
  const txt = `${String(m).padStart(2, '0')}:${r.toFixed(1).padStart(4, '0')}`;
  return (
    <span className="chip rec" role="timer" aria-live="off" title="Elapsed recording time. Musical position is shown at the left.">
      <span className="dot" />{phase === 'countdown' ? `Recording in ${s.countdown}…` : phase === 'countin' ? 'COUNT-IN' : `REC ${txt}`}
    </span>
  );
}

/** Progress bar with seek, repeat and speed under the piano roll. Redraws itself while playing. */
function StudioProgress() {
  const s = useStudio();
  const [, tick] = useState(0);
  useEffect(() => { let raf = 0, last = ''; const loop = () => { const k = s.position().toFixed(1) + s.playState; if (k !== last) { last = k; tick(v => v + 1); } raf = requestAnimationFrame(loop); }; raf = requestAnimationFrame(loop); return () => cancelAnimationFrame(raf); }, [s]);
  if (!s.notes.length) return null;
  return <div className="studio-transport"><PlaybackBar docked pos={s.position()} /></div>;
}

/** MIDI input choice (only the chosen ports are listened to), Local Monitoring switch and a live event monitor. */
function MidiPanel() {
  const s = useStudio();
  const [open, setOpen] = useState(false);
  const chosen = s.selectedInputs;
  return (
    <div className="row" style={{ gap: 8, position: 'relative' }}>
      <select className="select" aria-label="MIDI input" value={chosen[0] ?? ''} disabled={s.recording} onChange={e => s.selectInputs(e.target.value ? [e.target.value] : [])} title="Only the chosen input is recorded. Bridge ports (for example loopMIDI) can repeat your keys, so choose your keyboard itself.">
        <option value="">{s.inputs.length ? 'Choose MIDI input…' : 'No MIDI inputs found'}</option>
        {s.inputs.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
      </select>
      <span className={`chip ${chosen.length ? 'ok' : 'warn'}`}><span className="dot" />{chosen.length ? 'Connected' : 'No input selected'}</span>
      <label className="row" style={{ gap: 6, whiteSpace: 'nowrap' }} title="On: Musica-Lab plays what you play. Off: use this when your keyboard makes its own sound.">
        <input type="checkbox" role="switch" className="switch" checked={s.monitor} onChange={e => s.setMonitor(e.target.checked)} aria-label="Local monitoring" /><span className="dim" style={{ fontSize: '0.84em' }}>Monitor</span>
      </label>
      <Button size="sm" onClick={() => setOpen(o => !o)} aria-expanded={open}>MIDI monitor</Button>
      {open && (
        <div className="card glass" role="log" aria-label="Live MIDI events" style={{ position: 'absolute', top: '110%', right: 0, zIndex: 20, padding: 10, minWidth: 360, fontSize: '0.82em' }}>
          <label className="row" style={{ gap: 6, marginBottom: 6 }}><input type="checkbox" checked={s.comparePorts} onChange={e => s.setComparePorts(e.target.checked)} /><span>Compare all ports (counted only: nothing from other ports is recorded or played)</span></label>
          {s.comparePorts && (
            <table style={{ width: '100%', marginBottom: 8 }}><thead><tr><th align="left">Port</th><th>on</th><th>off</th><th>CC</th><th>clock</th><th>sense</th></tr></thead><tbody>
              {s.inputs.map(i => { const st = s.portStats[i.id]; const mine = s.diag.bySource[i.id] ?? 0; return <tr key={i.id}><td>{i.name}{s.selectedInputs.includes(i.id) ? ' (recording)' : ''}</td><td align="center">{s.selectedInputs.includes(i.id) ? s.diag.noteOn : st?.noteOn ?? 0}</td><td align="center">{s.selectedInputs.includes(i.id) ? s.diag.noteOff : st?.noteOff ?? 0}</td><td align="center">{s.selectedInputs.includes(i.id) ? s.diag.cc : st?.cc ?? 0}</td><td align="center">{st?.clock ?? (s.selectedInputs.includes(i.id) ? s.diag.clock : 0)}</td><td align="center">{st?.sense ?? (s.selectedInputs.includes(i.id) ? s.diag.sense : 0)}</td></tr>; })}
            </tbody></table>
          )}
          <div className="dim" style={{ marginBottom: 6 }}>Timing clock {s.diag.clock} and active sensing {s.diag.sense} are counted separately and never become notes. Last messages (type · channel · note/controller · value · source). Total {s.diag.total}: {s.diag.noteOn} on, {s.diag.noteOff} off, {s.diag.velZeroOn} on with velocity 0, {s.diag.cc} controllers.</div>
          {s.eventLog.length ? s.eventLog.slice().reverse().map(e => <div key={e.seq}>{e.type} · ch {e.ch} · {e.a} · {e.b} · {e.src}</div>) : <div className="dim">Play a key to see it here.</div>}
        </div>
      )}
    </div>
  );
}

/** File actions: Import MIDI, Export MIDI (a .mid file), and the project (.mlab) actions, which are different things. */
function FileMenu({ go }: { go: (w: Workspace) => void }) {
  const s = useStudio();
  return (
    <div className="row" style={{ gap: 6 }} role="group" aria-label="File">
      <FilePick kind="midi" accept=".mid,.midi" onFile={f => { void s.importMidi(f); }} onError={m => s.toast('error', m)}>Import MIDI</FilePick>
      <Button icon="download" size="sm" disabled={!s.notes.length} onClick={() => void s.exportMidi()} title="Write the notes and controllers to a standard .mid file (nothing is quantized)">Export MIDI</Button>
      <Button size="sm" disabled={!s.notes.length && !s.takes.length} onClick={() => void s.saveProject(false)} title="Save the Musica-Lab project (.mlab) with takes and settings (Ctrl+S)">Save Project</Button>
      <Button size="sm" onClick={() => go('projects')} title="Save as, open and manage projects">Projects…</Button>
    </div>
  );
}

export function Studio({ go }: { go: (w: Workspace) => void }) {
  const s = useStudio();
  const st = useSettings();
  const [snap, setSnap] = useEditorValue('snap');
  const [tool, setTool] = useEditorValue('tool');
  const [pxPerBeat, setPx] = useEditorValue('pxPerBeat');
  const [rowH, setRowH] = useEditorValue('rowH');
  const [follow, setFollow] = useEditorValue('follow');
  const [showVel, setShowVel] = useEditorValue('showVel');

  const ppq = s.timeline.ppq, sig = s.timeSig;
  const beat = (ppq * 4) / sig.den;
  const snapTicks = snap === 'off' ? 0 : snap === 'bar' ? beat * sig.num : snap === 'beat' ? beat : (ppq * 4) / Number(snap);
  const view: RollView = { pxPerBeat, rowH, snapTicks, tool, follow, showVel };

  // workspace shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? s.redo() : s.undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); s.redo(); }
      else if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); s.selectAll(); }
      else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); s.duplicateSelected(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { if (s.selected.size) { e.preventDefault(); s.deleteSelected(); } }
      else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && s.selected.size) { e.preventDefault(); s.transpose((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1)); }
      else if (e.key === '=' || e.key === '+') setPx(v => Math.min(400, v * 1.25));
      else if (e.key === '-') setPx(v => Math.max(24, v / 1.25));
      else if (e.key === 'Escape') s.select([]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [s]);

  const host = useInstrumentHost();
  const sel = s.notes.filter(n => s.selected.has(n.id));
  const one = sel.length === 1 ? sel[0]! : null;
  const grid = snapTicks || beat / 4;

  return (
    <div className="studio">
      <section className="card glass transport" aria-label="Transport">
        <div className="row">
          <IconButton icon="rewind" label="Return to start (Home)" onClick={() => s.returnToStart()} />
          <IconButton icon={s.playState === 'playing' ? 'pause' : 'play'} label={s.playState === 'playing' ? 'Pause (Space)' : 'Play (Space)'} className="primary round" onClick={() => s.togglePlay()} disabled={!s.notes.length || s.recording} />
          <IconButton icon="stop" label="Stop" onClick={() => s.stop()} disabled={s.playState === 'stopped'} />
          <IconButton icon="record" label={s.recording ? 'Stop recording' : 'Record from MIDI keyboard'} className={`rec ${s.recording ? 'on' : ''}`} active={s.recording} onClick={() => s.toggleRecord()} disabled={!s.midiSupported} />
          <IconButton icon="volume" label={s.metronome.enabled ? 'Metronome on (click to turn off)' : 'Metronome off (click to turn on)'} active={s.metronome.enabled} onClick={() => s.setMetronome({ enabled: !s.metronome.enabled })} />
        </div>
        <Timecode />
        <div className="sep" />
        <div className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <label htmlFor="bpm" className="label">Tempo</label>
          <input id="bpm" className="input" type="number" min={20} max={300} step={1} value={Math.round(s.bpm)} disabled={!s.tempoEditable}
            title={s.tempoEditable ? 'Beats per minute' : `This file has ${s.timeline.tempos.length} tempo changes. Editing a tempo map is not supported yet.`}
            onChange={e => { const v = Number(e.target.value); if (v >= 20 && v <= 300) s.setBpm(v); }} />
        </div>
        <Select inline label="Time" value={`${sig.num}/${sig.den}`} onChange={v => { const [n, d] = v.split('/').map(Number); s.setTimeSig(n!, d!); }}
          options={['4/4', '3/4', '2/4', '6/8', '5/4', '7/8'].map(v => ({ value: v, label: v }))} />
        <div className="grow" />
        {s.audioPreparing && <span className="chip" role="status" aria-live="polite"><span className="dot" />{host.phase === 'loading' ? `Loading instruments${host.loadFraction > 0 && host.loadFraction < 1 ? ` ${Math.round(host.loadFraction * 100)}%` : '…'}` : 'Starting…'}</span>}
        {s.countdown !== null && <span className="chip rec" role="status" aria-live="assertive"><span className="dot" />Recording in {s.countdown}…</span>}
        <RecClock />
        {s.midiConnected ? <MidiPanel /> : <Button icon="midi" size="sm" onClick={() => void s.connectMidi()} disabled={!s.midiSupported || s.midiBusy} title={s.midiSupported ? 'Ask for MIDI access, then choose your keyboard' : 'Web MIDI needs Chrome or Edge on a secure (https) page'}>{s.midiBusy ? 'Connecting…' : 'Connect MIDI'}</Button>}
        <FileMenu go={go} />
        <IconButton icon="sidebar" label={st.inspector ? 'Hide inspector' : 'Show inspector'} active={st.inspector} onClick={() => updateSettings({ inspector: !st.inspector })} />
      </section>

      <section className="card roll-card" aria-label="Piano roll editor">
        <div className="roll-tools" role="toolbar" aria-label="Editing tools">
          <IconButton icon="select" label="Select tool" active={tool === 'select'} onClick={() => setTool('select')} />
          <IconButton icon="pencil" label="Draw tool: drag to create notes" active={tool === 'draw'} onClick={() => setTool('draw')} />
          <div className="sep" />
          <Select inline label="" value={snap} options={SNAPS} onChange={setSnap} />
          <IconButton icon="zoomOut" label="Zoom out ( - )" onClick={() => setPx(v => Math.max(24, v / 1.25))} />
          <IconButton icon="zoomIn" label="Zoom in ( + )" onClick={() => setPx(v => Math.min(400, v * 1.25))} />
          <IconButton icon="minus" label="Shorter rows" onClick={() => setRowH(v => Math.max(10, v - 2))} />
          <IconButton icon="plus" label="Taller rows" onClick={() => setRowH(v => Math.min(28, v + 2))} />
          <IconButton icon="link" label="Follow playhead" active={follow} onClick={() => setFollow(v => !v)} />
          <IconButton icon="sliders" label="Velocity lane" active={showVel} onClick={() => setShowVel(v => !v)} />
          <div className="sep" />
          <IconButton icon="undo" label="Undo (Ctrl+Z)" onClick={() => s.undo()} />
          <IconButton icon="redo" label="Redo (Ctrl+Y)" onClick={() => s.redo()} />
          <IconButton icon="copy" label="Duplicate (Ctrl+D)" disabled={!s.selected.size} onClick={() => s.duplicateSelected()} />
          <IconButton icon="trash" label="Delete (Del)" disabled={!s.selected.size} onClick={() => s.deleteSelected()} />
          <Button size="sm" variant="ghost" disabled={!s.notes.length} onClick={() => s.quantize(grid)} title="Quantize: moves the selected notes (or all notes) onto the nearest Snap grid line, tidying uneven timing. Ctrl+Z undoes it.">Quantize</Button>
          <Button size="sm" variant="ghost" disabled={!s.notes.length} onClick={() => s.setEvenOpen(true)} title="Even velocity: analyses how hard the selected notes (or all notes) were played and brings them to one level">Even velocity</Button>
          <Button size="sm" variant="ghost" disabled={!s.notes.length} onClick={() => s.transpose(1)}>+1</Button>
          <Button size="sm" variant="ghost" disabled={!s.notes.length} onClick={() => s.transpose(-1)}>−1</Button>
          <span className="dim" style={{ fontSize: '0.82em', paddingLeft: 6 }}>Hand</span>
          <Button size="sm" variant="ghost" disabled={!s.selected.size} title="Play the selected notes with the left hand" onClick={() => s.setHand('left')}>L</Button>
          <Button size="sm" variant="ghost" disabled={!s.selected.size} title="Play the selected notes with the right hand" onClick={() => s.setHand('right')}>R</Button>
          <Button size="sm" variant="ghost" disabled={!s.selected.size} title="Let the split point decide (automatic)" onClick={() => s.setHand(null)}>Auto</Button>
          <div className="grow" />
          <span className="dim" style={{ fontSize: '0.82em', paddingRight: 6, whiteSpace: 'nowrap' }}>{s.notes.length} notes</span>
        </div>
        {s.notes.length || s.recording ? (
          <PianoRoll view={view} />
        ) : (
          <EmptyState icon="piano" title="Start with a MIDI file, a demo, or your keyboard"
            actions={<>
              <FilePick primary kind="midi" accept=".mid,.midi" onFile={f => { void s.importMidi(f); }} onError={m => s.toast('error', m)}>Import MIDI</FilePick>
              <Button icon="note" onClick={() => s.loadDemo()}>Load demo piece</Button>
            </>}>
            Connect a MIDI keyboard (Chrome or Edge) and press Record, or work from a file. Everything stays on this device.
          </EmptyState>
        )}
        <StudioProgress />
      </section>

      <div className={`inspector-dock ${st.inspector ? '' : 'closed'}`}>
      <button type="button" className="inspector-handle" aria-expanded={st.inspector} aria-controls="inspector" title={st.inspector ? 'Hide inspector' : 'Show inspector'} aria-label={st.inspector ? 'Hide inspector panel' : 'Show inspector panel'} onClick={() => updateSettings({ inspector: !st.inspector })}><Icon name={st.inspector ? 'chevron' : 'chevronLeft'} size="sm" /></button>
      <div className="inspector-slide" inert={!st.inspector}>
      <aside id="inspector" className="card inspector" aria-label="Inspector">
        <h2 style={{ marginBottom: 8 }}>Inspector{s.selected.size ? <span className="dim" style={{ fontWeight: 400, fontSize: '0.85em' }}> · {s.selected.size} selected</span> : null}</h2>
        <Collapsible title="Selection" defaultOpen>
          {one ? (
            <>
              <div className="dim">{noteName(one.pitch)} · channel {one.channel + 1} · {one.hand ? `${one.hand} hand (set by you)` : `${noteHand(one, s.score.splitPitch)} hand (automatic)`}</div>
              <NumField label="Pitch (MIDI)" value={one.pitch} min={0} max={127} onCommit={v => s.patchNote(one.id, { pitch: v })} />
              <NumField label="Start (ticks)" value={one.startTick} min={0} max={10_000_000} onCommit={v => s.patchNote(one.id, { startTick: v })} />
              <NumField label="Length (ticks)" value={one.durationTicks} min={1} max={10_000_000} onCommit={v => s.patchNote(one.id, { durationTicks: v })} />
              <NumField label="Velocity" value={one.velocity} min={1} max={127} onCommit={v => s.patchNote(one.id, { velocity: v })} />
            </>
          ) : sel.length > 1 ? <p className="muted">{sel.length} notes selected. Use the toolbar or the right-click menu to transpose, quantize or change velocity together.</p>
            : <p className="muted">Select a note to edit its values. Click empty space and drag to select several.</p>}
        </Collapsible>
        <Collapsible title="Tracks" defaultOpen>
          {s.channels.length ? s.channels.map(ch => (
            <div key={ch} className="stack" style={{ gap: 4 }}>
              <Switch label={`Channel ${ch + 1}${ch === 9 ? ' (drums)' : ''}`} hint={`${s.notes.filter(n => n.channel === ch).length} notes · ${s.muted.has(ch) ? 'muted' : 'audible'}`} checked={!s.muted.has(ch)} onChange={() => s.toggleMute(ch)} />
              {ch !== 9 && <InstrumentSelect label="Instrument" value={s.instruments[ch] ?? ''} inheritLabel="Same as the project" onChange={v => s.setChannelInstrument(ch, v === '' ? null : v)} />}
            </div>
          )) : <p className="muted">No tracks yet.</p>}
          <p className="dim" style={{ fontSize: '0.82em' }}>Muting affects playback and the visualizer, not the saved MIDI.</p>
        </Collapsible>
        <Collapsible title="Project">
          <div className="dim">Name</div><div>{s.title}</div>
          <div className="dim">Length</div><div>{s.notes.length ? `${s.durationSec.toFixed(1)} s` : '—'}</div>
          <div className="dim">Resolution</div><div>{ppq} ticks per quarter</div>
          <div className="dim">Tempo map</div><div>{s.timeline.tempos.length === 1 ? `${Math.round(s.bpm)} BPM` : `${s.timeline.tempos.length} tempo changes`}</div>
          <div className="dim">Sustain pedal (CC64)</div><div>{s.cc64.length ? `${s.cc64.length} events` : 'none'}</div>
        </Collapsible>
        <Collapsible title="Metronome and recording">
          <Switch label="Metronome" hint="Clicks during playback and recording, on the project's tempo map" checked={s.metronome.enabled} onChange={v => s.setMetronome({ enabled: v })} />
          <Slider label="Click volume" value={s.metronome.volume} min={0} max={1} step={0.05} onChange={v => s.setMetronome({ volume: v })} format={v => `${Math.round(v * 100)}%`} />
          <Switch label="Accent the first beat" checked={s.metronome.accentFirstBeat} onChange={v => s.setMetronome({ accentFirstBeat: v })} />
          <Select label="Count-in before recording" value={String(s.metronome.countInBars)} onChange={v => s.setMetronome({ countInBars: Number(v) })}
            options={[0, 1, 2, 4].map(n => ({ value: String(n), label: n === 0 ? 'None' : `${n} bar${n > 1 ? 's' : ''}` }))} />
          <Select label="Countdown before recording" value={String(s.metronome.countdownSec)} onChange={v => s.setMetronome({ countdownSec: Number(v) })}
            options={[0, 3, 5, 10].map(n => ({ value: String(n), label: n === 0 ? 'None' : `${n} seconds` }))} />
          <p className="dim" style={{ fontSize: '0.82em' }}>Countdown first (a beep each second), then the count-in bars; time zero is the end of the count-in.</p>
        </Collapsible>
        <Collapsible title={`Takes${s.takes.length ? ` (${s.takes.length})` : ''}`}>
          <TakesList />
        </Collapsible>
        <Collapsible title="Instrument" defaultOpen>
          <InstrumentSelect label="Project instrument" value={s.defaultInstrument} onChange={v => s.setDefaultInstrument(v)} />
          <div className="row"><Button size="sm" disabled={s.previewing !== null} onClick={() => void s.previewInstrument(s.defaultInstrument === 'auto' ? 'sf-0-0-0' : s.defaultInstrument)}>{s.previewing ? 'Preparing…' : 'Preview'}</Button></div>
          <p className="dim" style={{ fontSize: '0.82em' }}>Used for playback and for exported videos. The first use loads the built-in sound bank (about 38 MB, kept on this device). Browse all instruments in the Instruments workspace.</p>
        </Collapsible>
      </aside>
      </div>
      </div>
    </div>
  );
}

function NumField({ label, value, min, max, onCommit }: { label: string; value: number; min: number; max: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => { const v = Math.round(Number(text)); if (Number.isFinite(v) && v >= min && v <= max && v !== value) onCommit(v); else setText(String(value)); };
  return (
    <div className="field">
      <label className="label">{label}
        <input className="input" style={{ width: '100%', marginTop: 4 }} type="number" min={min} max={max} value={text}
          onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      </label>
    </div>
  );
}
