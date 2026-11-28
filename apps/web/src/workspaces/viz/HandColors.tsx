import { Switch } from '../../ui/kit';
import { updateViz, useSettings } from '../../state/settings';

/** Colour falling notes by hand (shared by 2D, 3D and video export). Hands come from the split point or the Studio's manual choice. */
export function HandColorControls() {
  const v = useSettings().viz;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <Switch label="Colour notes by hand" checked={!!v.handColors} onChange={handColors => updateViz({ handColors })} hint="Left and right hand from the split point, or as you set them in Studio." />
      {v.handColors && (
        <div className="row">
          <label className="field"><span className="label">Left hand</span><input type="color" value={v.leftColor ?? '#5aa9ff'} onChange={e => updateViz({ leftColor: e.target.value })} aria-label="Left-hand colour" /></label>
          <label className="field"><span className="label">Right hand</span><input type="color" value={v.rightColor ?? '#ffa04d'} onChange={e => updateViz({ rightColor: e.target.value })} aria-label="Right-hand colour" /></label>
        </div>
      )}
    </div>
  );
}
