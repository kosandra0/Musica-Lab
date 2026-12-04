import { useEffect, useRef, useState } from 'react';
import { Button, Segmented } from '../ui/kit';
import { isDesktop } from '../state/settings';
import { useStudio } from '../state/studio';
import { mediaElementVolume } from '../monitor';
import { externalPlayerWarning, PlaybackGuard } from './guard';
import { cancelCopy, closeVideo, openBrowserFile, pickVideo, playCopy, startCopy, usePlayback } from './store';

type FrameVideo = HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number; cancelVideoFrameCallback?: (id: number) => void };
interface Stats { shown: number; dropped: number; worstAheadSec: number; holds: number }

/** One <video> element, one clock. The guard holds sound and picture together if the picture falls behind. */
function Screen({ url }: { url: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [loop, setLoop] = useState(false);
  const [note, setNote] = useState('');
  const [phase, setPhase] = useState('Loading…');
  const [stats, setStats] = useState<Stats>({ shown: 0, dropped: 0, worstAheadSec: 0, holds: 0 });
  const app = useStudio().appVolume;
  // App Master Volume applies to this player too (a media element cannot go above 100 %)
  useEffect(() => { const v = ref.current; if (v) { const m = mediaElementVolume(app); v.volume = m.volume; v.muted = m.muted; } }, [app, url]);

  useEffect(() => {
    const v = ref.current as FrameVideo;
    const hasFrames = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
    const guard = new PlaybackGuard();
    let frameSec = 0, lastFrameMs = performance.now(), shown = 0, handle = 0, resume: number | undefined, lastReport = 0;
    const restart = () => { const now = performance.now(); frameSec = v.currentTime; lastFrameMs = now; guard.settle(now); };
    const onFrame = (now: number, meta: { mediaTime: number }) => { frameSec = meta.mediaTime; lastFrameMs = now; shown++; handle = v.requestVideoFrameCallback!(onFrame); };
    if (hasFrames) handle = v.requestVideoFrameCallback(onFrame);
    const events = ['play', 'playing', 'seeking', 'seeked', 'ratechange'];
    events.forEach(e => v.addEventListener(e, restart));
    const onPlay = () => setNote('');
    v.addEventListener('playing', onPlay);
    // genuine element state: what the viewer is actually getting right now
    const showState = () => setPhase(v.ended ? 'Finished' : v.seeking ? 'Seeking…' : v.paused ? 'Paused' : v.readyState < 3 ? 'Buffering… (sound and picture wait together)' : 'Playing');
    const phaseEvents = ['play', 'playing', 'pause', 'waiting', 'stalled', 'seeking', 'seeked', 'ended', 'canplay', 'loadeddata'];
    phaseEvents.forEach(e => v.addEventListener(e, showState));
    const onError = () => setPhase(`This file could not be played here (media error ${v.error?.code ?? '?'}${v.error?.message ? `: ${v.error.message}` : ''}).`);
    v.addEventListener('error', onError);
    const onVisible = () => restart();
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => {
      const now = performance.now();
      if (hasFrames && !v.paused && !v.ended && !v.seeking && !document.hidden && v.readyState >= 2) {
        const action = guard.check({ nowMs: now, clockSec: v.currentTime, frameSec, lastFrameMs });
        if (action !== 'ok') {
          const at = frameSec;
          v.pause();
          v.currentTime = at; // rejoin at the last picture that was really shown: nothing the viewer missed is skipped
          if (action === 'give-up') setNote('Playback is struggling on this computer, so it was paused. The file is not damaged: make a playback copy below.');
          else { setNote('The picture fell behind; holding sound and picture together…'); resume = window.setTimeout(() => { void v.play().catch(() => {}); }, 800); }
        }
      }
      if (now - lastReport > 1000) { lastReport = now; setStats({ shown, dropped: v.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0, worstAheadSec: guard.maxAheadSec, holds: guard.totalHolds }); }
    }, 200);
    return () => {
      window.clearInterval(timer); window.clearTimeout(resume);
      v.cancelVideoFrameCallback?.(handle); events.forEach(e => v.removeEventListener(e, restart)); v.removeEventListener('playing', onPlay); phaseEvents.forEach(e => v.removeEventListener(e, showState)); v.removeEventListener('error', onError); document.removeEventListener('visibilitychange', onVisible);
      v.pause(); v.removeAttribute('src'); v.load(); // release the decoder
    };
  }, [url]);

  return (
    <div className="stack">
      <video ref={ref} src={url} controls loop={loop} preload="auto" style={{ width: '100%', maxHeight: '60vh', background: '#000', borderRadius: 8 }} />
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <Button size="sm" aria-pressed={loop} onClick={() => setLoop(x => !x)}>{loop ? 'Repeat: on' : 'Repeat: off'}</Button>
        <span role="status" aria-live="polite" data-testid="player-phase" style={{ fontSize: '0.86em', fontWeight: 600 }}>{phase}</span>
        <span className="dim" data-testid="player-stats" style={{ fontSize: '0.82em' }}>{`Pictures shown ${stats.shown.toLocaleString()} · skipped by the player ${stats.dropped.toLocaleString()} · worst sound lead ${stats.worstAheadSec.toFixed(2)} s · holds ${stats.holds}`}</span>
      </div>
      {note && <p className="muted" role="status">{note}</p>}
    </div>
  );
}

