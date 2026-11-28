import { DEFAULT_EFFECTS, EQ_PRESETS, REVERB_PRESETS, eqPreset, effectsActive, type EffectSettings, type ReverbType } from '@musica-lab/instruments';
import { Button, Collapsible, Segmented, Select, Slider, Switch } from '../ui/kit';
import { useStudio } from '../state/studio';

const db = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
const hz = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} kHz` : `${Math.round(v)} Hz`);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const BAND_NAMES = ['Low', 'Low-mid', 'Mid', 'High-mid', 'High'];

/**
 * Sound: EQ, reverb and optional effects, plus fine tuning. The same settings shape live playback, live keys and the audio of exported
 * videos (one renderer, see packages/instruments/src/effects.ts). Everything is optional and bypassable; the recording is never changed.
 */
export function SoundMixer() {
  const s = useStudio();
  const fx = s.effects;
  const set = (patch: Partial<EffectSettings>) => s.setEffects({ ...fx, ...patch });
  const part = <K extends keyof EffectSettings>(k: K, patch: Partial<EffectSettings[K]>) => set({ [k]: { ...(fx[k] as object), ...patch }, ...((patch as { enabled?: boolean }).enabled === true ? { enabled: true } : {}) } as Partial<EffectSettings>);
  const band = (i: number, patch: Partial<EffectSettings['eq']['bands'][number]>) => { const bands = fx.eq.bands.map((b, j) => (j === i ? { ...b, ...patch } : b)) as EffectSettings['eq']['bands']; part('eq', { bands, preset: 'Custom', enabled: true }); };
  return (
    <div className="card card-pad stack" aria-labelledby="sound-h">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 id="sound-h">Sound</h2>
        <span className={`chip ${effectsActive(fx) ? 'ok' : ''}`} role="status">{effectsActive(fx) ? 'Effects on' : 'Effects off (dry sound)'}</span>
      </div>
      <p className="dim" style={{ fontSize: '0.86em' }}>Shapes playback, the keys you play live and the sound of exported videos alike. Your notes are never changed. Applies to the sampled instruments (not the basic test tone).</p>
      <Switch label="Use effects" checked={fx.enabled} onChange={enabled => set({ enabled })} hint="Master switch. Moving a control or switching an effect on turns this on for you; off = the instruments exactly as they were." />

      <Collapsible title="Equalizer" defaultOpen>
        <Switch label="EQ on" checked={fx.eq.enabled} onChange={enabled => part('eq', { enabled })} />
        <div className="field"><span className="label">Preset</span>
          <div className="row">{Object.keys(EQ_PRESETS).map(name => <Button key={name} size="sm" variant={fx.eq.preset === name ? 'primary' : undefined} aria-pressed={fx.eq.preset === name} onClick={() => part('eq', { preset: name, bands: eqPreset(name), enabled: true })}>{name}</Button>)}</div>
        </div>
        <p className="dim" style={{ fontSize: '0.82em' }}>A band is heard only when its gain is above or below 0 dB: frequency and width shape that boost or cut.</p>
        {fx.eq.bands.map((b, i) => (
          <div key={i} className="stack" style={{ gap: 2 }}>
            <Slider label={`${BAND_NAMES[i]} gain`} value={b.gainDb} min={-12} max={12} step={0.5} onChange={gainDb => band(i, { gainDb })} format={db} />
            <div className="row" style={{ gap: 12 }}>
              <div className="grow"><Slider label={`${BAND_NAMES[i]} frequency`} value={b.freq} min={i === 0 ? 30 : i === 4 ? 2000 : 80} max={i === 0 ? 500 : i === 4 ? 16000 : 12000} step={i === 0 ? 5 : 10} onChange={freq => band(i, { freq })} format={hz} /></div>
              <div className="grow"><Slider label={`${BAND_NAMES[i]} width (Q)`} value={b.q} min={0.3} max={4} step={0.1} onChange={q => band(i, { q })} format={v => v.toFixed(1)} /></div>
            </div>
          </div>
        ))}
      </Collapsible>

      <Collapsible title="Reverb" defaultOpen>
        <Switch label="Reverb on" checked={fx.reverb.enabled} onChange={enabled => part('reverb', { enabled })} />
        <Segmented label="Space" value={fx.reverb.type} onChange={(type: ReverbType) => { const { label: _l, ...p } = REVERB_PRESETS[type]; part('reverb', { type, ...p, enabled: true }); }} options={(Object.keys(REVERB_PRESETS) as ReverbType[]).map(k => ({ value: k, label: REVERB_PRESETS[k].label }))} />
        <Slider label="Wet / dry" value={fx.reverb.mix} min={0} max={1} step={0.01} onChange={mix => part('reverb', { mix, enabled: true })} format={pct} />
        <Slider label="Decay" value={fx.reverb.decay} min={0.2} max={8} step={0.1} onChange={decay => part('reverb', { decay, enabled: true })} format={v => `${v.toFixed(1)} s`} />
        <Slider label="Size" value={fx.reverb.size} min={0} max={1} step={0.01} onChange={size => part('reverb', { size, enabled: true })} format={pct} />
        <Slider label="Pre-delay" value={fx.reverb.preDelayMs} min={0} max={150} step={1} onChange={preDelayMs => part('reverb', { preDelayMs, enabled: true })} format={v => `${v} ms`} />
        <Slider label="Damping (darker tail)" value={fx.reverb.damping} min={0} max={1} step={0.01} onChange={damping => part('reverb', { damping, enabled: true })} format={pct} />
      </Collapsible>

      <Collapsible title="More effects">
        <Switch label="Compressor" checked={fx.compressor.enabled} onChange={enabled => part('compressor', { enabled })} hint="Evens out loud and soft passages." />
        {fx.compressor.enabled && <>
          <Slider label="Threshold" value={fx.compressor.thresholdDb} min={-48} max={0} step={1} onChange={thresholdDb => part('compressor', { thresholdDb })} format={db} />
          <Slider label="Ratio" value={fx.compressor.ratio} min={1} max={12} step={0.5} onChange={ratio => part('compressor', { ratio })} format={v => `${v.toFixed(1)} : 1`} />
          <Slider label="Attack" value={fx.compressor.attackMs} min={0.5} max={100} step={0.5} onChange={attackMs => part('compressor', { attackMs })} format={v => `${v} ms`} />
          <Slider label="Release" value={fx.compressor.releaseMs} min={20} max={1000} step={10} onChange={releaseMs => part('compressor', { releaseMs })} format={v => `${v} ms`} />
          <Slider label="Make-up gain" value={fx.compressor.makeupDb} min={0} max={12} step={0.5} onChange={makeupDb => part('compressor', { makeupDb })} format={db} />
        </>}
        <Switch label="Chorus" checked={fx.chorus.enabled} onChange={enabled => part('chorus', { enabled })} />
        {fx.chorus.enabled && <>
          <Slider label="Chorus rate" value={fx.chorus.rateHz} min={0.1} max={3} step={0.05} onChange={rateHz => part('chorus', { rateHz })} format={v => `${v.toFixed(2)} Hz`} />
          <Slider label="Chorus depth" value={fx.chorus.depthMs} min={0.5} max={8} step={0.1} onChange={depthMs => part('chorus', { depthMs })} format={v => `${v.toFixed(1)} ms`} />
          <Slider label="Chorus mix" value={fx.chorus.mix} min={0} max={1} step={0.01} onChange={mix => part('chorus', { mix })} format={pct} />
        </>}
        <Switch label="Delay (echo)" checked={fx.delay.enabled} onChange={enabled => part('delay', { enabled })} />
        {fx.delay.enabled && <>
          <Slider label="Delay time" value={fx.delay.timeMs} min={40} max={1500} step={10} onChange={timeMs => part('delay', { timeMs })} format={v => `${v} ms`} />
          <Slider label="Feedback" value={fx.delay.feedback} min={0} max={0.85} step={0.01} onChange={feedback => part('delay', { feedback })} format={pct} />
          <Slider label="Delay mix" value={fx.delay.mix} min={0} max={1} step={0.01} onChange={mix => part('delay', { mix })} format={pct} />
        </>}
        <Switch label="Filters" checked={fx.filters.enabled} onChange={enabled => part('filters', { enabled })} hint="High-pass removes rumble, low-pass softens the top." />
        {fx.filters.enabled && <>
          <Slider label="High-pass" value={fx.filters.highpassHz} min={10} max={400} step={5} onChange={highpassHz => part('filters', { highpassHz })} format={hz} />
          <Slider label="Low-pass" value={fx.filters.lowpassHz} min={2000} max={20000} step={100} onChange={lowpassHz => part('filters', { lowpassHz })} format={hz} />
        </>}
        <Switch label="Limiter" checked={fx.limiter.enabled} onChange={enabled => part('limiter', { enabled })} hint="Stops peaks from going above the ceiling." />
        {fx.limiter.enabled && <Slider label="Ceiling" value={fx.limiter.ceilingDb} min={-6} max={0} step={0.1} onChange={ceilingDb => part('limiter', { ceilingDb })} format={db} />}
        <Slider label="Master gain" value={fx.masterGainDb} min={-12} max={6} step={0.5} onChange={masterGainDb => set({ masterGainDb, enabled: true })} format={db} />
      </Collapsible>

      <Collapsible title="Pitch">
        <p className="dim" style={{ fontSize: '0.84em' }}>Three different things: <b>Transpose</b> (Studio, +1 / −1, undoable) moves the notes themselves. <b>Fine tuning</b> retunes the instruments by cents without touching the notes. <b>Pitch shift</b> changes the finished sound after the instruments, like a studio pitch shifter.</p>
        <Slider label="Fine tuning" value={s.fineTuneCents} min={-100} max={100} step={1} onChange={c => s.setFineTune(c)} format={v => `${v > 0 ? '+' : ''}${v} cents`} />
        <Select label="Reference" value={String(s.fineTuneCents)} onChange={v => s.setFineTune(Number(v))} options={[{ value: '0', label: 'A = 440 Hz (standard)' }, { value: '-32', label: 'A = 432 Hz (−32 cents)' }, { value: '8', label: 'A = 442 Hz (+8 cents)' }, ...(['0', '-32', '8'].includes(String(s.fineTuneCents)) ? [] : [{ value: String(s.fineTuneCents), label: `Custom (${s.fineTuneCents} cents)` }])]} />
        <Switch label="Pitch shift (finished sound)" checked={fx.pitch.enabled} onChange={enabled => part('pitch', { enabled })} hint="Off = bypassed." />
        {fx.pitch.enabled && <>
          <Slider label="Shift" value={fx.pitch.semitones} min={-12} max={12} step={1} onChange={semitones => part('pitch', { semitones })} format={v => `${v > 0 ? '+' : ''}${v} semitone${Math.abs(v) === 1 ? '' : 's'}`} />
          <Slider label="Fine shift" value={fx.pitch.cents} min={-100} max={100} step={1} onChange={cents => part('pitch', { cents })} format={v => `${v > 0 ? '+' : ''}${v} cents`} />
          <Segmented label="Quality" value={fx.pitch.quality} onChange={(quality: 'standard' | 'smooth') => part('pitch', { quality })} options={[{ value: 'standard', label: 'Standard (clearer attacks)' }, { value: 'smooth', label: 'Smooth (long notes)' }]} />
          <Slider label="Wet / dry" value={fx.pitch.mix} min={0} max={1} step={0.01} onChange={mix => part('pitch', { mix })} format={pct} />
          <Button size="sm" variant="ghost" onClick={() => part('pitch', { ...DEFAULT_EFFECTS.pitch })}>Reset pitch shift</Button>
          <p className="dim" style={{ fontSize: '0.82em' }}>Duration is always kept (a tape-style speed change would break sync with the picture). Playback and exported videos are compensated so the sound is not late; attacks are spread over a few milliseconds, and live keys are about 20 ms later while the shift is on.</p>
        </>}
      </Collapsible>

      <div className="row"><Button size="sm" variant="ghost" onClick={() => { s.setEffects(structuredClone(DEFAULT_EFFECTS)); s.setFineTune(0); }}>Reset sound to dry</Button></div>
    </div>
  );
}
