import { useEffect, useState } from 'react';
import { Switch } from '../ui/kit';
import { useStudio } from '../state/studio';
import { isDesktop } from '../state/settings';

/** Browser-reported playout statistics (Chromium "AudioContext.playbackStats"), when this runtime has them. */
interface PlaybackStats { underrunEvents?: number; underrunDuration?: number; fallbackFramesEvents?: number; fallbackFramesDuration?: number; totalDuration?: number; totalFramesDuration?: number; averageLatency?: number; minimumLatency?: number; maximumLatency?: number }
type Ctx = AudioContext & { playbackStats?: PlaybackStats; playoutStats?: PlaybackStats };

/**
 * Opt-in audio diagnostics (Settings → Audio). Reads counters twice a second while open: nothing here runs at audio-block rate, and the
 * audio thread only adds a few counters to the meter message it already sends about every 43 ms.
 */
export function AudioDiagnostics() {
  const s = useStudio();
  const [on, setOn] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => { if (!on) return; const t = window.setInterval(() => tick(x => x + 1), 500); return () => window.clearInterval(t); }, [on]);
  const ctx = on ? (s.synth.context() as Ctx) : null;
  const st = s.live.stats, d = st.diag;
  const pb = ctx ? (ctx.playbackStats ?? ctx.playoutStats) : undefined;
  const ms = (x?: number) => (x === undefined ? '—' : `${(x * 1000).toFixed(1)} ms`);
  const row = (k: string, v: string) => <div className="list-item" key={k}><span className="grow">{k}</span><b style={{ fontVariantNumeric: 'tabular-nums' }}>{v}</b></div>;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <Switch label="Show audio diagnostics" checked={on} onChange={setOn} />
      {on && ctx && (
        <div className="list" aria-live="off">
          {row('Audio engine state', ctx.state)}
          {row('Sample rate', `${ctx.sampleRate} Hz`)}
          {row('Base latency (processing)', ms(ctx.baseLatency))}
          {row('Output latency (device)', ctx.outputLatency ? ms(ctx.outputLatency) : 'not reported')}
          {row('Live keyboard engine', d ? (d.ready ? 'ready' : 'loading') : s.live.active ? 'ready' : 'off (connect a MIDI keyboard)')}
          {d && row('Voices sounding / limit', `${d.voices} / ${d.cap}`)}
          {d && row('Sounds faded early to make room', String(d.stolen))}
          {d && row('Keys outside the sampled range played from a nearby sample', String(d.remapped))}
          {d && row('Keys with no sample within 3 octaves (silent)', String(d.unplayable))}
          {d && row('Samples still being unpacked in the background', String(d.warming))}
          {st.blocks !== undefined && row('Audio blocks processed', String(st.blocks))}
          {row('Last level peak', st.peak.toFixed(3))}
          {pb ? <>
            {row('Dropouts reported by the browser', String(pb.underrunEvents ?? pb.fallbackFramesEvents ?? '—'))}
            {row('Dropout time', ms(pb.underrunDuration ?? pb.fallbackFramesDuration))}
            {row('Average output latency', ms(pb.averageLatency))}
          </> : row('Dropouts / block timing', 'not reported by this runtime')}
          {row('App master volume', s.appVolume.muted ? 'muted' : `${Math.round(s.appVolume.level * 100)} %`)}
          {row('Output device', isDesktop() ? 'Windows default for Musica-Lab (change it in the Windows volume mixer)' : 'browser default output')}
        </div>
      )}
    </div>
  );
}
