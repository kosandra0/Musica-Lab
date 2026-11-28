import { HAND_PRESETS, THEME_FAMILIES, familyOf } from '@musica-lab/visualizer';
import { Select } from '../ui/kit';
import { updateSettings, updateViz, updateViz2d, useSettings } from '../state/settings';

/**
 * Picks matching looks for the 2D visualizer, the 3D piano and the hand appearance in one step. Each can still be changed on its own afterwards.
 * It never touches the interface theme (Settings > Appearance), so a light interface can show a dark cinematic visualization.
 */
export function ThemeFamilyPicker() {
  const st = useSettings();
  const fam = familyOf(st.viz2d.themeId, st.viz.themeId);
  const hand = HAND_PRESETS.find(h => h.id === (st.viz.hands?.preset ?? st.handsPreset));
  return (
    <>
      <Select label="Theme family" value={fam?.id ?? 'custom'} onChange={id => {
        const f = THEME_FAMILIES.find(x => x.id === id); if (!f) return;
        updateViz2d({ themeId: f.theme2d }); updateViz({ themeId: f.theme3d, hands: { ...st.viz.hands, preset: f.hands, overrides: {} } }); updateSettings({ handsPreset: f.hands }); // the look is applied to the 3D hands (on or off stays as it was)
      }} options={[...THEME_FAMILIES.map(f => ({ value: f.id, label: f.name })), { value: 'custom', label: 'Custom mix' }]} />
      <p className="dim" style={{ fontSize: '0.82em' }}>
        {fam ? `${fam.note} ` : 'Your 2D and 3D themes are chosen separately. '}A family sets the 2D theme, the 3D theme and the hand look together; change any of them afterwards.
        Hand look: {hand?.name ?? '—'} (used by the 3D hands when they are switched on).
      </p>
    </>
  );
}
