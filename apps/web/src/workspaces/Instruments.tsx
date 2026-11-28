import { useEffect, useMemo, useState } from 'react';
import { AUTO_INSTRUMENT_ID, BASIC_VOICE_ID, CATEGORIES, INSTRUMENTS, distinctInstruments, findInstrument, type Category, type InstrumentDef } from '@musica-lab/instruments';
import { Button, EmptyState, IconButton, Switch } from '../ui/kit';
import { Icon } from '../ui/icons';
import { updateSettings, useSettings, isDesktop } from '../state/settings';
import { useStudio } from '../state/studio';
import { useInstrumentHost } from '../instruments/host';
import { ImportedBanks } from './ImportedBanks';
import { useUserLibrary } from '../instruments/library';

type Filter = 'All' | 'Favourites' | Category;
const nameOf = (id: string): string => id === BASIC_VOICE_ID ? 'Basic voice (built-in)' : id === AUTO_INSTRUMENT_ID ? 'Automatic (follow the file)' : findInstrument(id)?.name ?? (id.startsWith('user:') ? 'Imported instrument (its SoundFont is not in the library: basic voice is used)' : id);

const PIANO_TAGS = ['Grand', 'Upright', 'Vintage', 'Mellow', 'Warm', 'Soft', 'Intimate', 'Romantic', 'Classical', 'Concert', 'Bright', 'Electric'];

