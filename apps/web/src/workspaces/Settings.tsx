import { useState } from 'react';
import { OutputDevice } from './OutputDevice';
import { AppVolumeControl } from './AppVolumeControl';
import { AudioDiagnostics } from './AudioDiagnostics';
import { SaveLocations } from './SaveLocations';
import { APP_ICONS } from '../state/appIcons';
import { FilePick } from './FilePick';
import { Button, Segmented, Select, Slider, Switch } from '../ui/kit';
import { Icon, type IconName } from '../ui/icons';
import { ACCENTS, DARK_STYLES, LIGHT_STYLES, FONTS, applyDarkStyle, applyLightStyle, resolvedTheme, exportAppearance, importAppearance, isDesktop, resetAppearance, updateSettings, useSettings, type Settings as S } from '../state/settings';
import { download } from '../ui/download';
import { useStudio } from '../state/studio';

export const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'], ['Home', 'Return to start'], ['Alt + 1 … 9, 0', 'Switch workspace'],
  ['Ctrl + Z / Ctrl + Y', 'Undo / redo'], ['Ctrl + A', 'Select all notes'], ['Ctrl + D', 'Duplicate selection'],
  ['Delete', 'Delete selection'], ['↑ / ↓  (Shift = octave)', 'Transpose selection'], ['+ / −', 'Zoom piano roll'],
  ['Double-click', 'Add a note'], ['Right-click', 'Note and editing menu'], ['Esc', 'Clear selection / close menu'],
];

const SECTIONS: { id: 'appearance' | 'midi' | 'audio' | 'folders' | 'privacy' | 'shortcuts' | 'about'; label: string; icon: IconName }[] = [
  { id: 'appearance', label: 'Appearance', icon: 'palette' }, { id: 'midi', label: 'MIDI', icon: 'midi' }, { id: 'audio', label: 'Audio', icon: 'volume' },
  { id: 'folders', label: 'Save locations', icon: 'folder' }, { id: 'privacy', label: 'Privacy and storage', icon: 'lock' }, { id: 'shortcuts', label: 'Keyboard shortcuts', icon: 'help' }, { id: 'about', label: 'About', icon: 'info' },
];

