import { useState } from 'react';
import { velocityStats } from '@musica-lab/core';
import { Button, Dialog, Segmented, Slider } from './kit';
import { useStudio } from '../state/studio';

/** Analyses the velocities of the selected notes (or all of them) and brings them to one level. Undo restores them. */
export function VelocityDialog({ onClose }: { onClose: () => void }) {
  const s = useStudio();
  const [notes] = useState(() => (s.selected.size ? s.notes.filter(n => s.selected.has(n.id)) : s.notes));
  const stats = velocityStats(notes);
  const [mode, setMode] = useState<'median' | 'mean' | 'own'>('median');
  const [own, setOwn] = useState(() => Math.round(stats?.median ?? 80));
  const [strength, setStrength] = useState(1);
  if (!stats) return null;
  const target = mode === 'median' ? Math.round(stats.median) : mode === 'mean' ? Math.round(stats.mean) : own;
  const apply = () => { s.evenVelocity(new Set(notes.map(n => n.id)), target, strength); onClose(); };
  return (
    <Dialog title="Even velocity" onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" data-autofocus onClick={apply}>Apply to {stats.count} note{stats.count === 1 ? '' : 's'}</Button></>}>
      <p>{notes.length === s.notes.length ? 'All notes' : 'The selected notes'}: softest <b>{stats.min}</b>, hardest <b>{stats.max}</b>, average <b>{stats.mean.toFixed(1)}</b>, middle value <b>{stats.median}</b>, typical difference <b>{stats.spread.toFixed(1)}</b>.</p>
      <Segmented label="Bring to" value={mode} onChange={setMode} options={[{ value: 'median', label: `Middle value (${Math.round(stats.median)})` }, { value: 'mean', label: `Average (${Math.round(stats.mean)})` }, { value: 'own', label: 'My own value' }]} />
      {mode === 'own' && <Slider label="Velocity" value={own} min={1} max={127} step={1} onChange={setOwn} />}
      <Slider label="Strength" value={strength} min={0.1} max={1} step={0.05} onChange={setStrength} format={v => (v >= 1 ? 'all equal' : `${Math.round(v * 100)}%: keeps some expression`)} />
      <p className="dim" style={{ fontSize: '0.86em' }}>Only the velocities change, not pitch or timing. Ctrl+Z puts them back.</p>
    </Dialog>
  );
}
