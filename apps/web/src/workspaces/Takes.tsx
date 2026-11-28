import { useState } from 'react';
import { Button } from '../ui/kit';
import { PPQ, useStudio } from '../state/studio';

/** Recording takes of the current project. A recording never overwrites anything: earlier content is kept here as a take. */
export function TakesList() {
  const s = useStudio();
  const [editing, setEditing] = useState<string | null>(null);
  if (!s.takes.length) return <p className="muted">Every recording is kept here as a take, and nothing is overwritten. Takes are saved inside the project file.</p>;
  return (
    <div className="list">
      {s.takes.map(t => {
        const secs = (t.durationTicks * (t.uspq ?? 500000)) / PPQ / 1e6;
        return (
          <div className="list-item" key={t.id}>
            <div className="grow" style={{ minWidth: 0 }}>
              {editing === t.id
                ? <input className="input" style={{ width: '100%' }} autoFocus defaultValue={t.name} aria-label="Take name"
                    onBlur={e => { s.renameTake(t.id, e.target.value); setEditing(null); }} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setEditing(null); }} />
                : <button type="button" className="btn ghost sm" style={{ padding: 0, fontWeight: 600 }} title="Click to rename" onClick={() => setEditing(t.id)}>{t.name}</button>}
              <div className="dim" style={{ fontSize: '0.82em' }}>{t.notes.length} notes · {secs.toFixed(1)} s{t.createdAt ? ` · ${new Date(t.createdAt).toLocaleString()}` : ''}</div>
            </div>
            <Button size="sm" onClick={() => s.loadTake(t.id)}>Load</Button>
            <Button size="sm" variant="ghost" onClick={() => s.confirm({ title: `Delete "${t.name}"?`, body: 'This take is removed from the project. This cannot be undone.', confirmLabel: 'Delete', danger: true, onConfirm: () => s.deleteTake(t.id) })}>Delete</Button>
          </div>
        );
      })}
    </div>
  );
}
