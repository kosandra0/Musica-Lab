import { describe, expect, it, vi } from 'vitest';
// the few browser things the settings modules touch when they load
vi.hoisted(() => {
  const mem = new Map<string, string>(), el = { dataset: {} as Record<string, string>, style: { setProperty: () => {}, removeProperty: () => {} }, classList: { add: () => {}, toggle: () => {}, remove: () => {} } };
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } },
    document: { documentElement: el, baseURI: 'http://localhost/', getElementById: () => null, createElement: () => ({ ...el }), head: { appendChild: () => {} }, addEventListener: () => {} }, window: { matchMedia: () => ({ matches: false, addEventListener: () => {} }), addEventListener: () => {} },
  });
});
import { Studio } from '../src/state/studio';
import { memoryStore } from '../src/state/recovery';
import { getSettings, updateViz, updateViz2d } from '../src/state/settings';
import { getBranding, updateBranding } from '../src/state/branding';
import { getEditorView, normalizeView, updateEditorView } from '../src/state/editorView';
import { closeWarning } from '../src/state/closeWarning';

const started = () => { const s = new Studio(), store = memoryStore(); s.useRecoveryStore(store, 10); s.startLifecycle(); return { s, store }; };

describe('closing with unsaved work', () => {
  it('nothing changed: nothing to ask about and no backup', async () => {
    const { s, store } = started();
    expect(s.hasUnsaved).toBe(false);
    expect(await s.backupForClose()).toBeNull(); expect(store.value).toBeNull();
  });
  it('a visualizer change alone counts, and changing it back does not', () => {
    const { s } = started(), before = getSettings().viz2d.sustainLength;
    updateViz2d({ sustainLength: 0.5 }); expect(s.visualUnsaved).toBe(true); expect(s.hasUnsaved).toBe(true);
    updateViz2d({ sustainLength: before }); expect(s.hasUnsaved).toBe(false);
  });
  it('the backup restores notes and the exact Studio, Sound and Visualizer settings', async () => {
    const { s, store } = started();
    s.loadDemo(); s.edit('up', n => n.map(x => ({ ...x, pitch: x.pitch + 1 })));
    updateViz({ camera: 'top', fov: 55 }); updateViz2d({ sustainLength: 0.4 }); updateBranding({ enabled: true, name: 'Test Player' });
    updateEditorView({ snap: '8', pxPerBeat: 150, tool: 'draw' });
    s.setSpeed(1.5); s.setVolume(0.6); s.setFineTune(12);
    const fx = structuredClone(s.effects); fx.enabled = true; fx.reverb.enabled = true; fx.reverb.mix = 0.33; s.setEffects(fx);
    const notes = s.notes.map(n => n.pitch);
    expect(await s.backupForClose()).toBeNull();
    expect(store.value?.session?.speed).toBe(1.5);

    // the next start, with everything different
    updateViz({ camera: 'classic', fov: 42 }); updateViz2d({ sustainLength: 1 }); updateBranding({ enabled: false, name: '' }); updateEditorView(normalizeView(null));
    const next = new Studio(); next.useRecoveryStore(store, 10); next.setSpeed(1); next.setVolume(1);
    await next.checkRecovery(store); await next.recoverNow();
    expect(next.notes.map(n => n.pitch)).toEqual(notes);
    expect([getSettings().viz.camera, getSettings().viz.fov, getSettings().viz2d.sustainLength]).toEqual(['top', 55, 0.4]);
    expect([getBranding().settings.enabled, getBranding().settings.name]).toEqual([true, 'Test Player']);
    expect([getEditorView().snap, getEditorView().pxPerBeat, getEditorView().tool]).toEqual(['8', 150, 'draw']);
    expect([next.speed, next.volume, next.fineTuneCents, next.effects.reverb.mix]).toEqual([1.5, 0.6, 12, 0.33]);
    expect(next.hasUnsaved).toBe(true);
  });
  it('reports when the backup cannot be written', async () => {
    const { s, store } = started(); store.write = vi.fn(async () => { throw new Error('disk full'); });
    s.loadDemo(); s.edit('up', n => n.map(x => ({ ...x, pitch: x.pitch + 1 })));
    expect(await s.backupForClose()).toBe('disk full');
  });
  it('words the warning for what is going on', () => {
    expect(closeWarning({ rendering: true, recording: false, project: false, visual: false })).toEqual({ title: 'Stop rendering and close?', body: expect.stringContaining('will not be saved') });
    const both = closeWarning({ rendering: false, recording: false, project: true, visual: true });
    expect(both.title).toBe('Close without saving?'); expect(both.body).toContain('Studio and Sound'); expect(both.body).toContain('Visualizer'); expect(both.body).toContain('recovery backup');
  });
  it('ignores a damaged editor setup', () => { expect(normalizeView({ snap: '<x>', pxPerBeat: 1e9, themeDraft: { id: 1 } })).toMatchObject({ snap: '16', pxPerBeat: 400, themeDraft: null }); });
});
