import { useEffect, useMemo, useState } from 'react';
import { CAMERA_PRESETS, HAND_PRESETS, QUALITY_LEVELS, normalizeHands, pitchName, planExport2D, rangeKeyCount, resolveTheme2D, THEMES, THEMES_2D, type Quality, type ShadowQuality } from '@musica-lab/visualizer';
import { EXPORT_FPS, RESOLUTIONS, clampCustomSize, gpuMaxFrame, sizeSupported, type ExportFps } from '../export/formats';
import { view3dParams } from '../state/view3d';
import { Button, Collapsible, EmptyState, Segmented, Select, Slider } from '../ui/kit';
import { Icon } from '../ui/icons';
import { isDesktop, updateViz, updateViz2d, useSettings, type Workspace } from '../state/settings';
import { useStudio } from '../state/studio';
import { sharedViz } from '../state/vizShared';
import { BrandingCard } from './BrandingCard';
import { snapshot2d, snapshot3d } from '../export/snapshot';
import { effectsTailSec } from '@musica-lab/instruments';
import { externalPlayerWarning, PROFILES } from '../playback/guard';
import { openExport } from '../playback/store';
import { VideoPlayerCard } from '../playback/VideoPlayer';
import { cancelExport, dismissJob, jobRunning, revealExport, startExport2D, useExportJob } from '../export/video2d';

const QUALITY: Record<string, number> = { standard: 20, high: 17, ultra: 14 }; // x264 CRF: lower is better quality, larger file

async function ffmpegStatus(): Promise<{ available: boolean; version: string | null } | null> {
  const t = (window as unknown as { __TAURI_INTERNALS__?: { invoke: (c: string) => Promise<{ available: boolean; version: string | null }> } }).__TAURI_INTERNALS__;
  if (!t) return null;
  try { return await t.invoke('ffmpeg_status'); } catch { return { available: false, version: null }; }
}

const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const STAGES: Record<string, string> = { preparing: 'Preparing', audio: 'Rendering audio', frames: 'Drawing frames', finishing: 'Finishing the file', done: 'Finished', cancelled: 'Cancelled', error: 'Failed' };

