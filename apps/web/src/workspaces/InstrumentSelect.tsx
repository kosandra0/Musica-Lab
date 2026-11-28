import { useId } from 'react';
import { AUTO_INSTRUMENT_ID, BASIC_VOICE_ID, CATEGORIES, distinctInstruments, userBanks, userInstrumentId, selectablePresets } from '@musica-lab/instruments';
import { useUserLibrary } from '../instruments/library';

/** A compact instrument chooser grouped by category. `inheritLabel` adds an entry meaning "use the project instrument" (value ''). */
export function InstrumentSelect({ label, value, onChange, inheritLabel, includeAuto = true }: { label: string; value: string; onChange: (v: string) => void; inheritLabel?: string; includeAuto?: boolean }) {
  const id = useId();
  useUserLibrary();
  const all = distinctInstruments();
  return (
    <div className="field">
      <label className="label" htmlFor={id}>{label}</label>
      <select id={id} className="select" value={value} onChange={e => onChange(e.target.value)}>
        {inheritLabel !== undefined && <option value="">{inheritLabel}</option>}
        <optgroup label="Modes">
          {includeAuto && <option value={AUTO_INSTRUMENT_ID}>Automatic (follow the file)</option>}
          <option value={BASIC_VOICE_ID}>Basic voice (built-in)</option>
        </optgroup>
        {CATEGORIES.map(c => (
          <optgroup key={c} label={c}>
            {all.filter(i => i.category === c).map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
          </optgroup>
        ))}
        {userBanks().map(b => (
          <optgroup key={b.id} label={`Imported: ${b.name}`}>
            {selectablePresets(b.presets).map(p => { const v = userInstrumentId(b.id, p); return <option key={v} value={v}>{p.name}</option>; })}
          </optgroup>
        ))}
      </select>
    </div>
  );
}
