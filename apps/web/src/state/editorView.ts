import { useSyncExternalStore } from 'react';
import type { Theme2D } from '@musica-lab/visualizer';

/**
 * How the editors are set up: the Studio's tool, snap and zoom, and a visualizer theme that is still being edited. Remembered on this
 * device and included in the recovery backup, so that work comes back exactly as it was.
 */
export interface EditorView { snap: string; tool: 'select' | 'draw'; pxPerBeat: number; rowH: number; follow: boolean; showVel: boolean; themeDraft: Theme2D | null }
export const DEFAULT_VIEW: EditorView = { snap: '16', tool: 'select', pxPerBeat: 96, rowH: 16, follow: true, showVel: true, themeDraft: null };
const KEY = 'musica-lab.editorView';

/** Accepts only well-formed values; anything else keeps the default. */
export function normalizeView(v: unknown): EditorView {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const num = (x: unknown, lo: number, hi: number, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
  const bool = (x: unknown, d: boolean) => (typeof x === 'boolean' ? x : d);
  const t = o.themeDraft as Partial<Theme2D> | null | undefined;
  return {
    snap: typeof o.snap === 'string' && /^(off|bar|beat|\d{1,3})$/.test(o.snap) ? o.snap : DEFAULT_VIEW.snap, tool: o.tool === 'draw' ? 'draw' : 'select',
    pxPerBeat: num(o.pxPerBeat, 24, 400, DEFAULT_VIEW.pxPerBeat), rowH: num(o.rowH, 10, 28, DEFAULT_VIEW.rowH), follow: bool(o.follow, true), showVel: bool(o.showVel, true),
    themeDraft: t && typeof t === 'object' && typeof t.id === 'string' && typeof t.name === 'string' && Array.isArray(t.palette) && t.palette.length > 0 ? (t as Theme2D) : null,
  };
}
let state: EditorView = (() => { try { return normalizeView(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { return { ...DEFAULT_VIEW }; } })();
const listeners = new Set<() => void>();
export const getEditorView = (): EditorView => state;
export const subscribeEditorView = (f: () => void): (() => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function updateEditorView(patch: Partial<EditorView>): void {
  state = { ...state, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* not remembered */ }
  listeners.forEach(f => f());
}
/** Like useState, for one value of the editor setup. */
export function useEditorValue<K extends keyof EditorView>(key: K): [EditorView[K], (v: EditorView[K] | ((old: EditorView[K]) => EditorView[K])) => void] {
  const value = useSyncExternalStore(subscribeEditorView, () => state[key]);
  return [value, v => updateEditorView({ [key]: typeof v === 'function' ? (v as (old: EditorView[K]) => EditorView[K])(state[key]) : v } as Partial<EditorView>)];
}
