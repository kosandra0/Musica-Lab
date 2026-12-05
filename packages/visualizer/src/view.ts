import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { KEYBOARD_WIDTH, layerScale } from './layout';
import { type PreparedScene, type VizSettings, DEFAULT_SETTINGS, keyDepths, noteWidthFor, pedalDown, velocityIntensity, visibleNotes } from './state';
import { type VizTheme, type SceneLook, THEMES, DEFAULT_LOOK, mixHex } from './themes';
import { CAMERA_PRESETS, type CameraPreset, DEFAULT_CAMERA_ADJUST, clampAdjust, type CameraAdjust, DEFAULT_SCORE_LAYOUT, clampScoreLayout, type ScoreLayout } from './cameraPresets';
import { drawScoreStrip, type ScoreStrip } from './scoreStrip';
import { DEFAULT_HANDS, HandsRenderer, assignFingering, buildHandsTimeline, handPoseAt, normalizeHands, type HandsConfig, type HandsTimeline } from './hands';
import { DEFAULT_RANGE, keyGeomAny, rangeSpan, type KeyRange } from './keyboardRange';
import { loadHandModels, loadPianoKit, type PianoKit } from './piano3d/assets';
import { SkinnedHands } from './piano3d/SkinnedHands';

/**
 * Quality presets. Performance ('reduced'): simple lighting, no reflections, no antialiasing. Balanced: physically based materials,
 * reflections, smooth hands. High ('quality'): antialiasing, sharper display. Ultra: everything at the highest setting, more notes,
 * 4096 shadow maps when shadows are on. Export always draws one device pixel per output pixel at the requested size and frame rate.
 */
export type Quality = 'reduced' | 'balanced' | 'quality' | 'ultra';
export const QUALITY_LEVELS: { id: Quality; name: string; hint: string }[] = [
  { id: 'reduced', name: 'Performance', hint: 'Lightest: simple lighting, no reflections or antialiasing. For older graphics cards.' },
  { id: 'balanced', name: 'Balanced', hint: 'Realistic materials and reflections, smooth hands.' },
  { id: 'quality', name: 'High', hint: 'Adds antialiasing and a sharper picture.' },
  { id: 'ultra', name: 'Ultra', hint: 'Highest: more notes on screen, finest shadows when shadows are on. Needs a strong graphics card.' },
];

const FALL_LENGTH = 34; // world units that `lookaheadSec` seconds span
const WHITE_LEN = 5.6;
const BLACK_LEN = 3.5;
const CAPACITY: Record<Quality, number> = { reduced: 600, balanced: 1500, quality: 3000, ultra: 5000 };
/** Keys turn about a hinge behind the fallboard, like real piano keys; the angle is chosen so the key surface at the finger strike point
 * sinks exactly by the travel the hands expect (hands/motion.ts: white 0.16 at z 3.9, black 0.14 at z 2.5). */
const PIVOT_Z = -4;
const KEY_ANGLE = { white: 0.16 / (3.9 - PIVOT_Z), black: 0.14 / (2.5 - PIVOT_Z) };

export type ShadowQuality = 'off' | 'low' | 'high';
export type CameraMotion = 'none' | 'gentle';

/** Piano finish, note look and lighting controls (all purely visual, identical in the live preview and in the exported video). */
export interface View3DStyle {
  /** piano case: 'auto' follows the theme */
  caseStyle: 'auto' | 'ebony' | 'satin' | 'walnut' | 'white';
  whiteFinish: 'ivory' | 'bright' | 'matte';
  blackFinish: 'gloss' | 'satin' | 'matte';
  /** falling-note bar height (key units) */
  noteDepth: number;
  noteRound: 'sharp' | 'soft' | 'round';
  /** note glow 0 .. 1.5 (times the theme's glow) */
  noteGlow: number;
  /** note opacity 0.3 .. 1 */
  noteOpacity: number;
  /** ambient and key-light multipliers (0.3 .. 1.8) */
  ambient: number; keyLight: number;
  /** environment reflections 0 .. 1.5 (times the theme's) */
  reflection: number;
  /** shadow darkness 0 .. 1.5 (times the theme's) */
  shadowStrength: number;
  /** glow of a pressed key 0 .. 1 */
  keyGlow: number;
}
export const DEFAULT_STYLE: View3DStyle = { caseStyle: 'auto', whiteFinish: 'ivory', blackFinish: 'gloss', noteDepth: 0.36, noteRound: 'soft', noteGlow: 0.6, noteOpacity: 1, ambient: 1, keyLight: 1, reflection: 0.8, shadowStrength: 1, keyGlow: 0.5 };
export function normalizeStyle(raw?: Partial<View3DStyle>): View3DStyle {
  const r = raw ?? {}, n = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const pick = <T extends string>(v: unknown, opts: readonly T[], d: T): T => (opts.includes(v as T) ? (v as T) : d);
  return {
    caseStyle: pick(r.caseStyle, ['auto', 'ebony', 'satin', 'walnut', 'white'] as const, DEFAULT_STYLE.caseStyle),
    whiteFinish: pick(r.whiteFinish, ['ivory', 'bright', 'matte'] as const, DEFAULT_STYLE.whiteFinish),
    blackFinish: pick(r.blackFinish, ['gloss', 'satin', 'matte'] as const, DEFAULT_STYLE.blackFinish),
    noteDepth: n(r.noteDepth, 0.1, 0.9, DEFAULT_STYLE.noteDepth), noteRound: pick(r.noteRound, ['sharp', 'soft', 'round'] as const, DEFAULT_STYLE.noteRound),
    noteGlow: n(r.noteGlow, 0, 1.5, DEFAULT_STYLE.noteGlow), noteOpacity: n(r.noteOpacity, 0.3, 1, DEFAULT_STYLE.noteOpacity),
    ambient: n(r.ambient, 0.3, 1.8, 1), keyLight: n(r.keyLight, 0.3, 1.8, 1), reflection: n(r.reflection, 0, 1.5, DEFAULT_STYLE.reflection),
    shadowStrength: n(r.shadowStrength, 0, 1.5, 1), keyGlow: n(r.keyGlow, 0, 1, DEFAULT_STYLE.keyGlow),
  };
}
const CASE_LOOKS: Record<Exclude<View3DStyle['caseStyle'], 'auto'>, { color: string; roughness: number; clearcoat: number }> = {
  ebony: { color: '#0a0a0c', roughness: 0.14, clearcoat: 1 },
  satin: { color: '#141417', roughness: 0.42, clearcoat: 0.25 },
  walnut: { color: '#4a2a18', roughness: 0.32, clearcoat: 0.6 },
  white: { color: '#ece9e2', roughness: 0.18, clearcoat: 0.9 },
};

