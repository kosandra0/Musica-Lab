import type { Viz2DBackground } from './settings2d';
import { EXTRA_THEMES_2D } from '../extraThemes';

export interface Theme2D {
  id: string;
  name: string;
  builtin: boolean;
  bgTop: string;
  bgBottom: string;
  bgStyle: Viz2DBackground;
  /** Note colours, interpolated across the keyboard range (pitch mode) or indexed by channel. */
  palette: string[];
  noteSoft: string;
  noteLoud: string;
  whiteKey: string;
  blackKey: string;
  accent: string;
  glow: string;
  grid: string;
  text: string;
  /** Optional cinematic lighting: darkened edges and a soft spot of light from above. */
  vignette?: number;
  spot?: string;
}

/** Fifteen curated themes (the original ten plus Silent Moon, Rose Quartz, Frosted Glass, Deep Space and Golden Hour). Each changes the whole scene (background, notes, keys, glow, grid), not only note colours. */
export const THEMES_2D: Theme2D[] = [
  { id: 'midnight', name: 'Midnight', builtin: true, bgTop: '#10131a', bgBottom: '#07090d', bgStyle: 'gradient', palette: ['#6f8fe0', '#8fb0f0', '#a9c4ff', '#7aa5d8'], noteSoft: '#5b78c4', noteLoud: '#b6ccff', whiteKey: '#e8eaf0', blackKey: '#15171d', accent: '#8fb0f0', glow: '#8fb0f0', grid: '#8fa0c0', text: '#2a2c34' },
  { id: 'aurora', name: 'Aurora', builtin: true, bgTop: '#08141c', bgBottom: '#04070d', bgStyle: 'aurora', palette: ['#4fd6a0', '#4fb8e0', '#7a8cf0', '#b27ae8'], noteSoft: '#3aa884', noteLoud: '#a8f0d4', whiteKey: '#e6efee', blackKey: '#101a1e', accent: '#4fd6a0', glow: '#5fe0c0', grid: '#7fb8c0', text: '#25322f' },
  { id: 'ocean', name: 'Ocean', builtin: true, bgTop: '#06151e', bgBottom: '#030a10', bgStyle: 'blue', palette: ['#2fc4c4', '#3aa0d8', '#5b8ee8', '#7fd8d0'], noteSoft: '#238e9a', noteLoud: '#a2ecee', whiteKey: '#e4f1f3', blackKey: '#0e1a22', accent: '#3fc8d0', glow: '#45c0e0', grid: '#6fa8c0', text: '#23323a' },
  { id: 'sunset', name: 'Sunset', builtin: true, bgTop: '#1b1018', bgBottom: '#0a050a', bgStyle: 'gradient', palette: ['#ff9a5a', '#ff6f8a', '#d85fb0', '#a066e0'], noteSoft: '#d8704a', noteLoud: '#ffc0a0', whiteKey: '#f3e8e6', blackKey: '#1c1216', accent: '#ff8a6a', glow: '#ff8a7a', grid: '#c09098', text: '#382a2c' },
  { id: 'pastel', name: 'Pastel Dream', builtin: true, bgTop: '#1c1b27', bgBottom: '#101018', bgStyle: 'gradient', palette: ['#ffb3c7', '#b7d4ff', '#c8f2d3', '#ffe0a8', '#d9c4ff'], noteSoft: '#c89aae', noteLoud: '#fff0f6', whiteKey: '#f5f1f7', blackKey: '#23212e', accent: '#d9c4ff', glow: '#e6d6ff', grid: '#a9a6c0', text: '#34323c' },
  { id: 'classical', name: 'Classical', builtin: true, bgTop: '#17181c', bgBottom: '#0c0d10', bgStyle: 'charcoal', palette: ['#d9c9a0', '#c7b27f', '#ebdfc2'], noteSoft: '#a89868', noteLoud: '#f2e8cc', whiteKey: '#f2ecdc', blackKey: '#1a1a1c', accent: '#d6b676', glow: '#e0c98a', grid: '#a09880', text: '#34312a' },
  { id: 'mono', name: 'Monochrome', builtin: true, bgTop: '#141414', bgBottom: '#080808', bgStyle: 'gradient', palette: ['#8a8a8a', '#bcbcbc', '#e6e6e6'], noteSoft: '#707070', noteLoud: '#f0f0f0', whiteKey: '#e8e8e8', blackKey: '#181818', accent: '#c8c8c8', glow: '#d0d0d0', grid: '#909090', text: '#2c2c2c' },
  { id: 'emerald', name: 'Emerald', builtin: true, bgTop: '#08150f', bgBottom: '#040a07', bgStyle: 'gradient', palette: ['#2fbf8a', '#58d6a8', '#9be8c6', '#1f9a72'], noteSoft: '#1f9a72', noteLoud: '#b2f2d6', whiteKey: '#e6f0ea', blackKey: '#0e1a14', accent: '#58d6a8', glow: '#6fe8b8', grid: '#70b098', text: '#233229' },
  { id: 'lavender', name: 'Lavender', builtin: true, bgTop: '#15121e', bgBottom: '#0a0810', bgStyle: 'purple', palette: ['#a58ae8', '#c1a8f5', '#8f7ad8', '#d6c4ff'], noteSoft: '#7f68c4', noteLoud: '#dccdff', whiteKey: '#eeeaf6', blackKey: '#17131f', accent: '#b9a2f5', glow: '#c4aef8', grid: '#9a90c0', text: '#2c2838' },
  { id: 'cinematic', name: 'Cinematic', builtin: true, bgTop: '#0b080a', bgBottom: '#020102', bgStyle: 'gradient', palette: ['#e0a27c', '#c9765e', '#9a5a64', '#f0c89a'], noteSoft: '#a8603e', noteLoud: '#ffd2a8', whiteKey: '#ebe0d2', blackKey: '#120d10', accent: '#e0a27c', glow: '#f0b088', grid: '#a08070', text: '#33291f', vignette: 0.55, spot: '#d8a070' },
  // ---- five more themes: every colour is chosen for the theme (background, notes, keys, glow, grid); impact, trail and ambient effects take the note colours ----
  { id: 'silent-moon', name: 'Silent Moon', builtin: true, bgTop: '#0b0d12', bgBottom: '#030406', bgStyle: 'gradient', palette: ['#c9cfda', '#dfe3ea', '#b4bccb', '#eef0f4'], noteSoft: '#8f98a8', noteLoud: '#f2f4f8', whiteKey: '#e9ebef', blackKey: '#14161b', accent: '#d7dce6', glow: '#cfd8ea', grid: '#8e97a8', text: '#2c2f38', vignette: 0.55, spot: '#cfdcf5' },
  { id: 'rose-quartz', name: 'Rose Quartz', builtin: true, bgTop: '#1d141c', bgBottom: '#0d080e', bgStyle: 'gradient', palette: ['#e8a5b8', '#d9b3e6', '#f2c4cf', '#c3a6ee', '#f4d3dc'], noteSoft: '#bf7f95', noteLoud: '#ffe3ea', whiteKey: '#f6ecef', blackKey: '#25171f', accent: '#e8a5b8', glow: '#f0b8c8', grid: '#b894a4', text: '#3a2a32', spot: '#f5c9d6' },
  { id: 'frosted-glass', name: 'Frosted Glass', builtin: true, bgTop: '#0f1c27', bgBottom: '#060d14', bgStyle: 'blue', palette: ['#a9d4f5', '#cfe8fb', '#8fc0e6', '#e6f3fd'], noteSoft: '#6fa4cc', noteLoud: '#f2faff', whiteKey: '#eaf3f8', blackKey: '#12202b', accent: '#9fd0f2', glow: '#bfe2fa', grid: '#7fa6c2', text: '#26384a', spot: '#d9efff', vignette: 0.3 },
  { id: 'deep-space', name: 'Deep Space', builtin: true, bgTop: '#0a0b24', bgBottom: '#03030f', bgStyle: 'purple', palette: ['#8a63f0', '#4fd3e8', '#b07df5', '#3fb8d8', '#d3a6ff'], noteSoft: '#5f48b8', noteLoud: '#c9f3ff', whiteKey: '#e5e7f5', blackKey: '#10112a', accent: '#7a8cff', glow: '#6fe0f0', grid: '#6d70b8', text: '#262948', vignette: 0.5 },
  { id: 'golden-hour', name: 'Golden Hour', builtin: true, bgTop: '#241609', bgBottom: '#0e0704', bgStyle: 'gradient', palette: ['#f2b25c', '#f6d58f', '#e89a62', '#d9a85a', '#fbe3b4'], noteSoft: '#c98a3e', noteLoud: '#fff0c6', whiteKey: '#f6edd9', blackKey: '#21150b', accent: '#f0b560', glow: '#f7cc7e', grid: '#b79a66', text: '#3b2e18', spot: '#f9d89a', vignette: 0.35 },
  ...EXTRA_THEMES_2D,
];

export function resolveTheme2D(id: string, custom: Theme2D[]): Theme2D {
  return custom.find(t => t.id === id) ?? THEMES_2D.find(t => t.id === id) ?? THEMES_2D[0]!;
}

/** Starting point for a user theme: a copy of an existing theme with a new id and name. */
export function newCustomTheme(base: Theme2D, name: string, id: string): Theme2D {
  return { ...base, id, name, builtin: false, palette: [...base.palette] };
}
