import { Button, IconButton } from '../../ui/kit';
import { useStudio } from '../../state/studio';
import { SpeedPick } from '../SpeedPick';

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, '0')}`;

/** Shared playback bar for both visualizer modes. Everything reads and drives the one studio playback clock. */
export function PlaybackBar({ pos, panel, onTogglePanel, onFullscreen, docked }: { pos: number; panel?: boolean; onTogglePanel?: () => void; onFullscreen?: () => void; docked?: boolean }) {
  const s = useStudio();
  const empty = s.notes.length === 0;
  const duration = Math.max(0.1, s.durationSec);
  const shown = Math.min(pos, duration);
  return (
    <div className={`viz-bar ${docked ? 'docked' : ''}`} role="toolbar" aria-label="Playback">
      <IconButton icon="rewind" label="Return to start" onClick={() => s.returnToStart()} />
      <IconButton icon={s.playState === 'playing' ? 'pause' : 'play'} label={s.playState === 'playing' ? 'Pause' : 'Play'} className="primary round" disabled={empty} onClick={() => s.togglePlay()} />
      <IconButton icon="stop" label="Stop" disabled={s.playState === 'stopped'} onClick={() => s.stop()} />
      <Button size="sm" variant={s.repeat ? 'primary' : 'ghost'} aria-pressed={s.repeat} title="Repeat the whole piece" onClick={() => s.setRepeat(!s.repeat)}>Repeat</Button>
      <span style={{ font: '600 0.85em var(--font-mono)', minWidth: '4.6ch', marginRight: 4 }}>{fmt(pos)}</span>
      <input className="slider" type="range" aria-label="Seek" min={0} max={duration} step={0.01} value={shown} disabled={empty}
        style={{ ['--fill' as string]: `${(shown / duration) * 100}%` }} onChange={e => s.seek(Number(e.target.value))} />
      <span style={{ font: '0.85em var(--font-mono)', opacity: 0.7 }}>{fmt(s.durationSec)}</span>
      {s.audioPreparing && <span className="updating" role="status">Loading sound…</span>}
      <span className="vol">
        <IconButton icon="volume" label={s.volume === 0 ? 'Unmute' : 'Mute'} active={s.volume === 0} onClick={() => s.setVolume(s.volume === 0 ? 1 : 0)} />
        <input className="slider" type="range" aria-label="Volume (playback and exported videos)" title={`Volume ${Math.round(s.volume * 100)}% (also used for exported videos)`} min={0} max={1.5} step={0.01} value={s.volume} style={{ ['--fill' as string]: `${(s.volume / 1.5) * 100}%` }} onChange={e => s.setVolume(Number(e.target.value))} />
      </span>
      <SpeedPick />
      {onFullscreen && <IconButton icon="expand" label="Fullscreen" onClick={onFullscreen} />}
      {onTogglePanel && <IconButton icon="sliders" label={panel ? 'Hide settings' : 'Show settings'} active={panel} onClick={onTogglePanel} />}
    </div>
  );
}