export interface ViewOptions {
  quality?: Quality; theme?: VizTheme; camera?: CameraPreset; fov?: number; cameraAdjust?: Partial<CameraAdjust>; look?: Partial<{ light: number; glossy: boolean }>;
  /** Fixed device pixel ratio (video export uses 1 so the output is exactly width x height). Default: follows the display and quality. */
  pixelRatio?: number;
  /** Shadow maps cost GPU time: 'off' is the default and leaves the look unchanged. */
  shadows?: ShadowQuality;
  cameraMotion?: CameraMotion;
  /** 3D hands (on by default: the realistic Blender hands). */
  hands?: HandsConfig;
  /** Score + keyboard view: the scrolling score and its layout (used when the camera is 'scorekeys'). */
  score?: { strip: ScoreStrip | null; layout?: Partial<ScoreLayout> };
  /** keyboard range (default 88 keys, A0..C8) */
  range?: KeyRange;
  style?: Partial<View3DStyle>;
  /** Live preview only: smooth camera moves when the angle changes. Never used for export (frames must depend only on time). */
  interactive?: boolean;
  /** Load the Blender piano and hands (default true). Off = the simple built-in shapes (tests without files). */
  assets?: boolean;
}
export interface ViewStats { visibleNotes: number; truncated: boolean; drawCalls: number; triangles: number }

type KeyMat = THREE.MeshPhysicalMaterial | THREE.MeshPhongMaterial;
interface KeyObj { pitch: number; black: boolean; mesh: THREE.Mesh; mat: KeyMat; x: number }

/**
 * Three.js renderer for the falling-note scene. It owns NO clock: `renderAt(t)` is a pure draw of the state for time `t`, so the same view
 * drives live preview (audio clock) and frame-by-frame export (`renderFrame(n, fps)` evaluates t = n / fps).
 *
 * The piano, the falling-note bars and the hands are the Blender assets (piano3d/assets.ts). They load in the background: `ready` resolves
 * when they are in place (or failed, see `assetError`); until then simple shapes stand in. Video export waits for `ready` and refuses to
 * render with the stand-ins, so a video never silently looks different from what was chosen.
 */