export function VideoPlayerCard() {
  const { video, copy, error } = usePlayback();
  const desktop = isDesktop();
  const [format, setFormat] = useState<'1080p60' | '1080p30' | '720p30'>('1080p60');
  const warning = video ? externalPlayerWarning(video.width, video.height, video.fps) : null;
  return (
    <div className="card card-pad stack">
      <h2>Play a video</h2>
      <p className="dim" style={{ fontSize: '0.86em' }}>Plays an MP4 here with sound and picture kept together. Musica-Lab Desktop decodes video with the processor, because that is much faster than the graphics card for large videos on this kind of PC. Skipped pictures affect only what you see, never the file.</p>
      <div className="row">
        {desktop ? <Button icon="video" onClick={() => void pickVideo()}>Open video…</Button>
          : <label className="field"><span className="label">Choose an MP4</span><input type="file" accept="video/mp4" onChange={e => { const f = e.target.files?.[0]; if (f) openBrowserFile(f); }} /></label>}
        {video && <Button variant="ghost" onClick={closeVideo}>Close video</Button>}
      </div>
      {error && <p style={{ color: 'var(--danger)' }}>{error}</p>}
      {video && (
        <>
          <b style={{ wordBreak: 'break-all' }}>{video.name}</b>
          {video.width > 0 && <span className="dim" style={{ fontSize: '0.86em' }}>{video.width}×{video.height} · {video.fps.toFixed(0)} FPS · {video.durationSec.toFixed(2)} s</span>}
          {warning && <p className="muted">{warning}</p>}
          <Screen key={video.url} url={video.url} /> {/* a new element per video: the old one's cleanup can never clear the new source */}
        </>
      )}
      {desktop && video?.token && (
        <div className="stack">
          <h3>Playback copy for other players</h3>
          <p className="dim" style={{ fontSize: '0.86em' }}>Makes a new, lighter file next to the original. The original is only read. Frame size and rate are never raised, the sound is copied unchanged.</p>
          <div className="row">
            <Segmented label="Playback copy format" value={format} onChange={setFormat} options={[{ value: '1080p60', label: '1080p 60' }, { value: '1080p30', label: '1080p 30' }, { value: '720p30', label: '720p 30' }]} />
            {copy.state === 'running' ? <Button variant="danger" onClick={cancelCopy}>Cancel copy</Button> : <Button onClick={() => void startCopy(format)}>Create playback copy</Button>}
          </div>
        </div>
      )}
      {copy.state !== '' && (
        <div className="stack" role="status" aria-live="polite">
          {copy.state === 'running' && <><div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(copy.percent)}><div style={{ width: `${copy.percent}%` }} /></div><span className="dim">Making the playback copy… {copy.percent.toFixed(0)}%</span></>}
          {copy.state === 'done' && copy.path && <><span className="muted" style={{ wordBreak: 'break-all' }}>Playback copy saved: {copy.path}</span><div className="row"><Button size="sm" onClick={() => void playCopy(copy.path!)}>Play the copy</Button></div></>}
          {copy.state === 'cancelled' && <span className="muted">Playback copy cancelled; the unfinished file was removed.</span>}
          {copy.state === 'error' && <span style={{ color: 'var(--danger)' }}>{copy.message}</span>}
        </div>
      )}
    </div>
  );
}