export function Renderer({ go }: { go: (w: Workspace) => void }) {
  const s = useStudio();
  const st = useSettings();
  const job = useExportJob();
  const desktop = isDesktop();
  const [res, setRes] = useState('720');
  const [fps, setFps] = useState<string>('60');
  const [customW, setCustomW] = useState(1600);
  const [customH, setCustomH] = useState(900);
  const [quality, setQuality] = useState('standard');
  const [rate, setRate] = useState<'48000' | '44100'>('48000');
  const [tail, setTail] = useState(1);
  const [engine, setEngine] = useState<'2d' | '3d'>(st.vizMode); // starts from the mode you last used in the Visualizer
  const [speed, setSpeed] = useState<'veryfast' | 'superfast' | 'ultrafast'>('veryfast');
  const [q3d, setQ3d] = useState<Quality>('balanced');
  const [shadows, setShadows] = useState<ShadowQuality>('off');
  const [name, setName] = useState(s.title);
  /** what went wrong with Show in folder for the finished job (cleared when the job changes) */
  const [revealProblem, setRevealProblem] = useState('');
  useEffect(() => setRevealProblem(''), [job.path]);
  const [ff, setFf] = useState<{ available: boolean; version: string | null } | null | 'checking'>('checking');
  useEffect(() => { void ffmpegStatus().then(setFf); }, []);
  useEffect(() => { if (!jobRunning()) setName(s.title); }, [s.title]);

  const gpu = useMemo(() => gpuMaxFrame(), []);
  const resOptions = useMemo(() => [...RESOLUTIONS.filter(x => sizeSupported(x.w, x.h)).map(x => ({ value: x.value, label: x.label })), { value: 'custom', label: 'Custom size…' }], []);
  const custom = clampCustomSize(customW, customH);
  const r = res === 'custom' ? { w: custom.w, h: custom.h } : (RESOLUTIONS.find(x => x.value === res) ?? RESOLUTIONS[3]!);
  const sizeOk = sizeSupported(r.w, r.h);
  const p3 = useMemo(() => view3dParams(st.viz), [st.viz]);
  const theme = useMemo(() => resolveTheme2D(st.viz2d.themeId, st.customThemes2d), [st.viz2d.themeId, st.customThemes2d]);
  const shared = useMemo(() => sharedViz(st.viz, s.score.splitPitch), [st.viz, s.score.splitPitch]);
  const plan = useMemo(() => (s.notes.length ? planExport2D({ notes: s.playNotes, timeline: s.playTimeline, cc64: s.cc64, fps: Number(fps), sampleRate: Number(rate), tailSec: tail, audioPedal: 'respect', shared }).plan : null), [s.playNotes, s.playTimeline, s.cc64, s.notes.length, fps, rate, tail, shared]);

  const ffOk = ff !== 'checking' && ff !== null && ff.available;
  const running = jobRunning();
  const reason = !desktop ? 'Video export is available in Musica-Lab Desktop.' : !s.notes.length ? 'Load or record some notes first.' : !sizeOk ? `${r.w}×${r.h} is larger than this graphics card can draw${gpu ? ` (up to ${gpu.w}×${gpu.h})` : ''}.` : ff === 'checking' ? 'Checking FFmpeg…' : !ffOk ? 'FFmpeg was not found on this computer, so video cannot be encoded.' : running ? 'A render is already running.' : '';

  const begin = () => {
    if (engine === '3d') {
      // the 3D exporter (and Three.js) is loaded only when a 3D export is actually started
      void import('../export/video3d').then(m => m.startExport3D({
        name: name.trim() || s.title, width: r.w, height: r.h, fps: Number(fps) as ExportFps, crf: QUALITY[quality]!, sampleRate: Number(rate) as 44100 | 48000, tailSec: tail, quality: q3d, shadows, preset: speed,
        snapshot: snapshot3d(s, st, shared),
      })).catch(() => { /* the job records its own error */ });
      return;
    }
    startExport2D({
      preset: speed, name: name.trim() || s.title, width: r.w, height: r.h, fps: Number(fps) as ExportFps, crf: QUALITY[quality]!, sampleRate: Number(rate) as 44100 | 48000, tailSec: tail,
      // frozen copies: later edits, theme or setting changes cannot affect this render
      snapshot: snapshot2d(s, st, shared),
    }).catch(() => { /* the job records its own error */ });
  };

  const pct = job.total ? Math.min(100, (job.frame / job.total) * 100) : 0;
  const rate_ = job.frame >= 30 && job.elapsedMs > 0 ? job.frame / (job.elapsedMs / 1000) : 0;
  const eta = rate_ && job.stage === 'frames' ? ((job.total - job.frame) / rate_) * 1000 : 0;

  return (
    <div className="page scroll">
      <div className="card card-pad stack">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2>Export video</h2>
          <span className={`badge ${desktop ? '' : 'neutral'}`}>{desktop ? `${engine === '3d' ? '3D Perspective' : '2D Classic'} · MP4` : 'Available in Musica-Lab Desktop'}</span>
        </div>
        <p className="muted">
          Audio and every frame come from the same timeline: frame n is drawn at exactly n ÷ FPS by the same code as the live preview of the mode you choose (2D Classic or the real 3D Perspective scene), with your current theme, camera and sustain display.
          FFmpeg encodes and muxes the result. Nothing is screen-recorded.
        </p>
        <div className="row">
          <span className={`chip ${ffOk ? 'ok' : 'warn'}`}><span className="dot" />
            {ff === 'checking' ? 'Checking FFmpeg…' : ff === null ? 'FFmpeg: desktop edition only' : ff.available ? ff.version?.replace(/^ffmpeg version /, 'FFmpeg ').split(' ').slice(0, 2).join(' ') ?? 'FFmpeg found' : 'FFmpeg not found'}</span>
          <span className="chip"><Icon name={desktop ? 'desktop' : 'link'} size="sm" />{desktop ? 'Desktop edition' : 'Web edition'}</span>
        </div>
      </div>

      <div className="grid2">
        <div className="card card-pad stack">
          <h2>Output</h2>
          <label className="field"><span className="label">File name</span><input className="input" type="text" value={name} maxLength={60} disabled={running} onChange={e => setName(e.target.value)} /></label>
          <div className="field"><span className="label">Profile</span>
            <div className="row">{PROFILES.map(p => { const on = res === p.res && fps === p.fps && quality === p.quality; return <Button key={p.id} size="sm" variant={on ? 'primary' : ''} aria-pressed={on} title={p.hint} disabled={running} onClick={() => { setRes(p.res); setFps(p.fps); setQuality(p.quality); }}>{p.name}</Button>; })}</div></div>
          <Select label="Resolution" value={res} onChange={setRes} options={resOptions} />
          {res === 'custom' && (
            <div className="row" style={{ gap: 8 }}>
              <label className="field"><span className="label">Width</span><input className="input" type="number" min={160} max={3840} step={2} value={customW} disabled={running} onChange={e => setCustomW(Number(e.target.value))} /></label>
              <label className="field"><span className="label">Height</span><input className="input" type="number" min={90} max={2160} step={2} value={customH} disabled={running} onChange={e => setCustomH(Number(e.target.value))} /></label>
              <div className="dim" style={{ fontSize: '0.84em', alignSelf: 'end' }}>Renders {custom.w}×{custom.h} (even sizes, 160×90 to 3840×2160)</div>
            </div>
          )}
          {gpu && <div className="dim" style={{ fontSize: '0.82em' }}>This graphics card can draw frames up to {gpu.w}×{gpu.h}; larger sizes are not offered.</div>}
          <div className="field"><span className="label">Frame rate</span><Segmented label="Frame rate" value={fps} onChange={setFps} options={EXPORT_FPS.map(f => ({ value: String(f), label: String(f) }))} /></div>
          <Select label="Format" value="mp4" onChange={() => {}} options={[{ value: 'mp4', label: 'MP4 · H.264 + AAC' }]} />
          <div className="field"><span className="label">Quality</span><Segmented label="Quality" value={quality} onChange={setQuality} options={[{ value: 'standard', label: 'Standard' }, { value: 'high', label: 'High' }, { value: 'ultra', label: 'Ultra' }]} /></div>
          {effectsTailSec(s.effects) > tail && <p className="muted" role="status">The reverb or delay in Sound rings for about {effectsTailSec(s.effects).toFixed(1)} s; the tail is {tail} s, so the end of the echo would be cut. Raise "Reverb / release tail" to keep it.</p>}
          {externalPlayerWarning(r.w, r.h, Number(fps)) && <p className="muted" role="status">{externalPlayerWarning(r.w, r.h, Number(fps))} You can still render it.</p>}
          <p className="dim" style={{ fontSize: '0.82em' }}>Saved to Videos\Musica-Lab. Existing files are never overwritten. 90 and 120 FPS are export targets; your computer only has to render them, not play them live. 24 FPS gives a film look.</p>
        </div>
        <div className="card card-pad stack">
          <h2>Look</h2>
          <div className="field"><span className="label">Visualizer</span>
            <Segmented label="Visualizer to export" value={engine} onChange={setEngine} options={[{ value: '2d', label: '2D Classic' }, { value: '3d', label: '3D Perspective' }]} /></div>
          {engine === '2d' ? (
            <Select label="Theme" value={st.viz2d.themeId} onChange={id => updateViz2d({ themeId: id })} options={[...THEMES_2D.map(t => ({ value: t.id, label: t.name })), ...st.customThemes2d.map(t => ({ value: t.id, label: `${t.name} (custom)` }))]} />
          ) : (
            <>
              <Select label="Theme" value={st.viz.themeId} onChange={id => updateViz({ themeId: id })} options={[...THEMES.map(t => ({ value: t.id, label: t.name })), { value: 'custom', label: 'Custom colours' }]} />
              <div className="dim" style={{ fontSize: '0.86em' }}>Camera: {CAMERA_PRESETS.find(c => c.id === st.viz.camera)?.name} · field of view {st.viz.fov}° · {st.viz.cameraMotion === 'gentle' ? 'gentle drift' : 'still'}</div>
              <div className="dim" style={{ fontSize: '0.86em' }}>Piano: {rangeKeyCount(p3.range)} keys ({pitchName(p3.range.low)}–{pitchName(p3.range.high)}) · hands {p3.hands.enabled ? (HAND_PRESETS.find(h => h.id === p3.hands.preset)?.name ?? p3.hands.preset) : 'off'} · camera turn {p3.cameraAdjust.angle ?? 0}°</div>
              <Select label="3D rendering quality" value={q3d} onChange={setQ3d} options={QUALITY_LEVELS.map(q => ({ value: q.id, label: `${q.name} · ${q.hint}` }))} />
              <Select label="Shadows" value={shadows} onChange={setShadows} options={[{ value: 'off', label: 'Off (fastest)' }, { value: 'low', label: 'Soft (1024 map)' }, { value: 'high', label: q3d === 'ultra' ? 'High (4096 map at Ultra)' : 'High (2048 map)' }]} />
              {shadows !== 'off' && <Slider label="Shadow darkness" value={p3.style.shadowStrength} min={0} max={1.5} step={0.05} onChange={shadowStrength => updateViz({ style3d: { ...p3.style, shadowStrength } })} format={x => `${Math.round(x * 100)}%`} />}
            </>
          )}
          <Select label="Sustain display" value={st.viz.visualSustain} onChange={v => updateViz({ visualSustain: v as 'off' | 'cc64' | 'simulated' })} options={[{ value: 'cc64', label: 'Respect CC64' }, { value: 'simulated', label: 'On (simulated)' }, { value: 'off', label: 'Off' }]} />
          {engine === '3d' && (() => {
            const h = normalizeHands(st.viz.hands);
            return <Select label="3D hands" value={h.enabled ? h.preset : 'off'} onChange={v => updateViz({ hands: v === 'off' ? { ...h, enabled: false } : { ...h, enabled: true, preset: v, overrides: v === h.preset ? h.overrides : {} } })}
              options={[{ value: 'off', label: 'Off' }, ...HAND_PRESETS.map(p => ({ value: p.id, label: p.name }))]} />;
          })()}
          <Button size="sm" onClick={() => go('visualizer')}>Adjust the look in the Visualizer</Button>
          <p className="dim" style={{ fontSize: '0.82em' }}>The Visualizer's settings for the chosen mode are used (2D: effects, background, keyboard range, note style; 3D: camera angle, field of view, camera motion, note width, velocity display). The sustain display never changes the audio, which always follows the pedal events. Export always renders at one pixel per pixel, so the file is exactly the size you choose.</p>
        </div>
        <div className="card card-pad stack">
          <h2>This render will contain</h2>
          {plan ? (
            <div className="row" style={{ gap: 24 }}>
              <div className="stat"><b>{plan.frameCount.toLocaleString()}</b><span>frames at {fps} FPS</span></div>
              <div className="stat"><b>{plan.durationSec.toFixed(2)} s</b><span>duration incl. {tail}s tail</span></div>
              <div className="stat"><b>{plan.sampleCount.toLocaleString()}</b><span>audio samples</span></div>
            </div>
          ) : <p className="muted">Load notes to see exact frame and sample counts.</p>}
          <div className="dim" style={{ fontSize: '0.82em' }}>{r.w}×{r.h}. Counts come from the shared timeline. File size is not estimated because it cannot be computed reliably.</div>
        </div>
      </div>

      <div className="card card-pad">
        <Collapsible title="Advanced">
          <Select label="Audio sample rate" value={rate} onChange={setRate} options={[{ value: '48000', label: '48 kHz (recommended for video)' }, { value: '44100', label: '44.1 kHz' }]} />
          <Select label="Encoder speed" value={speed} onChange={setSpeed} options={[{ value: 'veryfast', label: 'Balanced (smaller files)' }, { value: 'superfast', label: 'Faster (larger files)' }, { value: 'ultrafast', label: 'Fastest (largest files)' }]} />
          <Slider label="Reverb / release tail" value={tail} min={0} max={4} step={0.5} onChange={setTail} format={x => `${x.toFixed(1)} s`} />
          <div className="dim" style={{ fontSize: '0.84em' }}>Encoder: libx264 {speed}, CRF {QUALITY[quality]}, AAC 192 kbit/s, constant frame rate. Bitrate and background image are not exposed yet.</div>
        </Collapsible>
      </div>

      <div className="card card-pad stack">
        <h2>Render</h2>
        {job.stage === 'idle' ? (
          <EmptyState icon="video" title="No render has been started">Press Render video to export the current project. You can switch workspaces while it runs; later edits do not affect it.</EmptyState>
        ) : (
          <div className="stack" role="status" aria-live="polite">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div><b>{job.label}</b><div className="dim" style={{ fontSize: '0.86em' }}>{job.looks}</div></div>
              <span className={`chip ${job.stage === 'done' ? 'ok' : job.stage === 'error' ? 'warn' : ''}`}><span className="dot" />{STAGES[job.stage]}</span>
            </div>
            <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}><div style={{ width: `${job.stage === 'done' ? 100 : pct}%` }} /></div>
            <div className="row dim" style={{ gap: 18, fontSize: '0.86em' }}>
              <span>Frame {job.frame.toLocaleString()} / {job.total.toLocaleString()}</span>
              <span>Elapsed {clock(job.elapsedMs)}</span>
              {eta > 0 && <span>≈ {clock(eta)} left (from the current speed)</span>}
            </div>
            {job.timing && job.timing.frames > 0 && (
              <div className="dim" style={{ fontSize: '0.82em' }} title="Average milliseconds per frame. Send includes the native write into ffmpeg, which waits when the encoder is the slower side.">
                Per frame: draw {job.timing.drawMs.toFixed(1)} ms · read back {job.timing.readMs.toFixed(1)} ms · send {job.timing.sendMs.toFixed(1)} ms{job.timing.nativeWriteMs !== undefined ? ` (of which ffmpeg write ${job.timing.nativeWriteMs.toFixed(1)} ms)` : ''}{job.timing.transport ? ` · via ${job.timing.transport === 'http' ? 'local receiver' : 'IPC'}` : ''}
              </div>
            )}
            {job.message && <p className={job.stage === 'error' ? 'warn-text' : 'muted'} style={{ color: job.stage === 'error' ? 'var(--danger)' : undefined }}>{job.message}</p>}
            {job.stage === 'done' && job.path && <div className="muted" style={{ wordBreak: 'break-all' }}>Saved: {job.path}</div>}
            {job.stage === 'done' && revealProblem && <div className="chip warn" role="alert">{revealProblem}</div>}
          </div>
        )}
        <div className="row">
          {!running ? <Button variant="primary" icon="video" disabled={!!reason} title={reason || 'Export the current project as MP4'} onClick={begin}>Render video</Button>
            : <Button variant="danger" onClick={() => cancelExport()}>Cancel render</Button>}
          {job.stage === 'done' && job.path && <Button title={`Open the folder of ${job.path} in File Explorer, with the video selected`} onClick={() => { setRevealProblem(''); revealExport(job.path!).catch((e: unknown) => setRevealProblem(e instanceof Error ? e.message : String(e))); }}>Show in folder</Button>}
          {job.stage === 'done' && job.path && <Button onClick={() => void openExport(job.path!)}>Play in Musica-Lab</Button>}
          {(job.stage === 'done' || job.stage === 'error' || job.stage === 'cancelled') && <Button variant="ghost" onClick={() => dismissJob()}>Dismiss</Button>}
          {reason && !running && <span className="dim" style={{ fontSize: '0.86em' }}>{reason}</span>}
        </div>
      </div>

      <BrandingCard width={r.w} height={r.h} engine={engine} fps={Number(fps)} tail={tail} quality3d={q3d} shadows={shadows} />
      <VideoPlayerCard />
    </div>
  );
}
