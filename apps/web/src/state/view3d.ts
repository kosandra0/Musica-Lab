import { clampAdjust, normalizeHands, normalizeStyle, resolveKeyRange, type CameraAdjust, type HandsConfig, type KeyboardPreset, type KeyRange, type View3DStyle } from '@musica-lab/visualizer';

/** The stored 3D settings that change the picture beyond theme and camera preset (the live view and video export both use them). */
export interface View3DParamsInput {
  keyboard?: KeyboardPreset; keyLow?: number; keyHigh?: number;
  style3d?: Partial<View3DStyle>;
  camHeight?: number; camDistance?: number; camAngle?: number;
  hands?: HandsConfig;
}
export interface View3DParams { range: KeyRange; style: View3DStyle; cameraAdjust: CameraAdjust; hands: HandsConfig }

/**
 * One mapping from settings to the 3D view, used by the Visualizer page, the video preview and the video export, so what is exported is
 * what was seen. Every value is repaired here (old saved settings, imported files), so the view never receives an invalid range or style.
 */
export function view3dParams(v: View3DParamsInput): View3DParams {
  return {
    range: resolveKeyRange(v.keyboard ?? '88', { low: v.keyLow, high: v.keyHigh }),
    style: normalizeStyle(v.style3d),
    cameraAdjust: clampAdjust({ height: v.camHeight ?? 1, distance: v.camDistance ?? 1, angle: v.camAngle ?? 0 }),
    hands: normalizeHands(v.hands),
  };
}
