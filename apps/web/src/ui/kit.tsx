import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './icons';

export function IconButton({ icon, label, active, className = '', ...rest }: { icon: IconName; label: string; active?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`iconbtn ${active ? 'on' : ''} ${className}`} aria-label={label} data-tip={label} aria-pressed={active === undefined ? undefined : active} {...rest}>
      <Icon name={icon} />
    </button>
  );
}

export function Button({ icon, children, variant = '', size = '', ...rest }: { icon?: IconName; variant?: 'primary' | 'ghost' | 'danger' | ''; size?: 'sm' | '' } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`btn ${variant} ${size}`} {...rest}>
      {icon && <Icon name={icon} size="sm" />}
      {children}
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(o => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Slider({ label, value, min, max, step = 1, onChange, format }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  const id = useId();
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div className="field">
      <label className="row" htmlFor={id} style={{ justifyContent: 'space-between' }}>
        <span className="label">{label}</span><span className="dim" style={{ fontVariantNumeric: 'tabular-nums' }}>{format ? format(value) : value}</span>
      </label>
      <input id={id} className="slider" type="range" min={min} max={max} step={step} value={value} style={{ ['--fill' as string]: `${fill}%` }} onChange={e => onChange(Number(e.target.value))} />
    </div>
  );
}

export function Select<T extends string>({ label, value, options, onChange, inline }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; inline?: boolean }) {
  const id = useId();
  return (
    <div className={inline ? 'row' : 'field'}>
      <label className="label" htmlFor={id} style={inline ? { fontSize: '0.86em', color: 'var(--text-2)' } : undefined}>{label}</label>
      <select id={id} className="select" value={value} onChange={e => onChange(e.target.value as T)}>
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

export function Switch({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  const id = useId();
  return (
    <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
      <label htmlFor={id} className="grow"><div>{label}</div>{hint && <div className="dim" style={{ fontSize: '0.82em' }}>{hint}</div>}</label>
      <input id={id} className="switch" type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} />
    </div>
  );
}

export function Collapsible({ title, defaultOpen = false, children }: { title: string; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className={`coll ${open ? 'open' : ''}`}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}><Icon name="chevron" size="sm" />{title}</button>
      <div className="coll-body" id={id} role="region" aria-label={title} inert={!open}><div><div className="stack">{children}</div></div></div>
    </div>
  );
}

export interface MenuItem { label: string; icon?: IconName; shortcut?: string; disabled?: boolean; onSelect: () => void; separatorBefore?: boolean }

/** Context menu positioned at the pointer. Closes on Escape, outside click, scroll or resize. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useEffect(() => {
    const el = ref.current;
    if (el) { const r = el.getBoundingClientRect(); setPos({ x: Math.min(x, window.innerWidth - r.width - 8), y: Math.min(y, window.innerHeight - r.height - 8) }); el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus(); }
    const close = (e: Event) => { if (e instanceof KeyboardEvent) { if (e.key === 'Escape') onClose(); } else if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('keydown', close); window.addEventListener('pointerdown', close, true); window.addEventListener('resize', onClose);
    return () => { window.removeEventListener('keydown', close); window.removeEventListener('pointerdown', close, true); window.removeEventListener('resize', onClose); };
  }, [x, y, onClose]);
  // placed on the page itself: inside an animated or glass panel "fixed" would be measured from that panel, far from the pointer
  return createPortal(
    <div className="menu" ref={ref} role="menu" style={{ left: pos.x, top: pos.y }} onContextMenu={e => e.preventDefault()}>
      {items.map((it, i) => (
        <div key={i}>
          {it.separatorBefore && <hr />}
          <button type="button" role="menuitem" disabled={it.disabled} onClick={() => { it.onSelect(); onClose(); }}>
            {it.icon ? <Icon name={it.icon} size="sm" /> : <span style={{ width: 15 }} />}{it.label}{it.shortcut && <span className="kbd">{it.shortcut}</span>}
          </button>
        </div>
      ))}
    </div>, document.fullscreenElement ?? document.body,
  );
}

/** Confirmation / information dialog with focus on the primary action and Escape to cancel. */
export function Dialog({ title, children, onClose, actions, wide }: { title: string; children: ReactNode; onClose: () => void; actions: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={wide ? 'dialog wide' : 'dialog'} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <h2>{title}</h2>
        <div className="stack muted">{children}</div>
        <div className="actions">{actions}</div>
      </div>
    </div>
  );
}

export interface ToastItem { id: number; kind: 'info' | 'success' | 'error' | 'warn'; text: string }

export function Toasts({ items, dismiss }: { items: ToastItem[]; dismiss: (id: number) => void }) {
  return (
    <div className="toasts" role="region" aria-label="Notifications" aria-live="polite">
      {items.map(t => (
        <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
          <Icon name={t.kind === 'error' || t.kind === 'warn' ? 'alert' : t.kind === 'success' ? 'check' : 'info'} />
          <div className="grow">{t.text}</div>
          <button type="button" className="iconbtn" style={{ width: 24, height: 24 }} aria-label="Dismiss" onClick={() => dismiss(t.id)}><Icon name="x" size="sm" /></button>
        </div>
      ))}
    </div>
  );
}

export function EmptyState({ icon, title, children, actions }: { icon: IconName; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="empty">
      <div className="art"><Icon name={icon} size="lg" /></div>
      <h2>{title}</h2>
      {children && <p className="muted">{children}</p>}
      {actions && <div className="row" style={{ justifyContent: 'center' }}>{actions}</div>}
    </div>
  );
}
