import { resolveTheme2D, type VizSettings } from '@musica-lab/visualizer';
import type { Studio } from '../state/studio';
import type { Settings } from '../state/settings';
import { getBranding } from '../state/branding';
import { scoreStripFor } from '../state/scoreStripFor';
import { sharedViz } from '../state/vizShared';
import type { ExportSnapshot } from './video2d';
import type { Export3DSnapshot } from './video3d';

/**
 * Frozen copies of everything a video is made from: later edits or setting changes cannot affect a running render. The video preview uses
 * the same two functions, so that it shows what will be exported.
 */
export function snapshot2d(s: Studio, st: Settings, shared: VizSettings): ExportSnapshot {
  const theme = resolveTheme2D(st.viz2d.themeId, st.customThemes2d);
  return {
    notes: [...s.playNotes], timeline: s.playTimeline, cc64: [...s.cc64], controllers: s.cc.map(e => ({ ...e })), channelInstruments: { ...s.instruments }, defaultInstrument: s.defaultInstrument,
    effects: structuredClone(s.effects), fineTuneCents: s.fineTuneCents, volume: s.volume, branding: { ...getBranding().settings }, logo: getBranding().logo,
    settings: { ...st.viz2d }, theme: { ...theme, palette: [...theme.palette] }, shared: { ...shared },
  };
}
export function snapshot3d(s: Studio, st: Settings, shared: VizSettings = sharedViz(st.viz, s.score.splitPitch)): Export3DSnapshot {
  const v = st.viz;
  return {
    notes: [...s.playNotes], timeline: s.playTimeline, cc64: [...s.cc64], controllers: s.cc.map(e => ({ ...e })), channelInstruments: { ...s.instruments }, defaultInstrument: s.defaultInstrument,
    effects: structuredClone(s.effects), fineTuneCents: s.fineTuneCents, volume: s.volume, branding: { ...getBranding().settings }, logo: getBranding().logo, shared: { ...shared },
    themeId: v.themeId, customAccent: v.customAccent, camera: v.camera, fov: v.fov, camHeight: v.camHeight ?? 1, camDistance: v.camDistance ?? 1, lightLevel: v.lightLevel ?? 1, glossyKeys: !!v.glossyKeys,
    cameraMotion: v.cameraMotion, showKeyboard: v.showKeyboard, hands: structuredClone(v.hands),
    keyboard: v.keyboard ?? '88', keyLow: v.keyLow, keyHigh: v.keyHigh, style3d: structuredClone(v.style3d), camAngle: v.camAngle ?? 0,
    ...(v.camera === 'scorekeys' ? { score: { strip: scoreStripFor(s.playNotes, s.playTimeline, s.score), split: v.scoreSplit ?? 0.4, opacity: v.scoreOpacity ?? 1, staffHighlight: v.scoreHighlight !== false, scoreOnly: !!v.scoreOnly } } : {}),
  };
}
