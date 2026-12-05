import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CAMERA_PRESETS, DEFAULT_HANDS, DEFAULT_STYLE, HAND_PRESETS, KEYBOARD_PRESETS, QUALITY_LEVELS, SKIN_TONES, THEMES, VisualizerView, customTheme, handPresetById, normalizeHands, pitchName, prepareScene, rangeKeyCount, resolveHandMaterial, themeById, type CameraPreset, type HandsConfig, type KeyboardPreset, type Quality, type View3DStyle, type ViewStats } from '@musica-lab/visualizer';
import { view3dParams } from '../state/view3d';
import { Button, Collapsible, IconButton, Segmented, Select, Slider, Switch } from '../ui/kit';
import { Icon } from '../ui/icons';
import { useStudio } from '../state/studio';
import { scoreStripFor } from '../state/scoreStripFor';
import { PlaybackBar } from './viz/PlaybackBar';
import { sharedViz } from '../state/vizShared';
import { HandColorControls } from './viz/HandColors';
import { toggleFullscreen } from './viz/fullscreen';
import { ThemeFamilyPicker } from './ThemeFamilyPicker';
import { updateViz, useSettings, type Workspace } from '../state/settings';

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, '0')}`;

/** Controls for the 3D hands: on/off, the five looks, size, hand split, and every material value. */
/** The project's one left/right split point (also the treble/bass split of the score). */
function HandSplitSlider() { const s = useStudio(); return <Slider label="Left / right hand split (MIDI note)" value={s.score.splitPitch} min={36} max={96} step={1} onChange={splitPitch => s.setScore({ splitPitch })} format={x => String(x)} />; }

function HandsControls({ hands, onChange }: { hands: HandsConfig; onChange: (h: HandsConfig) => void }) {
  const set = (patch: Partial<HandsConfig>) => onChange({ ...hands, ...patch });
  const m = resolveHandMaterial(hands);
  const ov = (patch: HandsConfig['overrides']) => set({ overrides: { ...hands.overrides, ...patch } });
  const preset = handPresetById(hands.preset);
  return (
    <>
      <Switch label="Show hands" hint="Two hands play the music on the keys" checked={hands.enabled} onChange={enabled => set({ enabled })} />
      {hands.enabled && (
        <>
          <Select label="Hand look" value={hands.preset} onChange={id => set({ preset: id, overrides: {} })} options={HAND_PRESETS.map(p => ({ value: p.id, label: p.name }))} />
          <p className="dim" style={{ fontSize: '0.82em' }}>{preset.description}</p>
          <Slider label="Hand size" value={hands.scale} min={0.8} max={1.3} step={0.02} onChange={scale => set({ scale })} format={x => `${Math.round(x * 100)}%`} />
          <HandSplitSlider />
          <div className="field"><span className="label">Skin tone</span>
            <div className="row" role="group" aria-label="Skin tone" style={{ gap: 6 }}>
              {SKIN_TONES.map(t => <button key={t.id} type="button" className="swatch" title={t.name} aria-label={`Skin tone ${t.name}`} aria-pressed={m.color.toLowerCase() === t.color} onClick={() => ov({ color: t.color })}
                style={{ width: 26, height: 26, borderRadius: '50%', background: t.color, border: m.color.toLowerCase() === t.color ? '2px solid var(--accent, #8fa8d8)' : '1px solid rgba(128,128,128,.5)', cursor: 'pointer' }} />)}
            </div>
          </div>
          <Select label="Sleeve" value={hands.sleeve ?? 'dark'} onChange={sleeve => set({ sleeve })} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'custom', label: 'Custom colour' }, { value: 'none', label: 'None (bare forearms)' }]} />
          {hands.sleeve === 'custom' && <label className="field"><span className="label">Sleeve colour</span><input type="color" className="input" style={{ padding: 2, width: 64 }} value={hands.sleeveColor ?? '#22252c'} onChange={e => set({ sleeveColor: e.target.value })} /></label>}
          <Slider label="Movement intensity (finger lift)" value={hands.lift ?? 1} min={0.5} max={1.5} step={0.05} onChange={lift => set({ lift })} format={x => `${Math.round(x * 100)}%`} />
          <Slider label="Animation smoothness" value={hands.smooth ?? 1} min={0.6} max={1.6} step={0.05} onChange={smooth => set({ smooth })} format={x => `${Math.round(x * 100)}%`} />
          <div className="field"><span className="label">Material</span>
            <div className="row" style={{ gap: 8, alignItems: 'center' }}>
              <input type="color" aria-label="Hand colour" value={m.color} onChange={e => ov({ color: e.target.value })} />
              <input type="color" aria-label="Rim light colour" value={m.rimColor} onChange={e => ov({ rimColor: e.target.value })} />
              <Switch label="Wireframe" checked={m.wireframe} onChange={wireframe => ov({ wireframe })} />
            </div>
          </div>
          <Slider label="Opacity" value={m.opacity} min={0.1} max={1} step={0.02} onChange={opacity => ov({ opacity })} format={x => `${Math.round(x * 100)}%`} />
          <Slider label="Roughness" value={m.roughness} min={0} max={1} step={0.02} onChange={roughness => ov({ roughness })} format={x => x.toFixed(2)} />
          <Slider label="Metalness" value={m.metalness} min={0} max={1} step={0.02} onChange={metalness => ov({ metalness })} format={x => x.toFixed(2)} />
          <Slider label="Rim light" value={m.rimStrength} min={0} max={2} step={0.05} onChange={rimStrength => ov({ rimStrength })} format={x => x.toFixed(2)} />
          <div className="row"><Button size="sm" onClick={() => set({ ...DEFAULT_HANDS, enabled: true, preset: hands.preset, scale: hands.scale, splitPitch: hands.splitPitch, sleeve: hands.sleeve, sleeveColor: hands.sleeveColor, lift: hands.lift, smooth: hands.smooth })}>Reset material to preset</Button></div>
          <p className="dim" style={{ fontSize: '0.82em' }}>
            The hands move from the notes: each finger presses its key at the note time, louder notes are struck from higher, and the hands travel along the keyboard.
            The fingering is Musica-Lab's best plausible guess from the notes; it is not the original performer's fingering. Performance quality uses simpler lighting.
            The hands are 3D models made in Blender; the Wireframe look is a diagnostic view of the movement only.
          </p>
        </>
      )}
    </>
  );
}

export function VisualizerPage({ go, modeSwitch }: { go: (w: Workspace) => void; modeSwitch?: ReactNode }) {
  const s = useStudio();
  const st = useSettings();
  const v = st.viz;
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<VisualizerView | null>(null);
  const dirty = useRef(true);
  const statsRef = useRef<ViewStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState(true);
  const [pos, setPos] = useState(0);
  const [stats, setStats] = useState<ViewStats | null>(null);
  /** 'loading' until the Blender piano and hands are in place, then 'ready', or the reason they could not be used */
  const [assets, setAssets] = useState<'loading' | 'ready' | string>('loading');
  const p3 = useMemo(() => view3dParams(v), [v]);
  const setStyle = (patch: Partial<View3DStyle>) => updateViz({ style3d: { ...p3.style, ...patch } });

  const theme = useMemo(() => (v.themeId === 'custom' ? customTheme(themeById('classical'), v.customAccent) : themeById(v.themeId)), [v.themeId, v.customAccent]);
  const vizSettings = useMemo(() => sharedViz(v, s.score.splitPitch), [v, s.score.splitPitch]);
  const scene = useMemo(() => prepareScene(s.playNotes, s.playTimeline, s.cc64, vizSettings, p3.range), [s.playNotes, s.playTimeline, s.cc64, vizSettings, p3.range.low, p3.range.high]); // eslint-disable-line react-hooks/exhaustive-deps

  // create / dispose the WebGL view (recreated only when quality changes: antialiasing is fixed at creation)
  useEffect(() => {
    const canvas = canvasRef.current!, stage = stageRef.current!;
    let view: VisualizerView;
    try { view = new VisualizerView(canvas, { quality: v.quality, theme, camera: v.camera, fov: v.fov, hands: p3.hands, range: p3.range, style: p3.style, cameraAdjust: p3.cameraAdjust, interactive: true }); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return; }
    setError(null);
    viewRef.current = view;
    setAssets('loading');
    void view.ready.then(() => { if (viewRef.current !== view) return; setAssets(view.assetError ?? 'ready'); dirty.current = true; });
    const fit = () => { const r = stage.getBoundingClientRect(); view.resize(r.width, r.height); dirty.current = true; };
    const ro = new ResizeObserver(fit); ro.observe(stage); fit();
    const onLost = (e: Event) => { e.preventDefault(); setError('The graphics context was lost. Switch to Reduced quality or reload.'); };
    canvas.addEventListener('webglcontextlost', onLost);
    return () => { ro.disconnect(); canvas.removeEventListener('webglcontextlost', onLost); view.dispose(); viewRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.quality]);

  useEffect(() => { const view = viewRef.current; if (!view) return; view.setScene(scene); view.setSettings(vizSettings); dirty.current = true; }, [scene, vizSettings, v.quality, error]);
  useEffect(() => { viewRef.current?.setTheme(theme); dirty.current = true; }, [theme, v.quality, error]);
  useEffect(() => { viewRef.current?.setCamera(v.camera, v.fov); dirty.current = true; }, [v.camera, v.fov, v.quality, error]);
  const strip = useMemo(() => (v.camera === 'scorekeys' ? scoreStripFor(s.playNotes, s.playTimeline, s.score) : null), [v.camera, s.playNotes, s.playTimeline, s.score]);
  useEffect(() => { viewRef.current?.setScore(strip, { split: v.scoreSplit ?? 0.4, opacity: v.scoreOpacity ?? 1, staffHighlight: v.scoreHighlight !== false, scoreOnly: !!v.scoreOnly }); dirty.current = true; }, [strip, v.scoreSplit, v.scoreOpacity, v.scoreHighlight, v.scoreOnly, v.camera, v.quality, error]);
  useEffect(() => { viewRef.current?.setCameraMotion(v.cameraMotion); dirty.current = true; }, [v.cameraMotion, v.quality, error]);
  useEffect(() => { viewRef.current?.setLook({ light: v.lightLevel ?? 1, glossy: !!v.glossyKeys }); dirty.current = true; }, [v.lightLevel, v.glossyKeys, v.themeId, v.customAccent, v.quality, error]);
  useEffect(() => { viewRef.current?.setCameraAdjust(p3.cameraAdjust); dirty.current = true; }, [p3.cameraAdjust.height, p3.cameraAdjust.distance, p3.cameraAdjust.angle, v.camera, v.fov, v.hands, v.quality, error]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { viewRef.current?.setRange(p3.range); dirty.current = true; }, [p3.range.low, p3.range.high, v.quality, error]); // eslint-disable-line react-hooks/exhaustive-deps
  const styleKey = JSON.stringify(p3.style);
  useEffect(() => { viewRef.current?.setStyle(p3.style); dirty.current = true; }, [styleKey, v.quality, error]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { viewRef.current?.setKeyboardVisible(v.showKeyboard); dirty.current = true; }, [v.showKeyboard, v.quality, error]);
  useEffect(() => {
    const view = viewRef.current; if (!view) return;
    view.setHands(p3.hands); dirty.current = true;
    // turning the hands on loads them: redraw (and report a failure) when that finishes
    if (p3.hands.enabled) void view.ready.then(() => view.handsReady).then(() => { if (viewRef.current === view) { if (view.assetError) setAssets(view.assetError); dirty.current = true; } });
  }, [v.hands, v.quality, error]); // eslint-disable-line react-hooks/exhaustive-deps

  // draw loop: the time comes from the shared playback clock (audio clock while playing); nothing here keeps its own time
  useEffect(() => {
    let raf = 0, lastT = NaN, lastUi = 0;
    const loop = (now: number) => {
      const view = viewRef.current;
      const t = s.position();
      if (view && (t !== lastT || dirty.current || view.animating)) { statsRef.current = view.renderAt(t); lastT = t; dirty.current = false; }
      if (now - lastUi > 120) { lastUi = now; setPos(t); if (st.advanced) setStats(statsRef.current); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [s, st.advanced]);

  const fullscreen = () => toggleFullscreen(stageRef.current);
  const duration = Math.max(0.1, s.durationSec);
  const speed = 2.5 / v.lookaheadSec;
  const empty = s.notes.length === 0;

  return (
    <div className="page" style={{ flexDirection: 'row', gap: 'var(--sp-3)' }}>
      <div className="viz-stage" ref={stageRef} style={{ flex: 1, minWidth: 0 }}>
        <canvas ref={canvasRef} aria-label="3D falling-note visualizer" />
        {/* With Score + keyboard the score panel fills the top of the picture: the mode buttons sit just below it, so clefs, measure
            numbers and the playhead stay readable (the panel's height is the same split the renderer uses) */}
        {modeSwitch && <div className="viz-top" style={strip ? { top: `calc(${Math.min(0.6, Math.max(0.25, v.scoreSplit ?? 0.4)) * 100}% + 12px)` } : undefined}>{modeSwitch}</div>}
        {!error && assets !== 'ready' && !empty && (
          <div className="viz-top" style={{ top: 'auto', bottom: 96, left: 16, right: 'auto' }} role="status">
            <div className={assets === 'loading' ? 'dim' : 'warn'} style={{ background: 'rgba(0,0,0,.55)', color: '#fff', padding: '6px 10px', borderRadius: 8, fontSize: '0.85em', maxWidth: 520 }}>
              {assets === 'loading' ? 'Loading the 3D piano and hands…' : `${assets} Simple shapes are shown instead; video export of 3D is blocked until the models load.`}
            </div>
          </div>
        )}
        {error && <div className="viz-fallback"><div className="stack" style={{ alignItems: 'center' }}><Icon name="alert" size="lg" /><h2>3D view unavailable</h2><p>{error}</p><Button onClick={() => updateViz({ quality: 'reduced' })}>Try reduced quality</Button></div></div>}
        {!error && empty && (
          <div className="viz-fallback"><div className="stack" style={{ alignItems: 'center' }}>
            <Icon name="visualizer" size="lg" /><h2>Nothing to visualise yet</h2>
            <p>Load notes in the Studio, or try the demo piece.</p>
            <div className="row"><Button variant="primary" icon="note" onClick={() => s.loadDemo()}>Load demo piece</Button><Button onClick={() => go('studio')}>Open Studio</Button></div>
          </div></div>
        )}
        <PlaybackBar pos={pos} panel={panel} onTogglePanel={() => setPanel(p => !p)} onFullscreen={fullscreen} />

      </div>
      {panel && (
          <aside className="card viz-panel" aria-label="Visualizer settings">
            <h2 style={{ marginBottom: 6 }}>Visualizer</h2>
            <Collapsible title="Theme" defaultOpen>
              <ThemeFamilyPicker />
              <Select label="Look" value={v.themeId} onChange={id => updateViz({ themeId: id })} options={[...THEMES.map(t => ({ value: t.id, label: t.name })), { value: 'custom', label: 'Custom colours' }]} />
              {v.themeId === 'custom' && (
                <label className="field"><span className="label">Accent colour</span><input type="color" className="input" style={{ padding: 2, width: 64 }} value={v.customAccent} onChange={e => updateViz({ customAccent: e.target.value })} /></label>
              )}
            </Collapsible>
            <Collapsible title="Camera" defaultOpen>
              <Select label="Angle" value={v.camera} onChange={c => updateViz({ camera: c as CameraPreset, fov: CAMERA_PRESETS.find(p => p.id === c)!.fov })} options={CAMERA_PRESETS.map(p => ({ value: p.id, label: p.name }))} />
              <Select label="Camera motion" value={v.cameraMotion} onChange={cameraMotion => updateViz({ cameraMotion })} options={[{ value: 'none', label: 'Still' }, { value: 'gentle', label: 'Gentle drift' }]} />
              <Slider label="Light level" value={v.lightLevel ?? 1} min={0.6} max={1.6} step={0.05} onChange={lightLevel => updateViz({ lightLevel })} format={x => `${Math.round(x * 100)}%`} />
              <Switch label="Glossy keys" checked={!!v.glossyKeys} onChange={glossyKeys => updateViz({ glossyKeys })} hint="A lacquered piano highlight on the keys." />
              {v.camera === 'scorekeys' && <>
                <Slider label="Score / keyboard balance" value={v.scoreSplit ?? 0.4} min={0.25} max={0.6} step={0.01} onChange={scoreSplit => updateViz({ scoreSplit })} format={x => `score ${Math.round(x * 100)}%`} />
                <Slider label="Score paper opacity" value={v.scoreOpacity ?? 1} min={0.3} max={1} step={0.05} onChange={scoreOpacity => updateViz({ scoreOpacity })} format={x => `${Math.round(x * 100)}%`} />
                <Switch label="Highlight the current bar" checked={v.scoreHighlight !== false} onChange={scoreHighlight => updateViz({ scoreHighlight })} />
                <Switch label="Score only (hide falling notes)" checked={!!v.scoreOnly} onChange={scoreOnly => updateViz({ scoreOnly })} hint="The keyboard stays; the score shows what is played." />
                {!s.playNotes.length && <div className="dim" style={{ fontSize: '0.84em' }}>No notes yet: the score appears when the project has notes.</div>}
                <div className="dim" style={{ fontSize: '0.84em' }}>The score uses the Sheet Music page's settings (key, voices, tuplets, hand split).</div>
              </>}
              <Slider label="Camera height" value={v.camHeight ?? 1} min={0.5} max={1.6} step={0.05} onChange={camHeight => updateViz({ camHeight })} format={x => `${Math.round(x * 100)}%`} />
              <Slider label="Camera distance" value={v.camDistance ?? 1} min={0.6} max={1.6} step={0.05} onChange={camDistance => updateViz({ camDistance })} format={x => `${Math.round(x * 100)}%`} />
              <Slider label="Camera angle (turn sideways)" value={v.camAngle ?? 0} min={-40} max={40} step={1} onChange={camAngle => updateViz({ camAngle })} format={x => `${x > 0 ? '+' : ''}${x}°`} />
              <Slider label="Perspective (field of view)" value={v.fov} min={25} max={75} onChange={fov => updateViz({ fov })} format={x => `${x}°`} />
              <p className="dim" style={{ fontSize: '0.82em' }}>Changing the angle moves the camera smoothly here; the video always uses the final position.</p>
            </Collapsible>
            <Collapsible title="Notes" defaultOpen>
              <Slider label="Fall speed" value={Number(speed.toFixed(2))} min={0.5} max={3} step={0.05} onChange={x => updateViz({ lookaheadSec: Number((2.5 / x).toFixed(3)) })} format={x => `${x.toFixed(2)}×`} />
              <Slider label="Note width" value={v.noteWidth} min={0.4} max={1} step={0.02} onChange={noteWidth => updateViz({ noteWidth })} format={x => `${Math.round(x * 100)}%`} />
              <div className="field"><span className="label">Velocity is shown as</span>
                <HandColorControls />
                <Segmented label="Velocity display" value={v.velocityMode} onChange={velocityMode => updateViz({ velocityMode })} options={[{ value: 'brightness', label: 'Colour' }, { value: 'width', label: 'Width' }, { value: 'off', label: 'Off' }]} /></div>
              <div className="field"><span className="label">Note shape</span>
                <Segmented label="Note shape" value={p3.style.noteRound} onChange={noteRound => setStyle({ noteRound })} options={[{ value: 'sharp', label: 'Sharp' }, { value: 'soft', label: 'Soft' }, { value: 'round', label: 'Round' }]} /></div>
              <Slider label="Note depth" value={p3.style.noteDepth} min={0.1} max={0.9} step={0.02} onChange={noteDepth => setStyle({ noteDepth })} format={x => x.toFixed(2)} />
              <Slider label="Note glow" value={p3.style.noteGlow} min={0} max={1.5} step={0.05} onChange={noteGlow => setStyle({ noteGlow })} format={x => `${Math.round(x * 100)}%`} />
              <Slider label="Note opacity" value={p3.style.noteOpacity} min={0.3} max={1} step={0.05} onChange={noteOpacity => setStyle({ noteOpacity })} format={x => `${Math.round(x * 100)}%`} />
            </Collapsible>
            <Collapsible title="Lighting">
              <Slider label="Ambient light" value={p3.style.ambient} min={0.3} max={1.8} step={0.05} onChange={ambient => setStyle({ ambient })} format={x => `${Math.round(x * 100)}%`} />
              <Slider label="Key light" value={p3.style.keyLight} min={0.3} max={1.8} step={0.05} onChange={keyLight => setStyle({ keyLight })} format={x => `${Math.round(x * 100)}%`} />
              <Slider label="Reflections" value={p3.style.reflection} min={0} max={1.5} step={0.05} onChange={reflection => setStyle({ reflection })} format={x => `${Math.round(x * 100)}%`} />
              <p className="dim" style={{ fontSize: '0.82em' }}>Reflections and coloured rim light need Balanced quality or higher. Shadow darkness is set with shadows in the Video Renderer.</p>
            </Collapsible>
            <Collapsible title="Sustain pedal" defaultOpen>
              <div className="field"><span className="label">Show sustain</span>
                <Segmented label="Visual sustain" value={v.visualSustain} onChange={visualSustain => updateViz({ visualSustain })} options={[{ value: 'off', label: 'Off' }, { value: 'cc64', label: 'From CC64' }, { value: 'simulated', label: 'Simulated' }]} /></div>
              <p className="dim" style={{ fontSize: '0.82em' }}>
                {v.visualSustain === 'cc64' ? 'Follows the recorded pedal events. ' : v.visualSustain === 'simulated' ? 'Estimated hold for long notes. Not from the performance. ' : 'No pedal shown. '}
                This only changes what you see. Audio sustain and the MIDI data are not affected.
              </p>
            </Collapsible>
            <Collapsible title="3D hands">
              <HandsControls hands={normalizeHands(v.hands)} onChange={hands => updateViz({ hands })} />
            </Collapsible>
            <Collapsible title="Piano and quality">
              <Switch label="Show piano keys" checked={v.showKeyboard} onChange={showKeyboard => updateViz({ showKeyboard })} />
              <Select label="Keyboard size" value={v.keyboard ?? '88'} onChange={keyboard => updateViz({ keyboard })} options={[...KEYBOARD_PRESETS.map(k => ({ value: k.id, label: k.name })), { value: 'custom' as KeyboardPreset, label: 'Custom range' }]} />
              {v.keyboard === 'custom' && <>
                <Slider label="Lowest key" value={p3.range.low} min={0} max={115} step={1} onChange={keyLow => updateViz({ keyLow, keyHigh: Math.max(p3.range.high, keyLow + 11) })} format={x => `${pitchName(x)} (${x})`} />
                <Slider label="Highest key" value={p3.range.high} min={11} max={127} step={1} onChange={keyHigh => updateViz({ keyHigh, keyLow: Math.min(p3.range.low, keyHigh - 11) })} format={x => `${pitchName(x)} (${x})`} />
              </>}
              <div className="dim" style={{ fontSize: '0.82em' }}>{rangeKeyCount(p3.range)} keys, {pitchName(p3.range.low)} to {pitchName(p3.range.high)}. Notes outside the range are not drawn; the sound is not changed.</div>
              <Select label="Piano case" value={p3.style.caseStyle} onChange={caseStyle => setStyle({ caseStyle })} options={[{ value: 'auto', label: 'Follow the theme' }, { value: 'ebony', label: 'Polished ebony' }, { value: 'satin', label: 'Satin black' }, { value: 'walnut', label: 'Walnut' }, { value: 'white', label: 'Polished white' }]} />
              <div className="field"><span className="label">White keys</span>
                <Segmented label="White key finish" value={p3.style.whiteFinish} onChange={whiteFinish => setStyle({ whiteFinish })} options={[{ value: 'ivory', label: 'Ivory' }, { value: 'bright', label: 'Bright' }, { value: 'matte', label: 'Matte' }]} /></div>
              <div className="field"><span className="label">Black keys</span>
                <Segmented label="Black key finish" value={p3.style.blackFinish} onChange={blackFinish => setStyle({ blackFinish })} options={[{ value: 'gloss', label: 'Gloss' }, { value: 'satin', label: 'Satin' }, { value: 'matte', label: 'Matte' }]} /></div>
              <Slider label="Pressed key glow" value={p3.style.keyGlow} min={0} max={1} step={0.05} onChange={keyGlow => setStyle({ keyGlow })} format={x => `${Math.round(x * 100)}%`} />
              <div className="row"><Button size="sm" onClick={() => updateViz({ style3d: { ...DEFAULT_STYLE } })}>Reset piano, notes and lighting</Button></div>
              <div className="field"><span className="label">Rendering quality</span>
                <Segmented label="Quality" value={v.quality} onChange={q => updateViz({ quality: q as Quality })} options={QUALITY_LEVELS.map(q => ({ value: q.id, label: q.name }))} /></div>
              <p className="dim" style={{ fontSize: '0.82em' }}>{QUALITY_LEVELS.find(q => q.id === v.quality)?.hint}</p>
            </Collapsible>
            {st.advanced && (
              <Collapsible title="Diagnostics" defaultOpen>
                <div className="dim">Visible notes {stats?.visibleNotes ?? 0}{stats?.truncated ? ' (truncated at capacity)' : ''}</div>
                <div className="dim">Draw calls {stats?.drawCalls ?? 0} · triangles {stats?.triangles ?? 0}</div>
                <div className="dim">Scene length {scene.durationSec.toFixed(2)} s · clock: audio</div>
              </Collapsible>
            )}
          </aside>
        )}
    </div>
  );
}