export class VisualizerView {
  readonly canvas: HTMLCanvasElement;
  /** Resolves when the Blender assets (and the hands, if shown) are loaded or have failed. */
  readonly ready: Promise<void>;
  /** Why the Blender assets could not be used (the view then shows simple shapes), or null. */
  assetError: string | null = null;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 260);
  private quality: Quality;
  private theme: VizTheme;
  private preset: CameraPreset;
  private fovOverride?: number;
  private settings: VizSettings = { ...DEFAULT_SETTINGS };
  private prepared: PreparedScene = { notes: [], durationSec: 0, pedalSpans: [] };
  private range: KeyRange = { ...DEFAULT_RANGE };
  private style: View3DStyle = { ...DEFAULT_STYLE };
  private kit: PianoKit | null = null;
  private keys: KeyObj[] = [];
  private keyByPitch = new Map<number, KeyObj>();
  private keyGroup = new THREE.Group();
  private caseGroup = new THREE.Group();
  private ownGeos: THREE.BufferGeometry[] = [];       // geometries this view made for the current keyboard (disposed on rebuild)
  private disposables: { dispose(): void }[] = [];
  private caseMat!: THREE.MeshPhysicalMaterial | THREE.MeshPhongMaterial;
  private feltMat!: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial;
  private noteMesh!: THREE.InstancedMesh;
  private tailMesh!: THREE.InstancedMesh;
  private noteGeo: THREE.BufferGeometry;
  private noteShader: { uniforms: { noteGlow: { value: number } } } | null = null;
  private pedalMesh!: THREE.Mesh;
  private pedalMat!: THREE.MeshBasicMaterial;
  private floor!: THREE.Mesh;
  private floorMat!: THREE.MeshBasicMaterial;
  private laneLines!: THREE.LineSegments;
  private bgTexture: THREE.CanvasTexture | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();
  private disposed = false;
  private shadowQuality: ShadowQuality = 'off';
  private motion: CameraMotion = 'none';
  private basePos = new THREE.Vector3();
  private camTarget = new THREE.Vector3();
  private ambLight!: THREE.AmbientLight;
  private dirLight!: THREE.DirectionalLight;
  private fillLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private shadowPlane: THREE.Mesh | null = null;
  private keyboardVisible = true;
  private interactive: boolean;
  private physical: boolean;
  /** Called once if the GPU context is lost (out of memory, driver reset). */
  onContextLost: (() => void) | null = null;
  contextLost = false;
  stats: ViewStats = { visibleNotes: 0, truncated: false, drawCalls: 0, triangles: 0 };

  constructor(canvas: HTMLCanvasElement, opts: ViewOptions = {}) {
    this.canvas = canvas;
    this.quality = opts.quality ?? 'balanced';
    this.physical = this.quality !== 'reduced';
    this.interactive = !!opts.interactive;
    this.theme = opts.theme ?? THEMES[0]!;
    this.preset = opts.camera ?? 'classic';
    this.fovOverride = opts.fov;
    if (opts.range) this.range = { ...opts.range };
    if (opts.style) this.style = normalizeStyle(opts.style);
    if (opts.cameraAdjust) this.adjust = clampAdjust(opts.cameraAdjust);
    if (opts.look) this.look = { light: Math.min(1.6, Math.max(0.6, Number(opts.look.light) || 1)), glossy: !!opts.look.glossy };
    const aa = this.quality === 'quality' || this.quality === 'ultra';
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: aa, alpha: false, powerPreference: this.quality === 'ultra' ? 'high-performance' : 'low-power', preserveDrawingBuffer: false });
    const maxPr = this.quality === 'ultra' ? 2 : this.quality === 'quality' ? 2 : 1.5;
    this.renderer.setPixelRatio(opts.pixelRatio ?? (this.quality === 'reduced' ? 1 : Math.min(window.devicePixelRatio || 1, maxPr)));
    if (this.physical) { this.renderer.toneMapping = THREE.NeutralToneMapping; this.renderer.toneMappingExposure = 1; }
    this.motion = opts.cameraMotion ?? 'none';
    canvas.addEventListener('webglcontextlost', this.lostHandler);
    this.noteGeo = this.track(new THREE.BoxGeometry(1, 1, 1));
    this.build();
    this.rebuildKeyboard();
    this.applyTheme();
    this.applyCamera();
    this.setShadows(opts.shadows ?? 'off');
    if (opts.hands) this.setHands(opts.hands); else this.setHands(DEFAULT_HANDS);
    if (opts.score) this.setScore(opts.score.strip, opts.score.layout);
    this.ready = opts.assets === false ? Promise.resolve() : this.loadAssets();
  }

  private lostHandler = (e: Event): void => { e.preventDefault(); this.contextLost = true; this.onContextLost?.(); };
  private track<T extends { dispose(): void }>(o: T): T { this.disposables.push(o); return o; }

  // ---------------------------------------------------------------- assets
  private async loadAssets(): Promise<void> {
    try {
      const kit = await loadPianoKit();
      if (this.disposed) { kit.dispose(); return; }
      this.kit = kit;
      const bar = kit.bars.get(this.barName()) ?? kit.bars.get('Note_Bar')!;
      this.noteMesh.geometry = bar; this.tailMesh.geometry = bar;
      this.rebuildKeyboard();
      this.applyTheme();
    } catch (e) {
      this.assetError = `The 3D piano model could not be loaded (${e instanceof Error ? e.message : String(e)}).`;
    }
    await this.handsLoading;
  }
  private barName(): string { return this.style.noteRound === 'sharp' ? 'Note_Bar_Sharp' : this.style.noteRound === 'round' ? 'Note_Bar_Round' : 'Note_Bar'; }
  /** True while the Blender piano is not in place (simple shapes are drawn instead). */
  get usingStandIns(): boolean { return !this.kit || (this.handsCfg.enabled && this.handsCfg.preset !== 'wireframe' && !this.skinned); }

  // ---------------------------------------------------------------- static scene
  private makeKeyMat(black: boolean): KeyMat {
    return this.physical ? new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: black ? 0.22 : 0.32, clearcoat: black ? 0.6 : 0.35, clearcoatRoughness: 0.2 })
      : new THREE.MeshPhongMaterial({ color: 0xffffff, specular: 0x000000, shininess: 30 });
  }
  private build(): void {
    this.scene.add(this.keyGroup, this.caseGroup);
    this.caseMat = this.track(this.physical ? new THREE.MeshPhysicalMaterial({ color: 0x0a0a0c, roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.08 }) : new THREE.MeshPhongMaterial({ color: 0x15161a, specular: 0x000000, shininess: 30 }));
    this.feltMat = this.track(this.physical ? new THREE.MeshStandardMaterial({ color: 0x6e1022, roughness: 1 }) : new THREE.MeshPhongMaterial({ color: 0x6e1022, shininess: 2 }));

    // floor the notes fall over + lane separators (rebuilt with the keyboard range)
    this.floorMat = this.track(new THREE.MeshBasicMaterial({ color: 0x15161b }));
    this.floor = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1, FALL_LENGTH + 4)), this.floorMat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.set(0, -0.01, -(FALL_LENGTH + 4) / 2);
    this.scene.add(this.floor);
    this.laneLines = new THREE.LineSegments(new THREE.BufferGeometry(), this.track(new THREE.LineBasicMaterial({ color: 0x2a2d36, transparent: true, opacity: 0.8 })));
    this.scene.add(this.laneLines);

    // falling notes + sustain tails (instanced: one draw call each)
    const cap = CAPACITY[this.quality];
    const noteMat = this.track(this.physical ? new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.28, clearcoat: 0.6, clearcoatRoughness: 0.18, emissive: 0x000000 }) : new THREE.MeshPhongMaterial({ color: 0xffffff, specular: 0x000000, shininess: 30 }));
    // per-note glow: the instance colour also lights the note itself (no extra pass)
    noteMat.onBeforeCompile = sh => {
      sh.uniforms.noteGlow = { value: this.glowValue() };
      sh.fragmentShader = 'uniform float noteGlow;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n#ifdef USE_INSTANCING_COLOR\ntotalEmissiveRadiance += vColor.rgb * noteGlow;\n#endif');
      this.noteShader = sh as unknown as VisualizerView['noteShader'];
    };
    this.noteMesh = new THREE.InstancedMesh(this.noteGeo, noteMat, cap);
    this.tailMesh = new THREE.InstancedMesh(this.noteGeo, this.track(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.42, depthWrite: false })), cap);
    for (const m of [this.noteMesh, this.tailMesh]) { m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.scene.add(m); }

    // pedal indicator
    this.pedalMat = this.track(new THREE.MeshBasicMaterial({ color: 0x888888 }));
    this.pedalMesh = new THREE.Mesh(this.track(new THREE.BoxGeometry(2.4, 0.12, 0.5)), this.pedalMat);
    this.scene.add(this.pedalMesh);

    const amb = new THREE.AmbientLight(0xffffff, 1.15);
    const dir = new THREE.DirectionalLight(0xffffff, 1.0);
    dir.position.set(-6, 14, 10);
    const fill = new THREE.DirectionalLight(0xffffff, 0);   // coloured fill from the other side; off unless the theme asks for it
    fill.position.set(8, 6, 14);
    const rim = new THREE.DirectionalLight(0xffffff, 0);    // back light outlining hands, keys and notes (cinematic themes)
    rim.position.set(4, 9, -26);
    this.dirLight = dir; this.ambLight = amb; this.fillLight = fill; this.rimLight = rim;
    this.scene.add(amb, dir, fill, rim);

    if (this.physical) {
      // soft studio reflections for keys, case, notes and skin
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const room = new RoomEnvironment();
      this.envRT = pmrem.fromScene(room, 0.04);
      room.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
      pmrem.dispose();
      this.scene.environment = this.envRT.texture;
    }
  }

  /** (Re)builds the keys, the case, the floor and the lane lines for the current range, with the Blender kit when it is loaded. */
  private rebuildKeyboard(): void {
    for (const k of this.keys) { this.keyGroup.remove(k.mesh); k.mat.dispose(); }
    this.caseGroup.clear();
    for (const g of this.ownGeos) g.dispose();
    this.ownGeos = []; this.keys = []; this.keyByPitch.clear();
    const r = this.range, span = rangeSpan(r), kit = this.kit;
    let boxW: THREE.BufferGeometry | null = null, boxB: THREE.BufferGeometry | null = null;
    if (!kit) {
      boxW = new THREE.BoxGeometry(1 - 0.04, 0.7, WHITE_LEN).translate(0, -0.35, WHITE_LEN / 2);
      boxB = new THREE.BoxGeometry(0.58, 0.55, BLACK_LEN).translate(0, 0.02, BLACK_LEN / 2);
      this.ownGeos.push(boxW, boxB);
    }
    for (let p = r.low; p <= r.high; p++) {
      const g = keyGeomAny(p);
      let geo: THREE.BufferGeometry;
      if (kit) {
        if (g.black) geo = kit.keys.get('KeyB')!;
        else {
          const pc = ((p % 12) + 12) % 12, l = [2, 4, 7, 9, 11].includes(pc) && p - 1 >= r.low ? 1 : 0, rr = [0, 2, 5, 7, 9].includes(pc) && p + 1 <= r.high ? 1 : 0;
          geo = kit.keys.get(`KeyW_${pc}_${l}${rr}`) ?? kit.keys.get(`KeyW_${pc}_00`)!;
        }
      } else geo = g.black ? boxB! : boxW!;
      const mat = this.makeKeyMat(g.black);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(g.x, 0, 0);
      mesh.castShadow = mesh.receiveShadow = this.shadowQuality !== 'off';
      mesh.visible = this.keyboardVisible;
      const k: KeyObj = { pitch: p, black: g.black, mesh, mat, x: g.x };
      this.keys.push(k); this.keyByPitch.set(p, k); this.keyGroup.add(mesh);
    }
    // case: unit-width pieces stretched to the keyboard, cheeks at both ends
    const w = span.width;
    const addPart = (geo: THREE.BufferGeometry, mat: THREE.Material, sx: number, x: number) => {
      const m = new THREE.Mesh(geo, mat); m.scale.x = sx; m.position.x = x; m.castShadow = m.receiveShadow = this.shadowQuality !== 'off'; this.caseGroup.add(m);
    };
    if (kit) {
      for (const name of ['Case_Keybed', 'Case_KeySlip', 'Case_Fallboard']) { const g = kit.parts.get(name); if (g) addPart(g, this.caseMat, w + 0.1, span.center); }
      const felt = kit.parts.get('Case_Felt'); if (felt) addPart(felt, this.feltMat, w, span.center);
      const cl = kit.parts.get('Case_CheekL'), cr = kit.parts.get('Case_CheekR');
      if (cl) addPart(cl, this.caseMat, 1, span.left - 0.05);
      if (cr) addPart(cr, this.caseMat, 1, span.right + 0.05);
    } else {
      const base = new THREE.BoxGeometry(1, 1.2, 0.8).translate(0, -0.2, -0.4); this.ownGeos.push(base);
      addPart(base, this.caseMat, w + 1.2, span.center);
    }
    this.caseGroup.visible = this.keyboardVisible;
    // floor and lane lines follow the range
    this.floor.scale.x = w; this.floor.position.x = span.center;
    if (this.shadowPlane) { this.shadowPlane.scale.x = (w + 2) / (KEYBOARD_WIDTH + 2); this.shadowPlane.position.x = span.center; }
    const pts: number[] = [];
    for (let p = r.low; p <= r.high; p++) if (((p % 12) + 12) % 12 === 0 || ((p % 12) + 12) % 12 === 5) { const x = keyGeomAny(p).x - 0.5; pts.push(x, 0, 0, x, 0, -FALL_LENGTH); }
    this.laneLines.geometry.dispose();
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.laneLines.geometry = lg;
    this.pedalMesh.position.set(span.right - 1.6, 0.08, WHITE_LEN + 1.25);
    this.applyKeyColors();
  }

  // ---------------------------------------------------------------- appearance
  setTheme(theme: VizTheme): void { this.theme = theme; this.applyTheme(); }
  /** Optional look: overall light level (0.6 .. 1.6) and glossy key lacquer. Purely visual, same in preview and export. */
  private look = { light: 1, glossy: false };
  setLook(l: Partial<{ light: number; glossy: boolean }>): void { this.look = { light: Math.min(1.6, Math.max(0.6, Number(l.light) || 1)), glossy: !!l.glossy }; this.applyTheme(); }
  /** Piano finish, note look and lighting (see View3DStyle). */
  setStyle(s: Partial<View3DStyle>): void {
    const next = normalizeStyle({ ...this.style, ...s });
    const barChanged = next.noteRound !== this.style.noteRound;
    this.style = next;
    if (barChanged && this.kit) { const bar = this.kit.bars.get(this.barName()) ?? this.kit.bars.get('Note_Bar')!; this.noteMesh.geometry = bar; this.tailMesh.geometry = bar; }
    this.applyTheme();
  }
  get currentStyle(): View3DStyle { return { ...this.style }; }
  /** Keyboard size (44, 61, 76, 88, 102 keys or a custom range). The camera reframes to fit it. */
  setRange(r: KeyRange): void {
    if (r.low === this.range.low && r.high === this.range.high) return;
    this.range = { low: r.low, high: r.high };
    this.rebuildKeyboard(); this.applyTheme(); this.applyCamera();
  }
  get keyRange(): KeyRange { return { ...this.range }; }

  private glowValue(): number { return this.style.noteGlow * (this.theme.look?.noteGlow ?? 1) * (this.physical ? 0.55 : 0.35); }
  private caseLook(): { color: string; roughness: number; clearcoat: number } {
    const id = this.style.caseStyle === 'auto' ? (this.theme.look?.caseStyle ?? 'ebony') : this.style.caseStyle;
    return CASE_LOOKS[id];
  }
  private whiteBase(): string { const f = this.style.whiteFinish; return f === 'bright' ? mixHex(this.theme.whiteKey, '#ffffff', 0.55) : this.theme.whiteKey; }
  private applyKeyColors(): void {
    const wr = this.style.whiteFinish === 'matte' ? 0.6 : this.style.whiteFinish === 'bright' ? 0.24 : 0.32;
    const br = this.style.blackFinish === 'matte' ? 0.7 : this.style.blackFinish === 'satin' ? 0.42 : 0.18;
    const glossy = this.look.glossy;
    for (const k of this.keys) {
      const m = k.mat;
      m.color.set(k.black ? this.theme.blackKey : this.whiteBase());
      if (m instanceof THREE.MeshPhysicalMaterial) {
        m.roughness = k.black ? br : wr;
        m.clearcoat = k.black ? (this.style.blackFinish === 'gloss' ? 0.9 : this.style.blackFinish === 'satin' ? 0.3 : 0) : this.style.whiteFinish === 'matte' ? 0 : 0.4;
        if (glossy) { m.clearcoat = 1; m.clearcoatRoughness = 0.05; }
      }
    }
  }
  private applyTheme(): void {
    const t = this.theme;
    // gradient background as a tiny texture: part of the scene, so frames are self-contained
    this.bgTexture?.dispose();
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas'); c.width = 2; c.height = 256;
      const g = c.getContext('2d')!;
      const grad = g.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, t.bgTop); grad.addColorStop(1, t.bgBottom);
      g.fillStyle = grad; g.fillRect(0, 0, 2, 256);
      this.bgTexture = new THREE.CanvasTexture(c);
      this.bgTexture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = this.bgTexture;
    } else this.scene.background = new THREE.Color(t.bgBottom);
    this.floorMat.color.set(t.floor);
    const cl = this.caseLook();
    this.caseMat.color.set(cl.color);
    if (this.caseMat instanceof THREE.MeshPhysicalMaterial) { this.caseMat.roughness = cl.roughness; this.caseMat.clearcoat = cl.clearcoat; }
    (this.laneLines.material as THREE.LineBasicMaterial).color.set(t.lane);
    (this.tailMesh.material as THREE.MeshBasicMaterial).color.set(t.sustain);
    this.applyKeyColors();
    this.applyLook();
  }
  /** Lights, fog, reflections, shadow and glow strength of the theme and the user's lighting controls. Performance quality skips the
   * coloured fill, rim and reflections (weak graphics cards). */
  private applyLook(): void {
    const L: SceneLook = { ...DEFAULT_LOOK, ...(this.theme.look ?? {}) };
    const reduced = !this.physical, st = this.style;
    const k = this.look?.light ?? 1;
    // physically based materials take light differently from the old Phong ones: ambient is lower, reflections add the rest
    this.ambLight.color.set(L.ambientColor); this.ambLight.intensity = L.ambientIntensity * k * st.ambient * (reduced ? 1 : 0.55);
    this.dirLight.color.set(L.keyColor); this.dirLight.intensity = L.keyIntensity * k * st.keyLight * (reduced ? 1 : 2.2);
    this.fillLight.color.set(L.fillColor); this.fillLight.intensity = reduced ? 0 : L.fillIntensity * k * 2;
    this.rimLight.color.set(L.rimColor ?? L.fillColor); this.rimLight.intensity = reduced ? 0 : (L.rimIntensity ?? 0.35) * k * 2.4;
    this.scene.fog = L.fogFar > 0 ? new THREE.Fog(L.fogColor, L.fogNear, L.fogFar) : null;
    this.scene.environmentIntensity = reduced ? 0 : st.reflection * (L.reflection ?? 0.7) * k;
    const noteMat = this.noteMesh.material as THREE.MeshPhysicalMaterial | THREE.MeshPhongMaterial;
    if (noteMat instanceof THREE.MeshPhongMaterial) { noteMat.specular.set(reduced ? '#000000' : L.specular); noteMat.shininess = L.shininess; }
    for (const m of [...this.keys.map(x => x.mat), this.caseMat]) if (m instanceof THREE.MeshPhongMaterial) { m.specular.set(reduced ? '#000000' : L.specular); m.shininess = L.shininess; m.needsUpdate = true; }
    noteMat.opacity = st.noteOpacity; noteMat.transparent = st.noteOpacity < 1; noteMat.depthWrite = st.noteOpacity >= 1; noteMat.needsUpdate = true;
    if (this.noteShader) this.noteShader.uniforms.noteGlow.value = this.glowValue();
    this.shadowOpacity = Math.min(0.95, L.shadowOpacity * st.shadowStrength);
    if (this.shadowPlane) (this.shadowPlane.material as THREE.ShadowMaterial).opacity = this.shadowOpacity;
    (this.tailMesh.material as THREE.MeshBasicMaterial).opacity = L.tailOpacity * st.noteOpacity;
  }
  private shadowOpacity = DEFAULT_LOOK.shadowOpacity;

  setSettings(s: VizSettings): void { this.settings = s; }

  /** Shadow quality: off (default), low (1024 map) or high (2048 map; 4096 at Ultra). */
  setShadows(q: ShadowQuality): void {
    this.shadowQuality = q;
    const on = q !== 'off';
    this.renderer.shadowMap.enabled = on;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.dirLight.castShadow = on;
    if (on) {
      const sh = this.dirLight.shadow, size = q === 'high' ? (this.quality === 'ultra' ? 4096 : 2048) : 1024;
      if (sh.mapSize.x !== size) { sh.map?.dispose(); sh.map = null; sh.mapSize.set(size, size); }
      Object.assign(sh.camera, { left: -36, right: 36, top: 24, bottom: -40, near: 1, far: 80 });
      sh.camera.updateProjectionMatrix(); sh.bias = -0.0004; sh.normalBias = 0.02;
      this.dirLight.target.position.set(0, 0, -8); this.dirLight.target.updateMatrixWorld();
      if (!this.shadowPlane) {
        const mat = this.track(new THREE.ShadowMaterial({ opacity: this.shadowOpacity }));
        const plane = new THREE.Mesh(this.track(new THREE.PlaneGeometry(KEYBOARD_WIDTH + 2, FALL_LENGTH + 8)), mat);
        plane.rotation.x = -Math.PI / 2; plane.position.set(0, 0.004, -(FALL_LENGTH + 8) / 2 + 3); plane.receiveShadow = true;
        const span = rangeSpan(this.range); plane.scale.x = (span.width + 2) / (KEYBOARD_WIDTH + 2); plane.position.x = span.center;
        this.scene.add(plane); this.shadowPlane = plane;
      }
    }
    if (this.shadowPlane) this.shadowPlane.visible = on;
    for (const k of this.keys) { k.mesh.castShadow = on; k.mesh.receiveShadow = on; }
    this.caseGroup.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = on; m.receiveShadow = on; } });
    this.noteMesh.castShadow = on; this.tailMesh.castShadow = false;
    for (const mat of [...this.keys.map(k => k.mat), this.caseMat, this.noteMesh.material as THREE.Material]) mat.needsUpdate = true;
    this.handsRenderer?.setShadows(on); this.skinned?.setShadows(on);
  }
  get shadows(): ShadowQuality { return this.shadowQuality; }

  /** Slow camera drift as a pure function of time (same in live preview and export). */
  setCameraMotion(m: CameraMotion): void { this.motion = m; if (m === 'none') this.applyCamera(); }
  /** Show or hide the piano (keys, case). Purely visual. */
  setKeyboardVisible(v: boolean): void { this.keyboardVisible = v; for (const k of this.keys) k.mesh.visible = v; this.caseGroup.visible = v; }
  setScene(p: PreparedScene): void { this.prepared = p; this.handsTimeline = null; }

  // ---- hands: the realistic Blender hands (default); the old built-in wireframe hands only as a diagnostic look
  private handsCfg: HandsConfig = { ...DEFAULT_HANDS, enabled: false };
  private handsRenderer: HandsRenderer | null = null;
  private skinned: SkinnedHands | null = null;
  private handsLoading: Promise<void> = Promise.resolve();
  private handsTimeline: HandsTimeline | null = null;
  /** Turns the hands on or off and applies their look. The movement comes from the notes (hands/motion.ts), identically for live preview and export. */
  setHands(raw: HandsConfig): void {
    const cfg = normalizeHands(raw);
    const rebuild = cfg.splitPitch !== this.handsCfg.splitPitch;
    const toggled = cfg.enabled !== this.handsCfg.enabled;
    this.handsCfg = cfg;
    if (toggled) this.applyCamera();
    if (rebuild) this.handsTimeline = null;
    const wantSkinned = cfg.enabled && cfg.preset !== 'wireframe';
    const wantPrimitive = cfg.enabled && cfg.preset === 'wireframe';
    if (!wantPrimitive) { this.handsRenderer?.dispose(); this.handsRenderer = null; }
    if (!wantSkinned) { this.skinned?.dispose(); this.skinned = null; }
    if (wantPrimitive) {
      if (!this.handsRenderer) { this.handsRenderer = new HandsRenderer(this.scene, this.quality === 'ultra' ? 'quality' : this.quality, cfg); this.handsRenderer.setShadows(this.shadowQuality !== 'off'); }
      else this.handsRenderer.applyConfig(cfg);
    }
    if (wantSkinned) {
      if (this.skinned) this.skinned.applyConfig(cfg);
      else this.handsLoading = this.loadSkinned();
    }
  }
  private skinnedLoad: Promise<void> | null = null;
  private loadSkinned(): Promise<void> {
    this.skinnedLoad ??= (async () => {
      try {
        const models = await loadHandModels();
        if (this.disposed) return;
        const cfg = this.handsCfg;
        if (!cfg.enabled || cfg.preset === 'wireframe') return;
        this.skinned = new SkinnedHands(this.scene, models, cfg, this.quality);
        this.skinned.setShadows(this.shadowQuality !== 'off');
      } catch (e) {
        this.assetError = `The 3D hands could not be loaded (${e instanceof Error ? e.message : String(e)}).`;
      } finally { this.skinnedLoad = null; }
    })();
    return this.skinnedLoad;
  }
  get hands(): HandsConfig { return this.handsCfg; }
  /** Resolves when the hands asked for by the last setHands are loaded (or failed: see assetError). */
  get handsReady(): Promise<void> { return this.skinnedLoad ?? this.handsLoading; }
  private drawHands(tt: number): void {
    const hr = this.handsRenderer, sk = this.skinned;
    if (!hr && !sk) return;
    if (!this.handsTimeline) this.handsTimeline = buildHandsTimeline(assignFingering(this.prepared, { splitPitch: this.handsCfg.splitPitch }));
    const tl = this.handsTimeline, sc = this.handsCfg.scale, style = { lift: this.handsCfg.lift ?? 1, smooth: this.handsCfg.smooth ?? 1 };
    const L = handPoseAt(tl, 'left', tt, sc, style), R = handPoseAt(tl, 'right', tt, sc, style);
    if (sk) sk.update(L, R, sc); else hr!.update(L, R, sc);
  }

  // ---------------------------------------------------------------- camera
  private transition: { from: THREE.Vector3; fromTarget: THREE.Vector3; fromFov: number; start: number } | null = null;
  private static readonly TRANSITION_MS = 700;
  /** True while a live camera move is in progress (the page keeps drawing until it ends). */
  get animating(): boolean { return !!this.transition; }
  setCamera(preset: CameraPreset, fov?: number): void {
    if (this.interactive && (preset !== this.preset || fov !== this.fovOverride)) this.transition = { from: this.camera.position.clone(), fromTarget: this.camTarget.clone(), fromFov: this.camera.fov, start: performance.now() };
    this.preset = preset; this.fovOverride = fov; this.applyCamera();
  }

  resize(w: number, h: number): void {
    const width = Math.max(2, Math.floor(w)), height = Math.max(2, Math.floor(h));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.applyCamera();
  }

  private adjust: CameraAdjust = DEFAULT_CAMERA_ADJUST;
  // ---- Score + keyboard: a scrolling score panel on top, the 3D keyboard below (both drawn into the same canvas) ----
  private strip: ScoreStrip | null = null;
  private scoreLayout: ScoreLayout = DEFAULT_SCORE_LAYOUT;
  private hud: { canvas: HTMLCanvasElement; tex: THREE.CanvasTexture; scene: THREE.Scene; cam: THREE.OrthographicCamera; mat: THREE.MeshBasicMaterial; geo: THREE.PlaneGeometry } | null = null;
  /** True when the score panel is shown (camera 'scorekeys' and a score to show). */
  get scoreShown(): boolean { return this.preset === 'scorekeys' && !!this.strip; }
  /** Sets the score for the Score + keyboard view (null = none: the view then shows the keyboard alone). */
  setScore(strip: ScoreStrip | null, layout?: Partial<ScoreLayout>): void {
    this.strip = strip; this.scoreLayout = clampScoreLayout({ ...this.scoreLayout, ...layout });
    this.applyCamera();
  }
  private ensureHud(): NonNullable<VisualizerView['hud']> {
    if (this.hud) return this.hud;
    const canvas = document.createElement('canvas'); canvas.width = 4; canvas.height = 4;
    const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
    const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, depthTest: false, depthWrite: false });
    const geo = new THREE.PlaneGeometry(2, 2);
    const scene = new THREE.Scene(); scene.add(new THREE.Mesh(geo, mat));
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.hud = { canvas, tex, scene, cam, mat, geo };
    return this.hud;
  }
  private renderScorePanel(tt: number): void {
    const hud = this.ensureHud(), css = this.renderer.getSize(new THREE.Vector2()), pr = this.renderer.getPixelRatio();
    const panelCss = Math.round(css.y * this.scoreLayout.split), w = Math.max(2, Math.round(css.x * pr)), h = Math.max(2, Math.round(panelCss * pr));
    if (hud.canvas.width !== w || hud.canvas.height !== h) { hud.canvas.width = w; hud.canvas.height = h; hud.tex.dispose(); }
    const ctx = hud.canvas.getContext('2d')!;
    drawScoreStrip(ctx, this.strip!, tt, w, h, { opacity: this.scoreLayout.opacity, staffHighlight: this.scoreLayout.staffHighlight, background: this.theme.bgTop, highlight: this.theme.keyPressed, playhead: this.theme.noteLoud });
    hud.tex.needsUpdate = true;
    this.renderer.setViewport(0, css.y - panelCss, css.x, panelCss); this.renderer.setScissor(0, css.y - panelCss, css.x, panelCss);
    this.renderer.render(hud.scene, hud.cam);
  }
  /** Fine camera height / distance / sideways angle on top of the chosen preset (purely visual; the same in preview and export). */
  setCameraAdjust(a: Partial<CameraAdjust>): void { this.adjust = clampAdjust({ ...this.adjust, ...a }); this.applyCamera(); }
  private applyCamera(): void {
    const info = CAMERA_PRESETS.find(p => p.id === this.preset) ?? CAMERA_PRESETS[0]!;
    const cam = this.camera;
    cam.fov = this.fovOverride ?? info.fov;
    const css = this.renderer.getSize(new THREE.Vector2());
    cam.aspect = this.scoreShown ? css.x / Math.max(1, css.y * (1 - this.scoreLayout.split)) : css.x / Math.max(1, css.y);
    const pose = cameraPose(this.preset, cam.fov, cam.aspect, this.handsCfg.enabled, this.adjust, rangeSpan(this.range));
    cam.position.copy(pose.position);
    this.basePos.copy(pose.position); this.camTarget.copy(pose.target);
    cam.up.set(0, this.preset === 'top' ? 0 : 1, this.preset === 'top' ? -1 : 0);
    cam.lookAt(pose.target);
    cam.updateProjectionMatrix();
  }
  private applyTransition(): void {
    const tr = this.transition; if (!tr) return;
    const u = Math.min(1, (performance.now() - tr.start) / VisualizerView.TRANSITION_MS), e = u * u * (3 - 2 * u);
    const pos = tr.from.clone().lerp(this.basePos, e), tgt = tr.fromTarget.clone().lerp(this.camTarget, e);
    this.camera.position.copy(pos); this.camera.fov = tr.fromFov + (this.camera.fov - tr.fromFov) * e; this.camera.lookAt(tgt); this.camera.updateProjectionMatrix();
    if (u >= 1) { this.transition = null; this.applyCamera(); }
  }

  /** Draw the scene for time `t` seconds. With `fps`, t is snapped to its frame time. */
  renderAt(t: number, opts: { fps?: number } = {}): ViewStats {
    if (this.disposed) return this.stats;
    const tt = opts.fps ? Math.round(t * opts.fps) / opts.fps : t;
    const s = this.settings;
    const t_ = this.theme;
    const speed = FALL_LENGTH / s.lookaheadSec;
    if (this.transition) this.applyTransition();
    else if (this.motion === 'gentle') this.applyMotion(tt);

    // keys: each key turns about its own hinge (pressed keys glow softly in the theme's accent)
    const depths = keyDepths(this.prepared, tt);
    const glow = this.style.keyGlow;
    for (const k of this.keys) {
      const d = depths.get(k.pitch) ?? 0;
      const a = d * (k.black ? KEY_ANGLE.black : KEY_ANGLE.white);
      k.mesh.rotation.x = a;
      k.mesh.position.set(k.x, -(-PIVOT_Z) * Math.sin(a), PIVOT_Z + (-PIVOT_Z) * Math.cos(a));
      const base = k.black ? t_.blackKey : this.whiteBase();
      k.mat.color.set(d > 0 ? mixHex(base, t_.keyPressed, d * (this.physical ? 0.45 : 0.85)) : base);
      k.mat.emissive.set(t_.keyPressed).multiplyScalar(d * glow * (this.physical ? 0.5 : 0.25));
    }

    // notes (only those on the keys shown)
    const vis = visibleNotes(this.prepared, tt, s);
    const cap = this.noteMesh.instanceMatrix.count;
    const r = this.range, depth = this.style.noteDepth;
    let n = 0, tails = 0, shown = 0;
    for (const v of vis) {
      if (v.pitch < r.low || v.pitch > r.high) continue;
      shown++;
      if (n >= cap) continue;
      const kg = keyGeomAny(v.pitch);
      const w = kg.width * noteWidthFor(v.velocity, s) * layerScale(v.layer) * (kg.black ? 0.9 : 1);
      const x = kg.x;
      const intensity = velocityIntensity(v.velocity);
      const nearW = v.near, farW = Math.max(v.near, v.writtenFar);
      const lenW = (farW - nearW) * speed;
      if (lenW > 0.001) {
        this.dummy.position.set(x, 0.02 + depth / 2 + v.layer * 0.02, -(nearW + farW) / 2 * speed);
        this.dummy.scale.set(w, depth, lenW);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.noteMesh.setMatrixAt(n, this.dummy.matrix);
        const hc = s.handColors ? (v.hand === 'left' ? s.leftColor ?? '#5aa9ff' : s.rightColor ?? '#ffa04d') : null;
        this.color.set(hc ? (s.velocityMode === 'brightness' ? mixHex(mixHex(hc, '#000000', 0.45), hc, intensity) : hc) : s.velocityMode === 'brightness' ? mixHex(t_.noteSoft, t_.noteLoud, intensity) : t_.noteLoud);
        this.noteMesh.setColorAt(n, this.color);
        n++;
      }
      // sustain tail (only when the visual pedal extends the note past its written end)
      if (v.far > v.writtenFar + 1e-4 && tails < cap) {
        const near = Math.max(v.near, v.writtenFar), far = v.far;
        this.dummy.position.set(x, 0.02 + depth * 0.3, -(near + far) / 2 * speed);
        this.dummy.scale.set(w * 0.92, depth * 0.6, (far - near) * speed);
        this.dummy.updateMatrix();
        this.tailMesh.setMatrixAt(tails, this.dummy.matrix);
        tails++;
      }
    }
    this.noteMesh.count = n;
    this.tailMesh.count = tails;
    this.noteMesh.instanceMatrix.needsUpdate = true;
    if (this.noteMesh.instanceColor) this.noteMesh.instanceColor.needsUpdate = true;
    this.tailMesh.instanceMatrix.needsUpdate = true;
    this.pedalMat.color.set(pedalDown(this.prepared, tt) ? t_.sustain : mixHex(t_.floor, '#444444', 0.5));
    this.pedalMesh.visible = s.visualSustain !== 'off' && this.keyboardVisible;

    this.drawHands(tt);
    if (this.scoreShown) {
      // keyboard in the lower part, score panel on top; "score only" hides the falling notes
      const hide = this.scoreLayout.scoreOnly; this.noteMesh.visible = !hide; this.tailMesh.visible = !hide; this.laneLines.visible = !hide;
      const css = this.renderer.getSize(new THREE.Vector2()), mainH = css.y - Math.round(css.y * this.scoreLayout.split);
      this.renderer.setScissorTest(true);
      this.renderer.setViewport(0, 0, css.x, mainH); this.renderer.setScissor(0, 0, css.x, mainH);
      this.renderer.render(this.scene, this.camera);
      this.renderScorePanel(tt);
      this.renderer.setScissorTest(false); this.renderer.setViewport(0, 0, css.x, css.y);
    } else {
      this.noteMesh.visible = true; this.tailMesh.visible = true; this.laneLines.visible = true;
      this.renderer.render(this.scene, this.camera);
    }
    const info = this.renderer.info.render;
    this.stats = { visibleNotes: shown, truncated: shown > cap, drawCalls: info.calls, triangles: info.triangles };
    return this.stats;
  }

  private applyMotion(t: number): void {
    const off = this.basePos.clone().sub(this.camTarget);
    const yaw = 0.07 * Math.sin((2 * Math.PI * t) / 22), pitch = 0.025 * Math.sin((2 * Math.PI * t) / 33);
    off.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const side = new THREE.Vector3().crossVectors(off, new THREE.Vector3(0, 1, 0)).normalize();
    if (side.lengthSq() > 0.5) off.applyAxisAngle(side, pitch);
    this.camera.position.copy(this.camTarget).add(off);
    this.camera.lookAt(this.camTarget);
  }

  /** Deterministic frame entry point: evaluates t = frameIndex / fps exactly. */
  renderFrame(frameIndex: number, fps: number): ViewStats { return this.renderAt(frameIndex / fps); }

  /** Largest frame this GPU can render, and the current drawing-buffer size (for clear errors before a long export). */
  get gpuLimits(): { maxRenderbuffer: number; maxTexture: number; bufferWidth: number; bufferHeight: number } {
    const gl = this.renderer.getContext();
    return { maxRenderbuffer: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, bufferWidth: gl.drawingBufferWidth, bufferHeight: gl.drawingBufferHeight };
  }
  /** Reads the last drawn frame (RGBA, bottom-up) into a caller-owned buffer, so long exports allocate nothing per frame. */
  readPixelsInto(out: Uint8Array): void {
    const gl = this.renderer.getContext();
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, out);
  }

  /** Reads the last drawn frame (RGBA, bottom-up). Call right after render in the same task. */
  readPixelsRGBA(): Uint8Array {
    const gl = this.renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const out = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  }

  /** Drawing-buffer pixel (top-left origin) of the top surface of a key. Valid after a render. Used by tests and tooling. */
  keyScreenPoint(pitch: number): { x: number; y: number } {
    const k = keyGeomAny(pitch);
    const v = new THREE.Vector3(k.x, k.black ? 0.295 : 0.0, k.black ? BLACK_LEN * 0.35 : WHITE_LEN * 0.8);
    this.camera.updateMatrixWorld(); v.project(this.camera);
    const w = this.canvas.width, h = this.canvas.height;
    return { x: Math.round((v.x * 0.5 + 0.5) * w), y: Math.round((1 - (v.y * 0.5 + 0.5)) * h) };
  }
  /** Live GPU object counts (for leak checks). */
  get gpuCounts(): { geometries: number; textures: number } { return { geometries: this.renderer.info.memory.geometries, textures: this.renderer.info.memory.textures }; }

  get size(): { width: number; height: number } { return { width: this.canvas.width, height: this.canvas.height }; }
  get capacity(): number { return this.noteMesh.instanceMatrix.count; }
  get qualityLevel(): Quality { return this.quality; }

  /** Releases every GPU resource this view created. Safe to call twice. */
  dispose(): void {
    if (this.hud) { this.hud.tex.dispose(); this.hud.mat.dispose(); this.hud.geo.dispose(); this.hud.canvas.width = this.hud.canvas.height = 0; this.hud = null; }
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.lostHandler);
    this.dirLight.shadow.map?.dispose();
    this.handsRenderer?.dispose(); this.handsRenderer = null;
    this.skinned?.dispose(); this.skinned = null;
    for (const k of this.keys) k.mat.dispose();
    for (const g of this.ownGeos) g.dispose();
    this.laneLines.geometry.dispose();
    this.kit?.dispose(); this.kit = null;
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.noteMesh.dispose();
    this.tailMesh.dispose();
    this.bgTexture?.dispose();
    this.envRT?.dispose();
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