const VIEW_KEY = 'musica-lab.instrumentView';
interface View { cat: Filter; q: string; expressive: boolean; tag: string }
const loadView = (): View => { const d: View = { cat: 'All', q: '', expressive: false, tag: '' }; try { const o = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null') as Partial<View> | null; if (!o) return d; return { cat: typeof o.cat === 'string' && (['All', 'Favourites', 'Imported', ...CATEGORIES] as string[]).includes(o.cat) ? o.cat as Filter : 'All', q: typeof o.q === 'string' ? o.q : '', expressive: o.expressive === true, tag: typeof o.tag === 'string' ? o.tag : '' }; } catch { return d; } };

export function Instruments() {
  const st = useSettings();
  const s = useStudio();
  const host = useInstrumentHost();
  const [cat, setCat] = useState<Filter>(() => loadView().cat);
  const [q, setQ] = useState(() => loadView().q);
  const [expressive, setExpressive] = useState(() => loadView().expressive);
  const [tag, setTag] = useState(() => loadView().tag);
  useEffect(() => { try { localStorage.setItem(VIEW_KEY, JSON.stringify({ cat, q, expressive, tag })); } catch { /* not remembered */ } }, [cat, q, expressive, tag]);
  const desktop = isDesktop();
  useUserLibrary();
  const fav = (id: string) => updateSettings(p => ({ favourites: p.favourites.includes(id) ? p.favourites.filter(x => x !== id) : [...p.favourites, id] }));
  const pool = expressive ? INSTRUMENTS : distinctInstruments();
  const pianoTag = cat === 'Piano' ? tag : '';
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return pool.filter(i => (cat === 'All' || (cat === 'Favourites' ? st.favourites.includes(i.id) : i.category === cat)) && (!pianoTag || (i.tags ?? []).includes(pianoTag))
      && words.every(w => `${i.name} ${i.category} ${(i.tags ?? []).join(' ')}`.toLowerCase().includes(w)));
  }, [pool, cat, q, st.favourites, pianoTag]);
  const pianoTags = PIANO_TAGS.map(t => ({ t, n: pool.filter(i => i.category === 'Piano' && i.tags?.includes(t)).length })).filter(x => x.n > 0);
  const counts = (c: Category) => pool.filter(i => i.category === c).length;
  const current = s.defaultInstrument;
  const specials: { id: string; name: string; detail: string }[] = [
    { id: AUTO_INSTRUMENT_ID, name: 'Automatic (follow the file)', detail: 'Each channel plays the instrument its MIDI file asks for (program changes), Grand Piano before the first one. Channel 10 plays the drum kit.' },
    { id: BASIC_VOICE_ID, name: 'Basic voice (built-in)', detail: 'A tiny synthesized voice that works instantly and offline, with no sound bank. A fallback, not a realistic instrument.' },
  ];
  const row = (id: string, name: string, badge: string, detail: string, icon: 'piano' | 'volume' | 'sliders') => (
    <div className={`list-item${s.previewPlaying === id || s.previewing === id ? ' previewing' : ''}`} key={id} aria-current={current === id ? 'true' : undefined} style={current === id ? { outline: '2px solid var(--accent)', outlineOffset: -2 } : undefined}>
      <div className="art" style={{ width: 40, height: 40, borderRadius: 'var(--radius-s)', background: 'var(--accent-soft)', display: 'grid', placeItems: 'center', color: 'var(--accent)' }}><Icon name={icon} /></div>
      <div className="grow" style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 600 }}>{name} <span className="badge neutral">{badge}</span>{current === id && <span className="badge" style={{ marginLeft: 6 }}>In use</span>}</div>
        <div className="dim" style={{ fontSize: '0.84em' }}>{detail}</div>
      </div>
      {s.previewPlaying === id
        ? <Button size="sm" variant="primary" onClick={() => s.stopPreview()}><span className="eq-bars" aria-hidden="true"><i /><i /><i /><i /></span> Playing · stop</Button>
        : <Button icon="volume" size="sm" disabled={s.previewing !== null} onClick={() => void s.previewInstrument(id)}>{s.previewing === id ? <><span className="spin" aria-hidden="true" /> Preparing…</> : 'Preview'}</Button>}
      <Button size="sm" variant={current === id ? '' : 'primary'} disabled={current === id} onClick={() => s.setDefaultInstrument(id)}>{current === id ? 'Selected' : 'Use'}</Button>
      {id !== AUTO_INSTRUMENT_ID && <IconButton icon={st.favourites.includes(id) ? 'starFill' : 'star'} label={st.favourites.includes(id) ? 'Remove favourite' : 'Add favourite'} active={st.favourites.includes(id)} onClick={() => fav(id)} />}
    </div>
  );
  const detailOf = (i: InstrumentDef) => i.description
    ? `${i.description}${i.tags?.length ? ` · ${i.tags.join(', ')}` : ''}`
    : `${i.variant === 'main' ? 'General MIDI' : i.variant === 'variation' ? 'Variation' : i.variant === 'section' ? 'Section' : 'Dynamics on CC2'} · bank ${i.bank}, program ${i.program}`;

  return (
    <div className="page scroll">
      <div className="card card-pad stack">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2>Instrument library</h2>
          <span className="badge neutral">{distinctInstruments().length} sampled instruments</span>
        </div>
        <div className="row" style={{ gap: 16, flexWrap: 'wrap' }}>
          <div className="stat"><b>{nameOf(current)}</b><span>used by this project</span></div>
          <div className="stat"><b>{Object.keys(s.instruments).length}</b><span>channel{Object.keys(s.instruments).length === 1 ? '' : 's'} with their own instrument</span></div>
        </div>
        {(host.phase !== 'idle' || s.audioPreparing) && (
          <div className="chip" role="status" aria-live="polite"><span className="dot" />{host.phase === 'loading' ? `Loading the instrument bank${host.loadFraction > 0 && host.loadFraction < 1 ? ` ${Math.round(host.loadFraction * 100)}%` : '…'}` : `Rendering ${Math.round(host.progress * 100)}%`}</div>
        )}
        <p className="muted" style={{ fontSize: '0.88em' }}>
          Sounds come from the bundled <b>MuseScore_General</b> SoundFont (MIT licence) and two extra sampled pianos from <b>FreePats</b> (public domain, CC0), played by the SpessaSynth engine. They are stored with the app and cached on this device, so they work offline after the first use.
          Playback and exported videos use exactly the same renderer. Pick an instrument for the whole project here, or per channel in the Studio inspector.
        </p>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <input className="input" style={{ minWidth: 220 }} type="search" placeholder="Search instruments" aria-label="Search instruments" value={q} onChange={e => setQ(e.target.value)} />
          <Switch label="Include expressive variants" hint="Same sounds with dynamics on CC2" checked={expressive} onChange={setExpressive} />
        </div>
        <div className="cat-row" role="group" aria-label="Categories">
          {(['All', 'Favourites', ...CATEGORIES] as Filter[]).map(c => <button key={c} type="button" className="cat" aria-pressed={cat === c} onClick={() => setCat(c)}>{c}{c !== 'All' && c !== 'Favourites' ? ` ${counts(c)}` : ''}</button>)}
        </div>
        {cat === 'Piano' && pianoTags.length > 0 && (
          <div className="cat-row" role="group" aria-label="Piano sound">
            <button type="button" className="cat" aria-pressed={!tag} onClick={() => setTag('')}>Any sound</button>
            {pianoTags.map(({ t, n }) => <button key={t} type="button" className="cat" aria-pressed={tag === t} onClick={() => setTag(tag === t ? '' : t)}>{t} {n}</button>)}
          </div>
        )}
        <div className="list">
          {cat === 'All' && !q.trim() && specials.map(x => row(x.id, x.name, 'Mode', x.detail, x.id === BASIC_VOICE_ID ? 'sliders' : 'piano'))}
          {shown.map(i => row(i.id, i.name, i.category, detailOf(i), 'piano'))}
        </div>
        {!shown.length && <EmptyState icon="piano" title="No instruments match">{cat === 'Favourites' ? 'Star an instrument to find it here.' : 'Try another category or search.'}</EmptyState>}
      </div>

      <ImportedBanks />

      <div className="card card-pad stack">
        <h2>Sound bank and licence</h2>
        <p className="muted" style={{ fontSize: '0.88em' }}>
          MuseScore_General 0.2.0 (SoundFont 3), MIT licence. Copyright 2000-2002, 2008 Frank Wen (Fluid R3); mono conversion 2014-2017 Michael Cowgill; adaptation 2018-2019 S. Christian Collins;
          further samples by Ethan Winer, Michael Schorsch and others as listed in the sample-sources file of the bank. Synthesizer engine: spessasynth_core (Apache-2.0).
          Full notices are in THIRD_PARTY_NOTICES.md and in the soundfonts folder shipped with the app.
        </p>
        <p className="muted" style={{ fontSize: '0.88em' }}>
          Warm Upright (Kawai): Upright Piano KW 2022-02-21, recorded by Gonzalo and Roberto. Historic Player Piano: Piano FB 2020-04-01, recorded by Piotr Barcz from a Francis Bacon player piano. Both from freepats.zenvoid.org under Creative Commons CC0 1.0.
        </p>
      </div>
    </div>
  );
}