export function Settings() {
  const st = useSettings();
  const s = useStudio();
  const [sec, setSec] = useState<(typeof SECTIONS)[number]['id']>('appearance');
  const desktop = isDesktop();
  const set = (p: Partial<S>) => updateSettings(p);

  const light = resolvedTheme(st) === 'light', current = light ? st.lightStyle : st.darkStyle;
  return (
    <div className="page scroll">
      <div className="settings-grid">
        <nav className="settings-nav card card-pad" aria-label="Settings sections" style={{ alignSelf: 'start' }}>
          {SECTIONS.map(x => (
            <button key={x.id} type="button" className="nav-item" aria-current={sec === x.id ? 'page' : undefined} onClick={() => setSec(x.id)}><Icon name={x.icon} /><span className="nav-label">{x.label}</span></button>
          ))}
        </nav>

        <div className="stack" style={{ minWidth: 0 }}>
          {sec === 'appearance' && (
            <>
              <div className="card card-pad stack">
                <h2>Theme</h2>
                <Segmented label="Theme" value={st.theme} onChange={theme => set({ theme })} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'system', label: 'System' }]} />
                <div className="field"><span className="label">{light ? 'Light style' : 'Dark style'}</span>
                  <div className="style-grid" role="group" aria-label="Theme style" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 10 }}>
                    {(light ? LIGHT_STYLES : DARK_STYLES).map(d => (
                      <button key={d.id} type="button" className="card card-pad" aria-pressed={current === d.id} data-testid={`${light ? 'light' : 'dark'}-style-${d.id}`}
                        style={{ textAlign: 'left', cursor: 'pointer', outline: current === d.id ? '2px solid var(--accent)' : 'none', outlineOffset: -2 }} onClick={() => (light ? applyLightStyle(d.id) : applyDarkStyle(d.id))}>
                        <div style={{ display: 'flex', height: 34, borderRadius: 8, overflow: 'hidden', marginBottom: 8, border: '1px solid var(--border)' }}>
                          <span style={{ flex: 2, background: d.swatch[0] }} /><span style={{ flex: 2, background: d.swatch[1] }} /><span style={{ flex: 1, background: d.swatch[2] }} />
                        </div>
                        <div style={{ fontWeight: 600 }}>{d.label}</div>
                        <div className="dim" style={{ fontSize: '0.82em' }}>{d.note}</div>
                      </button>
                    ))}
                  </div>
                  <p className="dim" style={{ fontSize: '0.82em' }}>The styles shown belong to the mode you are in (Dark or Light). Choosing one suggests a matching accent; every setting stays adjustable.</p>
                </div>
                <div className="field"><span className="label">Accent colour</span>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    {ACCENTS.map(a => <button key={a} type="button" className="swatch" aria-label={`Accent ${a}`} aria-pressed={st.accent === a} style={{ background: a }} onClick={() => set({ accent: a })} />)}
                    <span className="dim" style={{ fontSize: '0.84em', alignSelf: 'center' }}>Custom:</span>
                    <input type="color" aria-label="Custom accent colour" value={st.accent} onChange={e => set({ accent: e.target.value })} style={{ width: 34, height: 28, padding: 0, border: 0, background: 'transparent', cursor: 'pointer' }} />
                  </div>
                </div>
              </div>
              <div className="card card-pad stack">
                <h2>Shape and text</h2>
                {desktop && <Slider label="Rounded window corners" value={st.windowRadius} min={0} max={24} onChange={windowRadius => set({ windowRadius })} format={v => `${v} px`} />}
                <Slider label="Corner radius" value={st.radius} min={0} max={24} onChange={radius => set({ radius })} format={v => `${v} px`} />
                <Select label="Font" value={st.font} onChange={font => set({ font })} options={(Object.keys(FONTS) as S['font'][]).map(k => ({ value: k, label: FONTS[k].label }))} />
                <Slider label="Text size" value={st.fontScale} min={0.9} max={1.2} step={0.05} onChange={fontScale => set({ fontScale })} format={v => `${Math.round(v * 100)}%`} />
                <p className="dim" style={{ fontSize: '0.82em' }}>Fonts are the ones already installed on your computer; the app bundles none and loads nothing from the internet.</p>
              </div>
              <div className="card card-pad stack">
                <h2>Glass and motion</h2>
                <Slider label="Glass transparency" value={st.glass} min={0.3} max={0.95} step={0.01} onChange={glass => set({ glass })} format={v => `${Math.round(v * 100)}% opaque`} />
                <Slider label="Background blur" value={st.blur} min={0} max={28} onChange={blur => set({ blur })} format={v => `${v} px`} />
                <div className="field"><span className="label">Animations (Dark mode)</span>
                  <Segmented label="Animations" value={st.motion} onChange={motion => set({ motion })} options={[{ value: 'standard', label: 'Standard' }, { value: 'reduced', label: 'Reduced' }, { value: 'off', label: 'Off' }]} /></div>
                <p className="dim" style={{ fontSize: '0.82em' }}>Light mode always turns decorative animation off. Your system's reduced-motion setting is respected too. Blur is only used on a few large surfaces to keep the app light on older graphics cards.</p>
                <div className="row"><Button onClick={() => resetAppearance()}>Restore appearance defaults</Button><span className="dim" style={{ fontSize: '0.84em' }}>Projects are not touched.</span></div>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <Button onClick={() => download('musica-lab-appearance.json', exportAppearance(), 'application/json')}>Export appearance file</Button>
                  <FilePick icon="upload" kind="json" accept=".json,application/json" onFile={f => { void f.text().then(t => { const err = importAppearance(t); s.toast(err ? 'error' : 'success', err ?? 'Appearance imported.'); }); }}>Import appearance file</FilePick>
                  <span className="dim" style={{ fontSize: '0.84em' }}>The same file works in the web and desktop editions.</span>
                </div>
              </div>
              <div className="card card-pad stack">
                <div className="row" style={{ justifyContent: 'space-between' }}><h2>App icon</h2><span className="badge">{desktop ? 'Desktop' : 'Available in Musica-Lab Desktop'}</span></div>
                <div className="icon-grid" role="group" aria-label="App icon">
                  {APP_ICONS.map(i => <button key={i.id} type="button" disabled={!desktop} aria-pressed={st.appIcon === i.id} onClick={() => set({ appIcon: i.id })}><img src={`./app-icons/${i.id}.png`} alt="" loading="lazy" />{i.label}</button>)}
                </div>
                <p className="dim" style={{ fontSize: '0.82em' }}>Changes the window and taskbar icon at once, and the Start menu, Desktop and pinned taskbar shortcuts that open this app (Windows may take a moment to redraw them). The icon of the program file itself in its folder is built into the file and cannot change while installed; it keeps the default icon.</p>
              </div>
            </>
          )}

          {sec === 'folders' && <SaveLocations />}

          {sec === 'midi' && (
            <div className="card card-pad stack">
              <h2>MIDI input</h2>
              <p className="muted">The browser asks for permission only when you press Connect. SysEx is never requested.</p>
              <div className="row">
                <Button icon="midi" variant="primary" disabled={!s.midiSupported || s.midiBusy || s.midiConnected} onClick={() => void s.connectMidi()}>{s.midiConnected ? 'Connected' : s.midiBusy ? 'Connecting…' : 'Connect MIDI'}</Button>
                {!s.midiSupported && <span className="chip warn"><span className="dot" />Web MIDI unavailable here: use Chrome or Edge over https, or import a MIDI file.</span>}
              </div>
              {s.inputs.length ? <div className="list">{s.inputs.map(i => <div className="list-item" key={i.id}><Icon name="midi" /><div className="grow">{i.name}</div><span className="chip ok"><span className="dot" />Connected</span></div>)}</div> : s.midiConnected && <p className="muted">No input devices found. Plug one in; it appears here without a restart.</p>}
              <div className="dim">Last event: {s.lastEvent}</div>
              <p className="dim" style={{ fontSize: '0.82em' }}>Input-latency calibration is not built yet.</p>
            </div>
          )}

          {sec === 'audio' && (
            <div className="card card-pad stack">
              <h2>Audio</h2>
              <AppVolumeControl />
              <div>Output sample rate: <b>{s.synth.sampleRate} Hz</b> <span className="dim">(set by your system after first playback)</span></div>
              <div>Playback engine: the sampled instrument library (SpessaSynth with the MuseScore General bank), the same renderer used for the audio of exported videos. The basic test tone is used only when you choose it.</div>
              <OutputDevice />
              <AudioDiagnostics />
              <p className="dim" style={{ fontSize: '0.82em' }}>The metronome and count-in are in the Studio.</p>
            </div>
          )}

          {sec === 'privacy' && (
            <div className="card card-pad stack">
              <h2>Privacy and storage</h2>
              <p>Musica-Lab has no accounts, telemetry, analytics or uploads. MIDI files, recordings and exports never leave this device.</p>
              <p className="muted">The web edition stores only your appearance preferences in this browser (localStorage). The service worker caches the app itself for offline use, never your music. Closing the tab discards unsaved Studio contents, so export a MIDI file to keep your work.</p>
              <div className="row"><Button variant="danger" onClick={() => s.confirm({ title: 'Clear saved preferences?', body: 'This removes only your appearance and visualizer preferences from this browser. Projects and files are not affected.', confirmLabel: 'Clear preferences', danger: true, onConfirm: () => { try { localStorage.removeItem('musica-lab.settings.v1'); } catch { /* ignore */ } location.reload(); } })}>Clear saved preferences</Button></div>
            </div>
          )}

          {sec === 'shortcuts' && (
            <div className="card card-pad stack"><h2>Keyboard shortcuts</h2>
              <div className="list">{SHORTCUTS.map(([k, d]) => <div className="list-item" key={k}><span className="kbd">{k}</span><span className="grow">{d}</span></div>)}</div></div>
          )}

          {sec === 'about' && (
            <div className="card card-pad stack">
              <h2>About Musica-Lab</h2>
              <div>Version 2.2.0 · {desktop ? 'Desktop edition (Windows)' : 'Web edition'}</div>
              <p className="muted">A local-first studio for recording and editing MIDI, reading notation and previewing performances.</p>
              <Switch label="Advanced mode" hint="Adds a Diagnostics box to the 3D Visualizer's side panel (notes on screen, draw calls, triangles, scene length). Does not change your project." checked={st.advanced} onChange={advanced => set({ advanced })} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