/**
 * Camera position and aim for an angle (pure, testable). Every angle except the close-up pulls back until the whole keyboard range fits the
 * width; the close-up deliberately frames the hands. Height scales the elevation above the aim point, distance scales the whole offset and
 * angle turns the camera sideways around the aim point. `span` is the keyboard range (default: the 88 keys, centred at x = 0).
 */
export function cameraPose(preset: CameraPreset, fovDeg: number, aspect: number, handsOn: boolean, adj: CameraAdjust = DEFAULT_CAMERA_ADJUST, span: { center: number; width: number } = { center: 0, width: KEYBOARD_WIDTH }): { position: THREE.Vector3; target: THREE.Vector3 } {
  let pos: THREE.Vector3, target: THREE.Vector3;
  switch (preset) {
    case 'angled': pos = new THREE.Vector3(-18, 22, 16); target = new THREE.Vector3(0, 0, -8); break;
    case 'cinematic': pos = new THREE.Vector3(-10, 10, 21); target = new THREE.Vector3(2, 0, -7); break;
    case 'firstperson': pos = new THREE.Vector3(0, 10, 16.5); target = new THREE.Vector3(0, 0, -5); break;
    case 'elevated': pos = new THREE.Vector3(0, 30, 21); target = new THREE.Vector3(0, 0, -5); break;
    case 'top': pos = new THREE.Vector3(0, 40, 4); target = new THREE.Vector3(0, 0, -9); break;
    case 'low': pos = new THREE.Vector3(0, 4.5, 14); target = new THREE.Vector3(0, 1.5, -12); break;
    case 'closeup': pos = new THREE.Vector3(0, 15, 20); target = new THREE.Vector3(0, 0, 0); break; // about three octaves across
    case 'wide': pos = new THREE.Vector3(0, 16, 34); target = new THREE.Vector3(0, 0, -12); break;
    case 'scorekeys': pos = new THREE.Vector3(0, 13, 17); target = new THREE.Vector3(0, 0, -6); break;
    default: pos = new THREE.Vector3(0, 24, 16); target = new THREE.Vector3(0, 0, -9);
  }
  // with the hands shown the whole picture moves toward the player a little, so the wrists stay in frame
  if (handsOn) { pos.z += 4; target.z += 4; }
  pos.x += span.center; target.x += span.center;
  const a = clampAdjust(adj);
  const dir = pos.clone().sub(target);
  dir.y *= a.height;
  if (a.angle) dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(a.angle));
  if (preset !== 'closeup') {
    // pull back so the whole keyboard is always visible (perspective and aspect aware)
    const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2) * aspect);
    const needed = (span.width * 0.62) / Math.tan(hfov / 2);
    if (dir.length() < needed) dir.setLength(needed);
  }
  dir.multiplyScalar(a.distance);
  return { position: target.clone().add(dir), target };
}
