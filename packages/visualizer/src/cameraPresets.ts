export type CameraPreset = 'classic' | 'cinematic' | 'firstperson' | 'elevated' | 'angled' | 'closeup' | 'top' | 'low' | 'wide' | 'scorekeys';

export const CAMERA_PRESETS: { id: CameraPreset; name: string; fov: number }[] = [
  { id: 'classic', name: 'Front raised', fov: 42 },
  { id: 'cinematic', name: 'Cinematic perspective', fov: 36 },
  { id: 'firstperson', name: 'First-person piano view', fov: 58 },
  { id: 'elevated', name: 'Elevated performance view', fov: 40 },
  { id: 'angled', name: 'Three-quarter perspective', fov: 42 },
  { id: 'top', name: 'Top-down', fov: 40 },
  { id: 'low', name: 'Low, cinematic', fov: 52 },
  { id: 'closeup', name: 'Close-up hands view', fov: 38 },
  { id: 'wide', name: 'Wide cinematic', fov: 34 },
  { id: 'scorekeys', name: 'Score + keyboard', fov: 36 },
];
/** Layout of the Score + keyboard view: the scrolling score takes the top `split` of the frame, the 3D keyboard the rest. */
export interface ScoreLayout { split: number; opacity: number; staffHighlight: boolean; scoreOnly: boolean }
export const DEFAULT_SCORE_LAYOUT: ScoreLayout = { split: 0.4, opacity: 1, staffHighlight: true, scoreOnly: false };
export const clampScoreLayout = (l?: Partial<ScoreLayout>): ScoreLayout => ({ split: Math.min(0.6, Math.max(0.25, Number(l?.split) || DEFAULT_SCORE_LAYOUT.split)), opacity: Math.min(1, Math.max(0.3, Number(l?.opacity ?? 1))), staffHighlight: l?.staffHighlight !== false, scoreOnly: !!l?.scoreOnly });
/** Optional fine adjustment of any angle: height and distance multipliers (1 = the preset as designed) and a sideways turn in degrees. */
export interface CameraAdjust { height: number; distance: number; angle?: number }
export const DEFAULT_CAMERA_ADJUST: CameraAdjust = { height: 1, distance: 1, angle: 0 };
export const clampAdjust = (a?: Partial<CameraAdjust>): CameraAdjust => ({ height: Math.min(1.6, Math.max(0.5, Number(a?.height) || 1)), distance: Math.min(1.6, Math.max(0.6, Number(a?.distance) || 1)), angle: Math.min(40, Math.max(-40, Number(a?.angle) || 0)) });
