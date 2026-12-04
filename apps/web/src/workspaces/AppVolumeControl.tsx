import { Button, Slider } from '../ui/kit';
import { useStudio } from '../state/studio';
import { APP_VOLUME_DEFAULT, APP_VOLUME_MAX, toDb } from '../monitor';

/** Settings → Audio → App Master Volume: how loud Musica-Lab is on this computer. Never changes recordings, projects or exported files. */
export function AppVolumeControl() {
  const s = useStudio(), v = s.appVolume;
  return (
    <div className="stack" style={{ gap: 6 }} role="group" aria-label="App master volume">
      <div title={`${toDb(v.level)}${v.level > 1 ? ' · a soft limiter prevents crackling above 100 %' : ''}`}>
        <Slider label={v.muted ? 'App master volume (muted)' : 'App master volume'} value={v.level} min={0} max={APP_VOLUME_MAX} step={0.01}
          onChange={level => s.setAppVolume({ level, muted: false })} format={x => `${Math.round(x * 100)} %${v.muted ? ' · muted' : ''}`} />
      </div>
      <div className="row">
        <Button size="sm" icon="volume" aria-pressed={v.muted} onClick={() => s.setAppVolume({ muted: !v.muted })}>{v.muted ? 'Unmute' : 'Mute'}</Button>
        <Button size="sm" variant="ghost" disabled={v.level === APP_VOLUME_DEFAULT && !v.muted} onClick={() => s.setAppVolume({ level: APP_VOLUME_DEFAULT, muted: false })}>Reset to 100 %</Button>
        <span className="dim" style={{ fontSize: '0.85em' }}>{toDb(v.muted ? 0 : v.level)}</span>
      </div>
      <p className="dim" style={{ fontSize: '0.82em' }}>
        How loud Musica-Lab sounds on this computer: live keys, playback, previews, the metronome and the video player (the video player goes up to 100 %).
        It does not change your recordings, projects, MIDI files or exported videos. The speaker slider in the playback bar is the project volume, which is saved into videos.
      </p>
    </div>
  );
}
