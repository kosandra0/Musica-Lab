/**
 * Appearance presets (materials) for the 3D hands drawn by HandsRenderer; theme families reference them by id.
 */
export interface HandPreset {
  id: string; name: string; description: string;
  color: string; opacity: number; roughness: number; metalness: number; wireframe: boolean;
  emissive: string; emissiveIntensity: number; rimColor: string; rimStrength: number;
}
export const HAND_PRESETS: HandPreset[] = [
  { id: 'natural', name: 'Natural Studio Hands', description: 'Soft skin tones lit like a studio shoot.', color: '#e1b999', opacity: 1, roughness: 0.62, metalness: 0, wireframe: false, emissive: '#000000', emissiveIntensity: 0, rimColor: '#ffd9bf', rimStrength: 0.25 },
  { id: 'glass', name: 'Translucent Glass Hands', description: 'Cool see-through glass with bright edges.', color: '#bcd8f2', opacity: 0.55, roughness: 0.08, metalness: 0.1, wireframe: false, emissive: '#5a86b8', emissiveIntensity: 0.12, rimColor: '#e6f4ff', rimStrength: 0.7 },
  { id: 'porcelain', name: 'Porcelain Hands', description: 'Smooth white glazed ceramic.', color: '#f4f1ea', opacity: 1, roughness: 0.22, metalness: 0, wireframe: false, emissive: '#000000', emissiveIntensity: 0, rimColor: '#ffffff', rimStrength: 0.35 },
  { id: 'wireframe', name: 'Minimal Wireframe Hands', description: 'Thin lines only; keeps the keys fully visible.', color: '#9fb4c8', opacity: 0.9, roughness: 1, metalness: 0, wireframe: true, emissive: '#6f8fb0', emissiveIntensity: 0.2, rimColor: '#9fb4c8', rimStrength: 0 },
  { id: 'cinematic', name: 'Cinematic Hands', description: 'Warm, high-contrast hands with a golden rim light.', color: '#c99a78', opacity: 1, roughness: 0.5, metalness: 0.05, wireframe: false, emissive: '#2a1206', emissiveIntensity: 0.1, rimColor: '#ffc982', rimStrength: 0.6 },
];
export const handPresetById = (id: string): HandPreset => HAND_PRESETS.find(p => p.id === id) ?? HAND_PRESETS[0]!;
