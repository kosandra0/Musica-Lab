import { Suspense, lazy } from 'react';
import { Segmented } from '../ui/kit';
import { updateSettings, useSettings, type Workspace } from '../state/settings';
import { Viz2DPage } from './viz/Viz2DPage';

// Three.js (about 550 kB) is only fetched when the 3D mode is opened.
const Viz3DPage = lazy(() => import('./VisualizerPage').then(m => ({ default: m.VisualizerPage })));

/**
 * The Visualizer workspace hosts two renderers that share one project, one playback clock and the shared
 * settings (fall speed and visual sustain). Switching modes keeps the playback position and all settings,
 * and the last chosen mode is remembered on this device. 2D Classic is the default for new users.
 */
export function VisualizerWorkspace({ go }: { go: (w: Workspace) => void }) {
  const st = useSettings();
  const modeSwitch = (
    <Segmented label="Visualizer mode" value={st.vizMode} onChange={vizMode => updateSettings({ vizMode })}
      options={[{ value: '2d', label: '2D Classic' }, { value: '3d', label: '3D Perspective' }]} />
  );
  if (st.vizMode === '3d') {
    return (
      <Suspense fallback={<div className="page"><div className="viz-stage"><div className="viz-fallback">Loading 3D view…</div></div></div>}>
        <Viz3DPage go={go} modeSwitch={modeSwitch} />
      </Suspense>
    );
  }
  return <Viz2DPage go={go} modeSwitch={modeSwitch} />;
}
