import { RELEASES } from '../updates';
import { Button, Dialog } from './kit';

const day = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/** What changed in each build, newest first. */
export function UpdateLog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog wide title="Update log" onClose={onClose} actions={<Button variant="primary" data-autofocus onClick={onClose}>Close</Button>}>
      <div className="update-log" tabIndex={0}>
        {RELEASES.map(r => (
          <section key={r.date + r.title}>
            <h3>{day(r.date)} · {r.version === 'Pre-release' ? 'Pre-release build' : `Version ${r.version}`}</h3>
            <p>{r.title}</p>
            <ul>{r.changes.map(c => <li key={c}>{c}</li>)}</ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
