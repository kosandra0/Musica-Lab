import { useCallback, useEffect, useState } from 'react';
import { ContextMenu, type MenuItem } from './kit';

type Field = HTMLInputElement | HTMLTextAreaElement;
const textField = (t: EventTarget | null): Field | null =>
  t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && /^(text|search|number|url|email|password|)$/.test(t.getAttribute('type') ?? '')) ? t : null;

/**
 * The web view's own right-click menu (Back, Refresh, Save as, Print) never appears. Places with their own menu keep it; in a text field a
 * small menu in the app's look offers editing.
 */
export function NoBrowserMenu() {
  const [at, setAt] = useState<{ x: number; y: number; field: Field; start: number | null; end: number | null } | null>(null);
  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return; // the app opened its own menu there
      e.preventDefault();
      const field = textField(e.target);
      setAt(field && !field.disabled ? { x: e.clientX, y: e.clientY, field, start: field.selectionStart, end: field.selectionEnd } : null);
    };
    document.addEventListener('contextmenu', onMenu);
    return () => document.removeEventListener('contextmenu', onMenu);
  }, []);
  const close = useCallback(() => setAt(null), []);
  if (!at) return null;
  const { field, start, end } = at;
  const back = () => { field.focus(); if (start !== null && end !== null) field.setSelectionRange(start, end); };
  const selected = start === null || end === null || end > start;
  const items: MenuItem[] = [
    { label: 'Cut', shortcut: 'Ctrl+X', disabled: !selected || field.readOnly, onSelect: () => { back(); document.execCommand('cut'); } },
    { label: 'Copy', shortcut: 'Ctrl+C', disabled: !selected, onSelect: () => { back(); document.execCommand('copy'); } },
    // reading the clipboard from a menu would bring up the web view's permission prompt, so pasting stays on the keyboard
    { label: 'Paste: press Ctrl+V', disabled: true, onSelect: () => undefined },
    { label: 'Select all', shortcut: 'Ctrl+A', separatorBefore: true, onSelect: () => { field.focus(); field.select(); } },
  ];
  return <ContextMenu x={at.x} y={at.y} items={items} onClose={close} />;
}
