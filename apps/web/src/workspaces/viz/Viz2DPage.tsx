import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useEditorValue } from '../../state/editorView';
import { DEFAULT_2D, FallingNotes2D, PERF, THEMES_2D, newCustomTheme, prepareScene, resolveTheme2D, type Theme2D, type Viz2DSettings } from '@musica-lab/visualizer';
import { Button, Collapsible, Segmented, Select, Slider, Switch } from '../../ui/kit';
import { Icon } from '../../ui/icons';
import { useStudio } from '../../state/studio';
import { deleteCustomTheme, resetViz2d, saveCustomTheme, updateViz, updateViz2d, useSettings, type Workspace } from '../../state/settings';
import { PlaybackBar } from './PlaybackBar';
import { sharedViz } from '../../state/vizShared';
import { HandColorControls } from './HandColors';
import { ThemeFamilyPicker } from '../ThemeFamilyPicker';
import { toggleFullscreen } from './fullscreen';

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function Viz2DPage({ go, modeSwitch }: { go: (w: Workspace) => void; modeSwitch: ReactNode }) {
  const s = useStudio();
  const st = useSettings();
  const v = st.viz, v2 = st.viz2d;
  const stageRef = useRef<HTMLDivElement>(null);
  const colRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<FallingNotes2D | null>(null);
  const dirty = useRef(true);
  const [panel, setPanel] = useState(true);
  const [pos, setPos] = useState(0);
  const [draft, setDraft] = useEditorValue('themeDraft'); // custom theme being edited (live preview)

  const savedTheme = useMemo(() => resolveTheme2D(v2.themeId, st.customThemes2d), [v2.themeId, st.customThemes2d]);
  const theme = draft ?? savedTheme;
  const shared = useMemo(() => sharedViz(v, s.score.splitPitch), [v, s.score.splitPitch]);
  const scene = useMemo(() => prepareScene(s.playNotes, s.playTimeline, s.cc64, shared), [s.playNotes, s.playTimeline, s.cc64, shared]);

  // one renderer per canvas; disposed on unmount
  useEffect(() => {
    const canvas = canvasRef.current!, stage = stageRef.current!;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const r = new FallingNotes2D(ctx);
    rendererRef.current = r;
    const fit = () => { const b = stage.getBoundingClientRect(); r.resize(b.width, b.height, window.devicePixelRatio || 1); canvas.style.width = `${b.width}px`; canvas.style.height = `${b.height}px`; dirty.current = true; };
    const ro = new ResizeObserver(fit); ro.observe(stage); fit();
    return () => { ro.disconnect(); r.dispose(); rendererRef.current = null; };
  }, []);

  useEffect(() => { const r = rendererRef.current; if (!r) return; r.setScene(scene); dirty.current = true; }, [scene]);
  useEffect(() => {
    const r = rendererRef.current; if (!r) return;
    r.setSettings(v2, shared);
    const stage = stageRef.current!; const b = stage.getBoundingClientRect(); r.resize(b.width, b.height, window.devicePixelRatio || 1); // dpr cap follows the performance preset
    dirty.current = true;
  }, [v2, shared]);
  useEffect(() => { rendererRef.current?.setTheme(theme); dirty.current = true; }, [theme]);

  // draw loop: time comes only from the shared playback (audio) clock
  useEffect(() => {
    let raf = 0, lastT = NaN, lastDraw = 0, lastUi = 0;
    const loop = (now: number) => {
      const r = rendererRef.current;
      const t = s.position();
      const minGap = v2.fpsPreference === '30' ? 1000 / 30 - 2 : v2.fpsPreference === '60' ? 1000 / 60 - 2 : 0;
      if (r && (t !== lastT || dirty.current) && now - lastDraw >= minGap) { r.renderAt(t); lastT = t; lastDraw = now; dirty.current = false; }
      if (now - lastUi > 120) { lastUi = now; setPos(t); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [s, v2.fpsPreference]);

  const fullscreen = () => toggleFullscreen(colRef.current);
  const set = (p: Partial<Viz2DSettings>) => updateViz2d(p);
  const empty = s.notes.length === 0;
  const speed = 2.5 / v.lookaheadSec;
  const themeOptions = [...THEMES_2D.map(t => ({ value: t.id, label: t.name })), ...st.customThemes2d.map(t => ({ value: t.id, label: `${t.name} (custom)` }))];

  const beginDraft = (base: Theme2D, editing: boolean) => setDraft(editing ? { ...base, palette: [...base.palette] } : newCustomTheme(base, 'My theme', `custom-${Date.now().toString(36)}`));
  const patchDraft = (p: Partial<Theme2D>) => setDraft(d => (d ? { ...d, ...p } : d));
  const colorField = (label: string, key: 'bgTop' | 'bgBottom' | 'whiteKey' | 'blackKey' | 'accent' | 'glow' | 'grid') => (
    <label className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}><span>{label}</span>
      <input type="color" aria-label={label} value={draft![key]} onChange={e => patchDraft({ [key]: e.target.value } as Partial<Theme2D>)} style={{ width: 40, height: 26, padding: 0, border: '1px solid var(--border-strong)', background: 'transparent', borderRadius: 6 }} /></label>
  );

  return (
    <div className="page" style={{ flexDirection: 'row', gap: 'var(--sp-3)' }}>
      <div className="viz-col" ref={colRef}>
      <div className="viz-stage" ref={stageRef} style={{ flex: 1, minWidth: 0 }}>
        <canvas ref={canvasRef} aria-label="2D falling-note visualizer" />
        <div className="viz-top">{modeSwitch}
          <select className="select" aria-label="Visualizer theme" style={{ height: 32 }} value={draft ? '' : v2.themeId} onChange={e => { setDraft(null); set({ themeId: e.target.value }); }}>
            {draft && <option value="">{draft.name} (editing)</option>}
            {themeOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        {empty && (
          <div className="viz-fallback"><div className="stack" style={{ alignItems: 'center' }}>
            <Icon name="visualizer" size="lg" /><h2>Nothing to visualise yet</h2><p>Load notes in the Studio, or try the demo piece.</p>
            <div className="row"><Button variant="primary" icon="note" onClick={() => s.loadDemo()}>Load demo piece</Button><Button onClick={() => go('studio')}>Open Studio</Button></div>
          </div></div>
        )}
      </div>
      <PlaybackBar docked pos={pos} panel={panel} onTogglePanel={() => setPanel(p => !p)} onFullscreen={fullscreen} />
      </div>

      {panel && (
        <aside className="card viz-panel" aria-label="2D visualizer settings">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}><h2>2D Classic</h2><Button size="sm" variant="ghost" onClick={() => { resetViz2d(); setDraft(null); }} title="Restores the 2D options to their defaults. Saved custom themes are kept.">Reset to default</Button></div>

          <Collapsible title="Appearance" defaultOpen>
            <ThemeFamilyPicker />
            <Select label="Theme" value={draft ? '' : v2.themeId} onChange={id => { setDraft(null); set({ themeId: id }); }} options={[...(draft ? [{ value: '', label: `${draft.name} (editing)` }] : []), ...themeOptions]} />
            <Select label="Background" value={v2.background} onChange={background => set({ background })} options={[
              { value: 'theme', label: 'From theme' }, { value: 'charcoal', label: 'Deep charcoal' }, { value: 'black', label: 'Pure black' }, { value: 'gradient', label: 'Subtle gradient' },
              { value: 'blue', label: 'Dark blue ambience' }, { value: 'purple', label: 'Soft purple ambience' }, { value: 'aurora', label: 'Aurora' }, { value: 'grid', label: 'Minimal grid' }, { value: 'custom', label: 'Custom colour' }]} />
            {v2.background === 'custom' && <label className="row" style={{ justifyContent: 'space-between' }}><span>Background colour</span><input type="color" aria-label="Background colour" value={v2.bgCustom} onChange={e => set({ bgCustom: e.target.value })} style={{ width: 40, height: 26, padding: 0 }} /></label>}
            <HandColorControls />
            <Select label="Note colours" value={v2.colorMode} onChange={colorMode => set({ colorMode })} options={[{ value: 'pitch', label: 'By pitch (theme palette)' }, { value: 'velocity', label: 'By velocity' }, { value: 'channel', label: 'By track / channel' }, { value: 'single', label: 'Single colour' }]} />
            <div className="field"><span className="label">Note style</span><Segmented label="Note style" value={v2.noteStyle} onChange={noteStyle => set({ noteStyle })} options={[{ value: 'gradient', label: 'Gradient' }, { value: 'solid', label: 'Solid' }, { value: 'glass', label: 'Glass' }]} /></div>
            <Slider label="Note opacity" value={v2.noteOpacity} min={0.3} max={1} step={0.01} onChange={noteOpacity => set({ noteOpacity })} format={pct} />
            <Slider label="Note width" value={v2.noteWidth} min={0.5} max={1} step={0.01} onChange={noteWidth => set({ noteWidth })} format={pct} />
            <Slider label="Rounded corners" value={v2.cornerRadius} min={0} max={14} onChange={cornerRadius => set({ cornerRadius })} format={x => `${x} px`} />
            <Switch label="Vertical grid lines" checked={v2.gridVisible} onChange={gridVisible => set({ gridVisible })} />
            {v2.gridVisible && <Slider label="Grid visibility" value={v2.gridOpacity} min={0.1} max={1} step={0.05} onChange={gridOpacity => set({ gridOpacity })} format={pct} />}
            <Switch label="Velocity changes brightness" checked={v2.velocityIntensity} onChange={velocityIntensity => set({ velocityIntensity })} />
            <Switch label="Velocity changes note width" checked={v2.velocityWidth} onChange={velocityWidth => set({ velocityWidth })} />
          </Collapsible>

          <Collapsible title="Custom theme">
            {!draft ? (
              <>
                <p className="dim" style={{ fontSize: '0.84em' }}>Start from the current theme, change any colour with a live preview, then save it on this device.</p>
                <div className="row"><Button size="sm" onClick={() => beginDraft(savedTheme, false)}>New from current</Button>
                  {!savedTheme.builtin && <><Button size="sm" onClick={() => beginDraft(savedTheme, true)}>Edit</Button><Button size="sm" variant="danger" onClick={() => deleteCustomTheme(savedTheme.id)}>Delete</Button></>}</div>
              </>
            ) : (
              <>
                <label className="field"><span className="label">Name</span><input className="input" type="text" value={draft.name} maxLength={32} onChange={e => patchDraft({ name: e.target.value })} /></label>
                {colorField('Background top', 'bgTop')}{colorField('Background bottom', 'bgBottom')}
                <label className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}><span>Note colour (low)</span><input type="color" aria-label="Note colour low" value={draft.palette[0]!} onChange={e => patchDraft({ palette: [e.target.value, draft.palette[draft.palette.length - 1]!] })} style={{ width: 40, height: 26, padding: 0 }} /></label>
                <label className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}><span>Note colour (high)</span><input type="color" aria-label="Note colour high" value={draft.palette[draft.palette.length - 1]!} onChange={e => patchDraft({ palette: [draft.palette[0]!, e.target.value] })} style={{ width: 40, height: 26, padding: 0 }} /></label>
                {colorField('White keys', 'whiteKey')}{colorField('Black keys', 'blackKey')}{colorField('Accent', 'accent')}{colorField('Glow', 'glow')}{colorField('Grid', 'grid')}
                <p className="dim" style={{ fontSize: '0.84em' }}>Grid visibility and note opacity are in Appearance. Colours are saved only in this browser.</p>
                <div className="row"><Button size="sm" variant="primary" onClick={() => { const t = { ...draft, name: draft.name.trim() || 'My theme', noteSoft: draft.palette[0]!, noteLoud: draft.palette[draft.palette.length - 1]! }; saveCustomTheme(t); set({ themeId: t.id }); setDraft(null); s.toast('success', `Saved theme "${t.name}".`); }}>Save theme</Button><Button size="sm" onClick={() => setDraft(null)}>Cancel</Button></div>
              </>
            )}
          </Collapsible>

          <Collapsible title="Animation">
            <Slider label="Falling-note speed" value={Number(speed.toFixed(2))} min={0.5} max={3} step={0.05} onChange={x => updateViz({ lookaheadSec: Number((2.5 / x).toFixed(3)) })} format={x => `${x.toFixed(2)}×`} />
            <Slider label="Approach distance" value={v2.fallSpan} min={0.5} max={1} step={0.05} onChange={fallSpan => set({ fallSpan })} format={pct} />
            <Switch label="Key glow" checked={v2.keyGlow} onChange={keyGlow => set({ keyGlow })} />
            <Switch label="Impact glow" checked={v2.impactGlow} onChange={impactGlow => set({ impactGlow })} />
            <Switch label="Ambient background motion" hint="Moves with the music time; stays still when paused" checked={v2.ambient} onChange={ambient => set({ ambient })} />
            <Switch label="Background gradient animation" checked={v2.gradientAnim} onChange={gradientAnim => set({ gradientAnim })} />
          </Collapsible>

          <Collapsible title="Piano">
            <Switch label="Show keyboard" checked={v2.showKeyboard} onChange={showKeyboard => set({ showKeyboard })} />
            <Select label="Visible range" value={v2.range} onChange={range => set({ range })} options={[{ value: 'full', label: 'Full piano (88 keys)' }, { value: '76', label: '76 keys' }, { value: '61', label: '61 keys' }, { value: '49', label: '49 keys' }, { value: 'fit', label: 'Fit to the music' }]} />
            <Select label="Note names" value={v2.labels} onChange={labels => set({ labels })} options={[{ value: 'octaves', label: 'Octave labels (C)' }, { value: 'all', label: 'All white keys' }, { value: 'allkeys', label: 'All keys (white and black)' }, { value: 'off', label: 'None' }]} />
            <Switch label="Names on falling notes" checked={v2.noteNames} onChange={noteNames => set({ noteNames })} />
            {v2.noteNames && <Slider label="Falling-note name size" value={v2.noteNameSize} min={0.7} max={2} step={0.1} onChange={noteNameSize => set({ noteNameSize })} format={pct} />}
            <Slider label="Keyboard height" value={v2.keyboardHeight} min={0.08} max={0.32} step={0.01} onChange={keyboardHeight => set({ keyboardHeight })} format={pct} />
            <Slider label="Key press depth" value={v2.keyDepth} min={0} max={1} step={0.05} onChange={keyDepth => set({ keyDepth })} format={pct} />
          </Collapsible>

          <Collapsible title="Effects">
            <p className="dim" style={{ fontSize: '0.84em' }}>Each effect is independent. A calm look is the default.</p>
            <Slider label="Soft glow" value={v2.glow} min={0} max={1} step={0.05} onChange={glow => set({ glow })} format={pct} />
            <Slider label="Bloom" value={v2.bloom} min={0} max={1} step={0.05} onChange={bloom => set({ bloom })} format={pct} />
            <Slider label="Light beams" value={v2.lightBeams ?? 0} min={0} max={1} step={0.05} onChange={lightBeams => set({ lightBeams })} format={pct} />
            <Slider label="Particles" value={v2.particles} min={0} max={1} step={0.05} onChange={particles => set({ particles })} format={pct} />
            <Slider label="Note trails" value={v2.trails} min={0} max={1} step={0.05} onChange={trails => set({ trails })} format={pct} />
            <Slider label="Motion blur" value={v2.motionBlur} min={0} max={1} step={0.05} onChange={motionBlur => set({ motionBlur })} format={pct} />
            <Switch label="Impact ripples" checked={v2.ripple} onChange={ripple => set({ ripple })} />
          </Collapsible>

          <Collapsible title="Sustain pedal" defaultOpen>
            <div className="field"><span className="label">Visual sustain</span>
              <Segmented label="Visual sustain" value={v.visualSustain} onChange={visualSustain => updateViz({ visualSustain })} options={[{ value: 'off', label: 'Off' }, { value: 'simulated', label: 'On' }, { value: 'cc64', label: 'Respect CC64' }]} /></div>
            <Select label="Sustained notes look" value={v2.sustainStyle} onChange={sustainStyle => set({ sustainStyle })} options={[{ value: 'tail', label: 'Fading tail' }, { value: 'dim', label: 'Dimmed bar' }, { value: 'outline', label: 'Dashed outline' }, { value: 'solid', label: 'Solid bar' }, { value: 'glow', label: 'Soft glow' }, { value: 'ribbon', label: 'Thin ribbon' }, { value: 'rails', label: 'Twin rails' }, { value: 'stripes', label: 'Stripes' }, { value: 'dots', label: 'Dotted trail' }, { value: 'beads', label: 'Beads' }, { value: 'wave', label: 'Wave' }, { value: 'comet', label: 'Comet point' }]} />
            <Slider label="Sustain width" value={v2.sustainWidth ?? 1} min={0.2} max={1.4} step={0.05} onChange={sustainWidth => set({ sustainWidth })} format={x => `${Math.round(x * 100)}%`} />
            <Slider label="Sustain length" value={v2.sustainLength ?? 1} min={0.05} max={1} step={0.05} onChange={sustainLength => set({ sustainLength })} format={x => `${Math.round(x * 100)}%`} />
            <Slider label="Sustain size (pattern / thickness)" value={v2.sustainSize ?? 1} min={0.5} max={2.5} step={0.05} onChange={sustainSize => set({ sustainSize })} format={x => `${Math.round(x * 100)}%`} />
            <Slider label="Sustain strength" value={v2.sustainOpacity ?? 1} min={0.2} max={1.5} step={0.05} onChange={sustainOpacity => set({ sustainOpacity })} format={x => `${Math.round(x * 100)}%`} />
            <p className="dim" style={{ fontSize: '0.82em' }}>{v.visualSustain === 'cc64' ? 'Follows the recorded pedal events (CC64). ' : v.visualSustain === 'simulated' ? 'On: an estimated hold for long notes, not taken from the performance. ' : 'No pedal shown. '}Held, pedal-held and released notes are drawn differently. This only changes what you see; audio and MIDI data are untouched.</p>
          </Collapsible>

          <Collapsible title="Performance">
            <div className="field"><span className="label">Preset</span>
              <Segmented label="Performance preset" value={v2.performance} onChange={performance => set({ performance })} options={[{ value: 'low', label: 'Battery' }, { value: 'balanced', label: 'Balanced' }, { value: 'high', label: 'High' }, { value: 'ultra', label: 'Ultra' }]} /></div>
            <Switch label="Reduced-effects mode" hint="Keeps notes and keys; drops costly effects" checked={v2.reducedEffects} onChange={reducedEffects => set({ reducedEffects })} />
            <Select label="Frame-rate preference" value={v2.fpsPreference} onChange={fpsPreference => set({ fpsPreference })} options={[{ value: 'auto', label: 'Match the display' }, { value: '60', label: 'Up to 60 per second' }, { value: '30', label: 'Up to 30 per second' }]} />
            <p className="dim" style={{ fontSize: '0.82em' }}>Resolution cap {PERF[v2.performance].dprCap}×, glow layers {PERF[v2.performance].glowLayers}, particle limit {PERF[v2.performance].particleCap}. Effects never change timing.</p>
            {v2.performance === 'ultra' && <p className="dim" style={{ fontSize: '0.82em' }}>Ultra may be slow on older graphics cards.</p>}
            <Button size="sm" onClick={() => set({ performance: DEFAULT_2D.performance, reducedEffects: false, fpsPreference: 'auto' })}>Default performance</Button>
          </Collapsible>
        </aside>
      )}
    </div>
  );
}
