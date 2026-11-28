import type { VizTheme } from './themes';
import type { Theme2D } from './two-d/themes2d';

/**
 * Twenty calm looks (classic, modern, elegant, simple, sophisticated, professional). Each is only colours: a still two-colour background,
 * no extra lights, fog, vignette or spot and no animation of its own, so they cost no more to draw or render than the plainest theme.
 */
interface Look { id: string; name: string; note: string; hands: string; bg: [string, string]; notes: [string, string, string]; white: string; black: string; accent: string; grid: string; text: string }
const LOOKS: Look[] = [
  { id: 'concert-black', name: 'Concert Black', note: 'Classic: black stage, ivory and gold.', hands: 'natural', bg: ['#0d0d0f', '#050506'], notes: ['#cdb987', '#e6d6aa', '#b59c64'], white: '#f4efe2', black: '#101012', accent: '#d9c185', grid: '#8c8472', text: '#33302a' },
  { id: 'ivory-ebony', name: 'Ivory and Ebony', note: 'Classic: ebony black with ivory notes.', hands: 'porcelain', bg: ['#17140f', '#0a0806'], notes: ['#efe6d2', '#fbf6ea', '#d3c6a8'], white: '#fdfaf2', black: '#14110d', accent: '#e8dcc0', grid: '#8a8272', text: '#2b2822' },
  { id: 'walnut-study', name: 'Walnut Study', note: 'Classic: walnut brown and parchment.', hands: 'natural', bg: ['#2a1d14', '#150d08'], notes: ['#d8b78a', '#c2955f', '#eed6b0'], white: '#f2e8d4', black: '#1d130d', accent: '#d3a86c', grid: '#a08664', text: '#3a2c1e' },
  { id: 'royal-navy', name: 'Royal Navy', note: 'Classic: deep navy with brass.', hands: 'natural', bg: ['#0e1a33', '#060c1a'], notes: ['#d6b25e', '#e8cd8a', '#7f9bd0'], white: '#eef0f6', black: '#0c1428', accent: '#d6b25e', grid: '#6f82ab', text: '#222c45' },
  { id: 'recital-burgundy', name: 'Recital Burgundy', note: 'Classic: velvet red and cream.', hands: 'cinematic', bg: ['#2b0f16', '#12060a'], notes: ['#e8c4a0', '#d99a86', '#f3ddc4'], white: '#f6ebe4', black: '#1e0b10', accent: '#e0a78c', grid: '#a8767a', text: '#3d1f24' },
  { id: 'slate-modern', name: 'Slate', note: 'Modern: cool slate and clear blue.', hands: 'glass', bg: ['#1e252e', '#12171d'], notes: ['#5aa7e8', '#82c1f2', '#4b86c4'], white: '#e9edf2', black: '#171d25', accent: '#6db4ee', grid: '#76879a', text: '#27303b' },
  { id: 'graphite-blue', name: 'Graphite Blue', note: 'Modern: graphite with electric blue.', hands: 'wireframe', bg: ['#15171b', '#0a0b0e'], notes: ['#4d7cff', '#7a9dff', '#2f5fe0'], white: '#e6e8ee', black: '#14161c', accent: '#5f8bff', grid: '#6b7080', text: '#262a36' },
  { id: 'teal-studio', name: 'Teal Studio', note: 'Modern: quiet teal.', hands: 'glass', bg: ['#0c2224', '#061214'], notes: ['#37bfb0', '#6fdccd', '#2a968d'], white: '#e5f2f0', black: '#0d1f21', accent: '#4ccfc0', grid: '#62938f', text: '#1f3534' },
  { id: 'indigo-night', name: 'Indigo Night', note: 'Modern: indigo with soft violet.', hands: 'glass', bg: ['#17163a', '#0a0a1c'], notes: ['#8c86f0', '#b0aaf8', '#6b66d0'], white: '#ecebf8', black: '#141330', accent: '#9a94f4', grid: '#7572ac', text: '#28264a' },
  { id: 'carbon-lime', name: 'Carbon and Lime', note: 'Modern: carbon with a muted lime.', hands: 'wireframe', bg: ['#131413', '#090a09'], notes: ['#a8d45a', '#c4e684', '#85b03c'], white: '#e9ece4', black: '#151714', accent: '#b2dc66', grid: '#737a68', text: '#2a2e24' },
  { id: 'champagne', name: 'Champagne', note: 'Elegant: soft champagne gold.', hands: 'porcelain', bg: ['#262119', '#13100c'], notes: ['#e9d7ae', '#d8c08a', '#f6ead0'], white: '#f7f1e3', black: '#1f1b14', accent: '#e3cd9c', grid: '#9e9276', text: '#38311f' },
  { id: 'pearl-mist', name: 'Pearl Mist', note: 'Elegant: smoked blue-grey with pearl notes.', hands: 'porcelain', bg: ['#2a3038', '#171b21'], notes: ['#dfe6ee', '#f6f9fc', '#b7c4d3'], white: '#fbfcfd', black: '#20262e', accent: '#d5e0ec', grid: '#8a94a4', text: '#252b35' },
  { id: 'plum-silk', name: 'Plum Silk', note: 'Elegant: plum and blush.', hands: 'cinematic', bg: ['#25152a', '#100913'], notes: ['#d3a2d8', '#e8c3ea', '#b57fbc'], white: '#f4ecf5', black: '#1b0f1f', accent: '#d9aade', grid: '#94729a', text: '#37243b' },
  { id: 'sage-linen', name: 'Sage Linen', note: 'Elegant: sage green and linen.', hands: 'natural', bg: ['#1d261f', '#0f140f'], notes: ['#a9c3a2', '#c8dcc0', '#86a480'], white: '#eef1e7', black: '#182019', accent: '#b3ccaa', grid: '#788872', text: '#2a3427' },
  { id: 'pure-black', name: 'Pure Black', note: 'Simple: black and white only.', hands: 'wireframe', bg: ['#000000', '#000000'], notes: ['#f2f2f2', '#d0d0d0', '#ffffff'], white: '#f5f5f5', black: '#0a0a0a', accent: '#ffffff', grid: '#5c5c5c', text: '#222222' },
  { id: 'ink-and-sky', name: 'Ink and Sky', note: 'Simple: ink black with one pale blue.', hands: 'porcelain', bg: ['#0f1620', '#080c12'], notes: ['#bfe0ff', '#e4f2ff', '#8cc4f5'], white: '#f7fbff', black: '#0e141d', accent: '#b4dcff', grid: '#63788c', text: '#1e2a36' },
  { id: 'soft-grey', name: 'Soft Grey', note: 'Simple: even grey, gentle contrast.', hands: 'glass', bg: ['#2b2d30', '#1d1f21'], notes: ['#c3c9d1', '#e0e4ea', '#a5adb8'], white: '#eceef0', black: '#202225', accent: '#ced4dc', grid: '#80858c', text: '#2c2f33' },
  { id: 'midnight-copper', name: 'Midnight Copper', note: 'Sophisticated: dark blue-black and copper.', hands: 'cinematic', bg: ['#10151d', '#07090d'], notes: ['#d08a5c', '#e8ac7e', '#a96a45'], white: '#f0e9e3', black: '#10141b', accent: '#dc9668', grid: '#77706c', text: '#33261e' },
  { id: 'smoked-jade', name: 'Smoked Jade', note: 'Sophisticated: charcoal and jade.', hands: 'glass', bg: ['#151b19', '#090d0c'], notes: ['#6fb89a', '#97d2b8', '#4f9079'], white: '#e8f0ec', black: '#101614', accent: '#7cc4a6', grid: '#647a72', text: '#21302a' },
  { id: 'blueprint', name: 'Studio Blueprint', note: 'Professional: drafting blue with white notes.', hands: 'wireframe', bg: ['#123456', '#0a2038'], notes: ['#e8f2ff', '#bcd8f8', '#ffffff'], white: '#f2f7fd', black: '#0d2440', accent: '#d8eaff', grid: '#7fa5cc', text: '#18324f' },
];

const mix = (a: string, b: string, t: number): string => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');

export const EXTRA_THEMES_2D: Theme2D[] = LOOKS.map(l => ({
  id: l.id, name: l.name, builtin: true, bgTop: l.bg[0], bgBottom: l.bg[1], bgStyle: 'gradient', palette: [...l.notes], noteSoft: l.notes[2], noteLoud: l.notes[1],
  whiteKey: l.white, blackKey: l.black, accent: l.accent, glow: l.accent, grid: l.grid, text: l.text,
}));
export const EXTRA_THEMES_3D: VizTheme[] = LOOKS.map(l => ({
  id: l.id, name: l.name, bgTop: l.bg[0], bgBottom: l.bg[1], whiteKey: l.white, blackKey: l.black, keyPressed: l.accent, noteSoft: l.notes[2], noteLoud: l.notes[1],
  sustain: l.notes[0], lane: mix(l.bg[0], l.grid, 0.18), floor: mix(l.bg[1], l.grid, 0.08),
}));
export const EXTRA_FAMILIES = LOOKS.map(l => ({ id: l.id, name: l.name, note: l.note, theme2d: l.id, theme3d: l.id, hands: l.hands }));
