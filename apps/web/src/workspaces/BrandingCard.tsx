import { BRAND_FONTS, BRAND_POSITIONS, BRAND_POS_LABEL, type BrandPos } from '@musica-lab/visualizer';
import { Button, Segmented, Select, Slider, Switch } from '../ui/kit';
import { chooseLogo, removeLogo, updateBranding, useBranding } from '../state/branding';
import { VideoPreview, type PreviewProps } from './VideoPreview';

const pct = (v: number) => `${Math.round(v * 100)}%`;

function PosGrid({ label, value, onChange }: { label: string; value: BrandPos; onChange: (p: BrandPos) => void }) {
  return (
    <div className="field"><span className="label">{label}</span>
      <div role="radiogroup" aria-label={label} style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 34px)', gap: 4 }}>
        {BRAND_POSITIONS.map(p => (
          <button key={p} type="button" role="radio" aria-checked={value === p} aria-label={BRAND_POS_LABEL[p]} title={BRAND_POS_LABEL[p]} onClick={() => onChange(p)}
            style={{ width: 34, height: 24, borderRadius: 5, border: '1px solid var(--border-strong, #666)', background: value === p ? 'var(--accent, #8fa8d8)' : 'transparent', cursor: 'pointer' }} />
        ))}
      </div>
    </div>
  );
}

/** Optional performer name, song name and logo on the exported video, with a preview of the finished picture. */
export function BrandingCard(preview: PreviewProps) {
  const { height } = preview;
  const { settings: b, logoName, logoRemembered, error, busy } = useBranding();
  return (
    <div className="card card-pad stack" aria-labelledby="brand-h">
      <h2 id="brand-h">Name, song and logo</h2>
      <p className="dim" style={{ fontSize: '0.86em' }}>Optional, off by default. Shown on the exported video exactly as in the preview below. The logo stays on this computer.</p>
      <Switch label="Add name / song / logo to the video" checked={b.enabled} onChange={enabled => updateBranding({ enabled })} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 18, alignItems: 'start' }}>
        <div className="card card-pad stack">
          <label className="field"><span className="label">Song name</span><input className="input" type="text" maxLength={120} value={b.songTitle} placeholder="The song you are covering" onChange={e => updateBranding({ songTitle: e.target.value, ...(e.target.value ? { enabled: true } : {}) })} /></label>
          <Select label="Song font" value={b.songFont} onChange={songFont => updateBranding({ songFont })} options={Object.entries(BRAND_FONTS).map(([value, f]) => ({ value, label: f.label }))} />
          <Slider label="Song size" value={b.songSize} min={0.02} max={0.12} step={0.005} onChange={songSize => updateBranding({ songSize })} format={v => `${Math.round(v * height)} px`} />
          <Slider label="Song opacity" value={b.songOpacity} min={0.1} max={1} step={0.05} onChange={songOpacity => updateBranding({ songOpacity })} format={pct} />
          <label className="field"><span className="label">Song colour</span><input type="color" value={b.songColor} onChange={e => updateBranding({ songColor: e.target.value })} aria-label="Song colour" /></label>
          <PosGrid label="Song position" value={b.songPos} onChange={songPos => updateBranding({ songPos })} />
        </div>
        <div className="card card-pad stack">
          <label className="field"><span className="label">Performer name</span><input className="input" type="text" maxLength={80} value={b.name} placeholder="Your name" onChange={e => updateBranding({ name: e.target.value })} /></label>
          <Select label="Name font" value={b.nameFont} onChange={nameFont => updateBranding({ nameFont })} options={Object.entries(BRAND_FONTS).map(([value, f]) => ({ value, label: f.label }))} />
          <Slider label="Name size" value={b.nameSize} min={0.02} max={0.12} step={0.005} onChange={nameSize => updateBranding({ nameSize })} format={v => `${Math.round(v * height)} px`} />
          <Slider label="Name opacity" value={b.nameOpacity} min={0.1} max={1} step={0.05} onChange={nameOpacity => updateBranding({ nameOpacity })} format={pct} />
          <div className="row">
            <label className="field"><span className="label">Text colour</span><input type="color" value={b.textColor} onChange={e => updateBranding({ textColor: e.target.value })} aria-label="Text colour" /></label>
            <Switch label="Soft shadow" checked={b.nameShadow} onChange={nameShadow => updateBranding({ nameShadow })} />
          </div>
          <span className="label">Text alignment</span>
          <Segmented label="Text alignment" value={b.nameAlign} onChange={nameAlign => updateBranding({ nameAlign })} options={[{ value: 'auto', label: 'Auto' }, { value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }]} />
          <PosGrid label="Name position" value={b.namePos} onChange={namePos => updateBranding({ namePos })} />
        </div>
        <div className="card card-pad stack">
          <div className="field"><span className="label">Logo: image or video</span>
            <label className="btn" style={{ cursor: 'pointer', alignSelf: 'flex-start' }}>{logoName ? 'Change logo…' : 'Choose logo…'}<input type="file" hidden disabled={!!busy} accept="image/png,image/jpeg,image/webp,image/gif,video/*,.mp4,.m4v,.webm,.mov,.mkv,.avi,.wmv,.flv,.ogv,.mpg,.mpeg,.3gp,.ts" onChange={e => { const f = e.target.files?.[0]; if (f) void chooseLogo(f); e.target.value = ''; }} /></label>
            <span className="dim" style={{ fontSize: '0.82em' }}>Pictures: PNG, JPEG or WebP up to 4 MB. Videos: MP4, WebM, MOV, MKV, AVI, GIF and more, under 10 MB. A video logo loops without sound (a converted video keeps its first 60 seconds).</span></div>
          {busy && <p className="muted" role="status">{busy}</p>}
          {logoName && <div className="row"><span className="dim" style={{ fontSize: '0.84em' }}>{logoName}{logoRemembered ? '' : ' (used until the app closes, not remembered)'}</span><Button size="sm" variant="ghost" onClick={removeLogo}>Remove logo</Button></div>}
          {error && <p style={{ color: 'var(--danger)' }} role="alert">{error}</p>}
          <Switch label="Show logo" checked={b.showLogo} onChange={showLogo => updateBranding({ showLogo })} />
          <Slider label="Logo size" value={b.logoSize} min={0.04} max={0.4} step={0.01} onChange={logoSize => updateBranding({ logoSize })} format={v => `${Math.round(v * height)} px high`} />
          <Slider label="Logo opacity" value={b.logoOpacity} min={0.1} max={1} step={0.05} onChange={logoOpacity => updateBranding({ logoOpacity })} format={pct} />
          <PosGrid label="Logo position" value={b.logoPos} onChange={logoPos => updateBranding({ logoPos })} />
          <Slider label="Distance from the edge" value={b.margin} min={0} max={0.12} step={0.005} onChange={margin => updateBranding({ margin })} format={v => `${Math.round(v * height)} px`} />
        </div>
      </div>
      <h3>Preview</h3>
      <VideoPreview {...preview} />
    </div>
  );
}
