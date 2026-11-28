import { useState } from 'react';
import { useStudio } from '../state/studio';

export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 1.75, 2, 3];
/** Playback and video speed: the tempo is scaled (pitch unchanged). The recorded notes are never changed. */
export function SpeedPick() {
  const s = useStudio();
  const [custom, setCustom] = useState(!SPEEDS.includes(s.speed));
  const [text, setText] = useState(String(s.speed));
  const commit = () => { const v = Number(text); if (Number.isFinite(v) && v > 0) { s.setSpeed(v); setText(String(Math.min(4, Math.max(0.1, v)))); } else setText(String(s.speed)); };
  return (
    <span className="speed-pick" title="Playback and exported video speed (pitch unchanged)">
      <select aria-label="Speed" value={custom ? 'custom' : String(s.speed)} onChange={e => { if (e.target.value === 'custom') { setCustom(true); setText(String(s.speed)); } else { setCustom(false); s.setSpeed(Number(e.target.value)); } }}>
        {SPEEDS.map(v => <option key={v} value={String(v)}>{v === 1 ? 'Normal' : `${v}×`}</option>)}
        <option value="custom">Custom…</option>
      </select>
      {s.speed !== 1 && <button type="button" className="speed-apply" title="Change the recording itself to this speed (saved with the project and MIDI export)" onClick={() => s.applySpeedToRecording()}>Apply to recording</button>}
      {custom && <input aria-label="Custom speed (0.1 to 4)" type="number" min={0.1} max={4} step={0.05} value={text} onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit(); }} />}
    </span>
  );
}
