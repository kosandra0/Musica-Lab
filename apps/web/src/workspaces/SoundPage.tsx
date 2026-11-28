import { useEffect, useRef, useState } from 'react';
import { SoundMixer } from './SoundMixer';
import { PlaybackBar } from './viz/PlaybackBar';
import { useStudio } from '../state/studio';

/** The mixer as its own workspace, with the player on top so changes can be heard while the music plays. */
export function SoundPage() {
  const s = useStudio();
  const [, tick] = useState(0);
  const last = useRef('');
  useEffect(() => { let raf = 0; const loop = () => { const k = s.position().toFixed(1) + s.playState; if (k !== last.current) { last.current = k; tick(v => v + 1); } raf = requestAnimationFrame(loop); }; raf = requestAnimationFrame(loop); return () => cancelAnimationFrame(raf); }, [s]);
  return (
    <div className="page scroll">
      <div className="studio-transport" style={{ position: 'sticky', top: 0, zIndex: 5 }}><PlaybackBar docked pos={s.position()} /></div>
      {!s.notes.length && <div className="card card-pad dim">Record or load some music to hear the effects while you adjust them. Keys you play live use them too.</div>}
      <SoundMixer />
    </div>
  );
}
