import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FallingNotes2D, planExport2D, type Quality, type ShadowQuality } from '@musica-lab/visualizer';
import { Button, Switch } from '../ui/kit';
import { useStudio } from '../state/studio';
import { useSettings } from '../state/settings';
import { sharedViz } from '../state/vizShared';
import { buildOverlay, drawOverlay, updateBranding, useBranding, type Overlay } from '../state/branding';
import { snapshot2d, snapshot3d } from '../export/snapshot';

export interface PreviewProps { width: number; height: number; engine: '2d' | '3d'; fps: number; tail: number; quality3d: Quality; shadows: ShadowQuality }
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** One picture of the finished video, drawn at the export size by the exporters' own code: the visualizer, then the name, song and logo. */
function Screen({ width, height, engine, fps, tail, quality3d, shadows, time }: PreviewProps & { time: () => number }) {
  const s = useStudio();
  const st = useSettings();
  const { settings: brand, logo } = useBranding();
  const stage = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState('');
  const timeRef = useRef(time); timeRef.current = time;
  /** rectangles of the branding overlay; the 2D SUSTAIN badge keeps clear of them */
  const reserved = useRef<readonly { x: number; y: number; w: number; h: number }[]>([]);
  const shared = useMemo(() => sharedViz(st.viz, s.score.splitPitch), [st.viz, s.score.splitPitch]);
  const revision = s.contentRev;

  useEffect(() => {
    const host = stage.current; if (!host) return;
    // a new canvas every time: disposing a 3D view ends its graphics context, and a canvas cannot change from 2D to 3D
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height; canvas.setAttribute('aria-label', 'Preview of the finished video');
    host.appendChild(canvas);
    let alive = true, raf = 0, drawn = NaN;
    let render: ((t: number) => void) | null = null, release = () => {};
    const { scene } = planExport2D({ notes: s.playNotes, timeline: s.playTimeline, cc64: s.cc64, fps, sampleRate: 48000, tailSec: tail, audioPedal: 'respect', shared });
    let seen = reserved.current;
    const loop = () => { const t = timeRef.current(); if (render && (t !== drawn || seen !== reserved.current)) { seen = reserved.current; render(t); drawn = t; } raf = requestAnimationFrame(loop); };
    const start = async () => {
      if (engine === '2d') {
        const snap = snapshot2d(s, st, shared), ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D is not available.');
        const r = new FallingNotes2D(ctx);
        r.setSettings(snap.settings, snap.shared); r.setTheme(snap.theme); r.resize(width, height, 1); r.setScene(scene);
        let placed: unknown = null;
        render = t => { if (placed !== reserved.current) { placed = reserved.current; r.setReserved(reserved.current); } r.renderAt(t, { fps }); }; release = () => r.dispose();
      } else {
        const { createExportView } = await import('../export/video3d');
        if (!alive) return;
        const view = createExportView(canvas, snapshot3d(s, st, shared), scene, { width, height, quality: quality3d, shadows });
        render = t => { view.renderAt(Math.round(t * fps) / fps); }; release = () => view.dispose();
      }
      setError(''); loop();
    };
    start().catch(e => { if (alive) setError(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; cancelAnimationFrame(raf); release(); canvas.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, width, height, fps, tail, quality3d, shadows, st.viz, st.viz2d, st.customThemes2d, shared, revision, s]);

  useEffect(() => {
    let alive = true, raf = 0, drawn = NaN, busy = false, ov: Overlay | null = null;
    const paint = () => {
      const c = overlay.current, ctx = c?.getContext('2d'); if (!c || !ctx) return;
      ctx.clearRect(0, 0, c.width, c.height);
      if (ov) drawOverlay(ctx, ov);
    };
    const failed = (e: unknown) => { if (alive) setError(e instanceof Error ? e.message : String(e)); };
    // a video logo follows the preview's time, like the exported video
    const follow = () => {
      const t = timeRef.current();
      if (ov && !busy && t !== drawn) { busy = true; ov.at(t, false).then(() => { if (alive) { drawn = t; paint(); } }, failed).finally(() => { busy = false; }); }
      raf = requestAnimationFrame(follow);
    };
    void buildOverlay(brand, logo, width, height).then(built => {
      if (!alive) { built?.dispose(); return; }
      ov = built;
      reserved.current = ov?.layers.map(l => l.rect) ?? []; // the 2D SUSTAIN badge moves out of the branding's way (same as the export)
      if (ov?.animated) follow(); else paint();
    }, failed);
    return () => { alive = false; cancelAnimationFrame(raf); ov?.dispose(); };
  }, [brand, logo, width, height]);

  const full = { position: 'absolute', inset: 0, width: '100%', height: '100%' } as const;
  return (
    <div className="preview-screen" style={{ aspectRatio: `${width} / ${height}` }}>
      <div ref={stage} className="preview-stage" style={full} />
      <canvas ref={overlay} width={width} height={height} aria-hidden="true" style={full} />
      {error && <div className="preview-error" role="alert">The preview could not be drawn: {error}</div>}
    </div>
  );
}

/** The preview with its player: in the page, and as a large window over the app. */
export function VideoPreview(props: PreviewProps) {
  const s = useStudio();
  const b = useBranding().settings;
  const [large, setLarge] = useState(false);
  const [own, setOwn] = useState(() => (s.position() > 0 ? s.position() : Math.min(2, s.durationSec)));
  const [, tick] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const playing = s.playState === 'playing';
  const duration = Math.max(0.1, s.durationSec);
  const time = () => (s.playState === 'playing' ? s.position() : Math.min(own, duration));

  useEffect(() => { if (!playing) return; let raf = 0, last = 0; const loop = (now: number) => { if (now - last > 200) { last = now; tick(v => v + 1); setOwn(s.position()); } raf = requestAnimationFrame(loop); }; raf = requestAnimationFrame(loop); return () => cancelAnimationFrame(raf); }, [playing, s]);
  useEffect(() => { if (!large) return; const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) setLarge(false); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [large]);

  const toggle = () => { if (playing) { setOwn(s.position()); s.pause(); } else { s.seek(own >= duration - 0.05 ? 0 : own); s.togglePlay(); } };
  const seek = (v: number) => { setOwn(v); if (s.playState !== 'stopped') s.seek(v); };

  if (!s.notes.length) return <p className="dim">Load or record some notes to see the preview.</p>;
  const controls = (
    <div className="preview-bar">
      <Button size="sm" variant="primary" onClick={toggle}>{playing ? 'Pause' : 'Play with sound'}</Button>
      <input type="range" className="grow" aria-label="Preview position" min={0} max={duration} step={0.05} value={Math.min(time(), duration)} onChange={e => seek(Number(e.target.value))} />
      <span className="dim">{clock(time())} / {clock(duration)}</span>
      {large
        ? <><Button size="sm" onClick={() => { void (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen()); }}>Full screen</Button><Button size="sm" onClick={() => setLarge(false)}>Close preview</Button></>
        : <Button size="sm" onClick={() => setLarge(true)}>Open large preview</Button>}
    </div>
  );
  return (
    <div className="stack">
      {!large && <><Screen {...props} time={time} />{controls}</>}
      {large && <p className="dim">The large preview is open.</p>}
      <span className="dim" style={{ fontSize: '0.8em' }}>Drawn at {props.width}×{props.height}, {props.engine === '3d' ? '3D Perspective' : '2D Classic'}, as the video will be made.</span>
      {large && createPortal(
        <div className="scrim preview-scrim">
          <div className="preview-window" role="dialog" aria-modal="true" aria-label="Video preview" ref={box} style={{ ['--ratio' as string]: props.width / props.height }}>
            <div className="preview-fields">
              <Switch label="Show name, song and logo" checked={b.enabled} onChange={enabled => updateBranding({ enabled })} />
              <label className="field grow"><span className="label">Performer name</span><input className="input" type="text" maxLength={80} value={b.name} onChange={e => updateBranding({ name: e.target.value, enabled: true })} /></label>
              <label className="field grow"><span className="label">Song name</span><input className="input" type="text" maxLength={120} value={b.songTitle} onChange={e => updateBranding({ songTitle: e.target.value, enabled: true })} /></label>
            </div>
            <Screen {...props} time={time} />
            {controls}
          </div>
        </div>, document.body)}
    </div>
  );
}
