import * as THREE from 'three';
import { allKeys, KEYBOARD_WIDTH, KEY_COUNT, LOW_PITCH, keyGeometry, isBlackKey, layerScale } from './layout';
import { type PreparedScene, type VizSettings, DEFAULT_SETTINGS, keyDepths, noteWidthFor, pedalDown, velocityIntensity, visibleNotes } from './state';
import { type VizTheme, type SceneLook, THEMES, DEFAULT_LOOK, mixHex } from './themes';

export type Quality = 'reduced' | 'balanced' | 'quality';
import { CAMERA_PRESETS, type CameraPreset, DEFAULT_CAMERA_ADJUST, clampAdjust, type CameraAdjust, DEFAULT_SCORE_LAYOUT, clampScoreLayout, type ScoreLayout } from './cameraPresets';
import { drawScoreStrip, type ScoreStrip } from './scoreStrip';
import { DEFAULT_HANDS, HandsRenderer, assignFingering, buildHandsTimeline, handPoseAt, normalizeHands, type HandsConfig, type HandsTimeline } from './hands';

const FALL_LENGTH = 34; // world units that `lookaheadSec` seconds span
const WHITE_LEN = 5.6;
const BLACK_LEN = 3.5;
const CAPACITY: Record<Quality, number> = { reduced: 600, balanced: 1500, quality: 3000 };

export type ShadowQuality = 'off' | 'low' | 'high';
export type CameraMotion = 'none' | 'gentle';
export interface ViewOptions {
  quality?: Quality; theme?: VizTheme; camera?: CameraPreset; fov?: number; cameraAdjust?: Partial<CameraAdjust>; look?: Partial<{ light: number; glossy: boolean }>;
  /** Fixed device pixel ratio (video export uses 1 so the output is exactly width x height). Default: follows the display and quality. */
  pixelRatio?: number;
  /** Shadow maps cost GPU time: 'off' is the default and leaves the look unchanged. */
  shadows?: ShadowQuality;
  cameraMotion?: CameraMotion;
  /** 3D hands (off by default). */
  hands?: HandsConfig;
  /** Score + keyboard view: the scrolling score and its layout (used when the camera is 'scorekeys'). */
  score?: { strip: ScoreStrip | null; layout?: Partial<ScoreLayout> };
}
export interface ViewStats { visibleNotes: number; truncated: boolean; drawCalls: number; triangles: number }

/**
 * Three.js renderer for the falling-note scene. It owns NO clock: `renderAt(t)` is a pure draw of the
 * state for time `t`, so the same view drives live preview (audio clock) and, later, frame-by-frame export
 * (`renderFrame(n, fps)` evaluates t = n / fps). It does not export video today.
 */
export class VisualizerView {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 200);
  private quality: Quality;
  private theme: VizTheme;
  private preset: CameraPreset;
  private fovOverride?: number;
  private settings: VizSettings = { ...DEFAULT_SETTINGS };
  private prepared: PreparedScene = { notes: [], durationSec: 0, pedalSpans: [] };
  private keyMeshes: THREE.Mesh[] = [];
  private keyMats: THREE.MeshPhongMaterial[] = [];
  private keyBaseY: number[] = [];
  private disposables: { dispose(): void }[] = [];
  private noteMesh!: THREE.InstancedMesh;
  private tailMesh!: THREE.InstancedMesh;
  private pedalMesh!: THREE.Mesh;
  private pedalMat!: THREE.MeshBasicMaterial;
  private floorMat!: THREE.MeshBasicMaterial;
  private laneLines!: THREE.LineSegments;
  private bgTexture: THREE.CanvasTexture | null = null;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();
  private disposed = false;
  private shadowQuality: ShadowQuality = 'off';
  private motion: CameraMotion = 'none';
  private basePos = new THREE.Vector3();
  private camTarget = new THREE.Vector3();
  private dirLight!: THREE.DirectionalLight;
  private shadowPlane: THREE.Mesh | null = null;
  /** Called once if the GPU context is lost (out of memory, driver reset). */
  onContextLost: (() => void) | null = null;
  contextLost = false;
  stats: ViewStats = { visibleNotes: 0, truncated: false, drawCalls: 0, triangles: 0 };

  constructor(canvas: HTMLCanvasElement, opts: ViewOptions = {}) {
    this.canvas = canvas;
    this.quality = opts.quality ?? 'balanced';
    this.theme = opts.theme ?? THEMES[0]!;
    this.preset = opts.camera ?? 'classic';
    this.fovOverride = opts.fov;
    if (opts.cameraAdjust) this.adjust = clampAdjust(opts.cameraAdjust);
    if (opts.look) this.look = { light: Math.min(1.6, Math.max(0.6, Number(opts.look.light) || 1)), glossy: !!opts.look.glossy };
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.quality === 'quality', alpha: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(opts.pixelRatio ?? (this.quality === 'reduced' ? 1 : Math.min(window.devicePixelRatio || 1, this.quality === 'quality' ? 2 : 1.5)));
    this.motion = opts.cameraMotion ?? 'none';
    canvas.addEventListener('webglcontextlost', this.lostHandler);
    this.build();
    this.applyTheme();
    this.applyCamera();
    this.setShadows(opts.shadows ?? 'off');
    if (opts.hands) this.setHands(opts.hands);
    if (opts.score) this.setScore(opts.score.strip, opts.score.layout);
  }

  private lostHandler = (e: Event): void => { e.preventDefault(); this.contextLost = true; this.onContextLost?.(); };
  private track<T extends { dispose(): void }>(o: T): T { this.disposables.push(o); return o; }

  private build(): void {
    const keys = allKeys();
    const whiteGeo = this.track(new THREE.BoxGeometry(1, 1, 1));
    const blackGeo = this.track(new THREE.BoxGeometry(1, 1, 1));
    for (const k of keys) {
      const mat = this.track(new THREE.MeshPhongMaterial({ color: 0xffffff, specular: 0x000000, shininess: 30 }));
      const mesh = new THREE.Mesh(k.black ? blackGeo : whiteGeo, mat);
      const x = k.centerX - KEYBOARD_WIDTH / 2;
      if (k.black) { mesh.scale.set(k.width, 0.55, BLACK_LEN); mesh.position.set(x, 0.02, BLACK_LEN / 2); }
      else { mesh.scale.set(k.width, 0.7, WHITE_LEN); mesh.position.set(x, -0.35, WHITE_LEN / 2); }
      this.keyBaseY.push(mesh.position.y);
      this.keyMeshes.push(mesh); this.keyMats.push(mat);
      this.scene.add(mesh);
    }
    // keyboard base / fallboard
    const baseMat = this.track(new THREE.MeshPhongMaterial({ color: 0x15161a, specular: 0x000000, shininess: 30 }));
    const base = new THREE.Mesh(this.track(new THREE.BoxGeometry(KEYBOARD_WIDTH + 1.2, 1.2, 0.8)), baseMat);
    base.position.set(0, -0.2, -0.4);
    this.scene.add(base);
    this.baseMat = baseMat;
    this.baseMesh = base;

    // floor the notes fall over + lane separators at every C
    this.floorMat = this.track(new THREE.MeshBasicMaterial({ color: 0x15161b }));
    const floor = new THREE.Mesh(this.track(new THREE.PlaneGeometry(KEYBOARD_WIDTH, FALL_LENGTH + 4)), this.floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -0.01, -(FALL_LENGTH + 4) / 2);
    this.scene.add(floor);
    const pts: number[] = [];
    for (let i = 0; i < KEY_COUNT; i++) {
      const p = LOW_PITCH + i;
      if (p % 12 === 0 || p % 12 === 5) { // C and F edges: restrained octave/half-octave guides
        const kg = keyGeometry(p);
        const x = kg.centerX - kg.width / 2 - KEYBOARD_WIDTH / 2;
        pts.push(x, 0, 0, x, 0, -FALL_LENGTH);
      }
    }
    const lg = this.track(new THREE.BufferGeometry());
    lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.laneLines = new THREE.LineSegments(lg, this.track(new THREE.LineBasicMaterial({ color: 0x2a2d36, transparent: true, opacity: 0.8 })));
    this.scene.add(this.laneLines);

    // falling notes + sustain tails (instanced)
    const boxGeo = this.track(new THREE.BoxGeometry(1, 1, 1));
    const cap = CAPACITY[this.quality];
    this.noteMesh = new THREE.InstancedMesh(boxGeo, this.track(new THREE.MeshPhongMaterial({ color: 0xffffff, specular: 0x000000, shininess: 30 })), cap);
    this.tailMesh = new THREE.InstancedMesh(boxGeo, this.track(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.42, depthWrite: false })), cap);
    for (const m of [this.noteMesh, this.tailMesh]) { m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.scene.add(m); }

    // pedal indicator
    this.pedalMat = this.track(new THREE.MeshBasicMaterial({ color: 0x888888 }));
    this.pedalMesh = new THREE.Mesh(this.track(new THREE.BoxGeometry(2.4, 0.12, 0.5)), this.pedalMat);
    this.pedalMesh.position.set(KEYBOARD_WIDTH / 2 - 1.6, 0.08, WHITE_LEN + 0.9);
    this.scene.add(this.pedalMesh);

    const amb = new THREE.AmbientLight(0xffffff, 1.15);
    const dir = new THREE.DirectionalLight(0xffffff, 1.0);
    dir.position.set(-6, 14, 10);
    const fill = new THREE.DirectionalLight(0xffffff, 0);   // coloured fill from the other side; off unless the theme asks for it
    fill.position.set(8, 6, 14);
    this.dirLight = dir; this.ambLight = amb; this.fillLight = fill;
    this.scene.add(amb, dir, fill);
  }
  private baseMat!: THREE.MeshPhongMaterial;
  private ambLight!: THREE.AmbientLight;
  private fillLight!: THREE.DirectionalLight;
  private baseMesh!: THREE.Mesh;
  private keyboardVisible = true;

  setTheme(theme: VizTheme): void { this.theme = theme; this.applyTheme(); }
  /** Optional look: overall light level (0.6 .. 1.6) and glossy key lacquer. Purely visual, same in preview and export. */
  private look = { light: 1, glossy: false };
  setLook(l: Partial<{ light: number; glossy: boolean }>): void { this.look = { light: Math.min(1.6, Math.max(0.6, Number(l.light) || 1)), glossy: !!l.glossy }; this.applyTheme(); }
  private applyTheme(): void {
    const t = this.theme;
    // gradient background as a tiny texture: part of the scene, so frames are self-contained
    this.bgTexture?.dispose();
    const c = document.createElement('canvas'); c.width = 2; c.height = 256;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, t.bgTop); grad.addColorStop(1, t.bgBottom);
    g.fillStyle = grad; g.fillRect(0, 0, 2, 256);
    this.bgTexture = new THREE.CanvasTexture(c);
    this.bgTexture.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = this.bgTexture;
    this.floorMat.color.set(t.floor);
    this.baseMat.color.set(t.blackKey);
    (this.laneLines.material as THREE.LineBasicMaterial).color.set(t.lane);
    (this.tailMesh.material as THREE.MeshBasicMaterial).color.set(t.sustain);
    this.applyLook();
  }
  /** Lights, fog, shine, shadow and glow strength of the theme. At Reduced quality the extra fill light and the specular shine are skipped (weak graphics cards). */
  private applyLook(): void {
    const L: SceneLook = { ...DEFAULT_LOOK, ...(this.theme.look ?? {}) };
    const reduced = this.quality === 'reduced';
    const k = this.look?.light ?? 1;
    this.ambLight.color.set(L.ambientColor); this.ambLight.intensity = L.ambientIntensity * k;
    this.dirLight.color.set(L.keyColor); this.dirLight.intensity = L.keyIntensity * k;
    this.fillLight.color.set(L.fillColor); this.fillLight.intensity = reduced ? 0 : L.fillIntensity * k;
    this.scene.fog = L.fogFar > 0 ? new THREE.Fog(L.fogColor, L.fogNear, L.fogFar) : null;
    for (const m of [...this.keyMats, this.baseMat, this.noteMesh.material as THREE.MeshPhongMaterial]) { m.specular.set(reduced ? '#000000' : L.specular); m.shininess = L.shininess; m.needsUpdate = true; }
    if (this.look?.glossy && !reduced) for (const m of [...this.keyMats, this.baseMat]) { m.specular.set('#5a5a5a'); m.shininess = 90; } // lacquered keys: a tighter, brighter highlight
    if (this.shadowPlane) (this.shadowPlane.material as THREE.ShadowMaterial).opacity = L.shadowOpacity;
    this.shadowOpacity = L.shadowOpacity;
    (this.tailMesh.material as THREE.MeshBasicMaterial).opacity = L.tailOpacity;
  }
  private shadowOpacity = DEFAULT_LOOK.shadowOpacity;

  setSettings(s: VizSettings): void { this.settings = s; }

  /** Shadow quality: off (default, unchanged look), low (1024 map) or high (2048 map). */
  setShadows(q: ShadowQuality): void {
    this.shadowQuality = q;
    const on = q !== 'off';
    this.renderer.shadowMap.enabled = on;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.dirLight.castShadow = on;
    if (on) {
      const sh = this.dirLight.shadow, size = q === 'high' ? 2048 : 1024;
      if (sh.mapSize.x !== size) { sh.map?.dispose(); sh.map = null; sh.mapSize.set(size, size); }
      Object.assign(sh.camera, { left: -32, right: 32, top: 24, bottom: -40, near: 1, far: 70 });
      sh.camera.updateProjectionMatrix(); sh.bias = -0.0005;
      this.dirLight.target.position.set(0, 0, -8); this.dirLight.target.updateMatrixWorld();
      if (!this.shadowPlane) {
        const mat = this.track(new THREE.ShadowMaterial({ opacity: this.shadowOpacity }));
        const plane = new THREE.Mesh(this.track(new THREE.PlaneGeometry(KEYBOARD_WIDTH + 2, FALL_LENGTH + 8)), mat);
        plane.rotation.x = -Math.PI / 2; plane.position.set(0, 0.004, -(FALL_LENGTH + 8) / 2 + 3); plane.receiveShadow = true;
        this.scene.add(plane); this.shadowPlane = plane;
      }
    }
    if (this.shadowPlane) this.shadowPlane.visible = on;
    for (const m of this.keyMeshes) { m.castShadow = on; m.receiveShadow = on; }
    this.baseMesh.castShadow = on; this.baseMesh.receiveShadow = on;
    this.noteMesh.castShadow = on; this.tailMesh.castShadow = false;
    for (const mat of [...this.keyMats, this.baseMat, this.noteMesh.material as THREE.Material]) mat.needsUpdate = true;
    this.handsRenderer?.setShadows(on);
  }
  get shadows(): ShadowQuality { return this.shadowQuality; }

  /** Slow camera drift as a pure function of time (same in live preview and export). */
  setCameraMotion(m: CameraMotion): void { this.motion = m; if (m === 'none') this.applyCamera(); }
  /** Show or hide the piano (keys, fallboard). Purely visual. */
  setKeyboardVisible(v: boolean): void { this.keyboardVisible = v; for (const m of this.keyMeshes) m.visible = v; this.baseMesh.visible = v; }
  setScene(p: PreparedScene): void { this.prepared = p; this.handsTimeline = null; }

  // ---- hands: built only when switched on, released when switched off
  private handsCfg: HandsConfig = DEFAULT_HANDS;
  private handsRenderer: HandsRenderer | null = null;
  private handsTimeline: HandsTimeline | null = null;
  private handsKey = '';
  /** Turns the 3D hands on or off and applies their look. The movement comes from the notes (see hands/motion.ts), identically for live preview and export. */
  setHands(raw: HandsConfig): void {
    const cfg = normalizeHands(raw);
    const rebuild = cfg.splitPitch !== this.handsCfg.splitPitch;
    const toggled = cfg.enabled !== this.handsCfg.enabled;
    this.handsCfg = cfg;
    if (toggled) this.applyCamera();
    if (rebuild) this.handsTimeline = null;
    if (!cfg.enabled) { this.handsRenderer?.dispose(); this.handsRenderer = null; return; }
    if (!this.handsRenderer) { this.handsRenderer = new HandsRenderer(this.scene, this.quality, cfg); this.handsRenderer.setShadows(this.shadowQuality !== 'off'); }
    else this.handsRenderer.applyConfig(cfg);
  }
  get hands(): HandsConfig { return this.handsCfg; }
  private drawHands(tt: number): void {
    const hr = this.handsRenderer; if (!hr) return;
    if (!this.handsTimeline) this.handsTimeline = buildHandsTimeline(assignFingering(this.prepared, { splitPitch: this.handsCfg.splitPitch }));
    const tl = this.handsTimeline, sc = this.handsCfg.scale;
    hr.update(handPoseAt(tl, 'left', tt, sc), handPoseAt(tl, 'right', tt, sc), sc);
  }
  setCamera(preset: CameraPreset, fov?: number): void { this.preset = preset; this.fovOverride = fov; this.applyCamera(); }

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
  /** Fine camera height / distance on top of the chosen angle (purely visual; the same in preview and export). */
  setCameraAdjust(a: Partial<CameraAdjust>): void { this.adjust = clampAdjust(a); this.applyCamera(); }
  private applyCamera(): void {
    const info = CAMERA_PRESETS.find(p => p.id === this.preset) ?? CAMERA_PRESETS[0]!;
    const cam = this.camera;
    cam.fov = this.fovOverride ?? info.fov;
    const css = this.renderer.getSize(new THREE.Vector2());
    cam.aspect = this.scoreShown ? css.x / Math.max(1, css.y * (1 - this.scoreLayout.split)) : css.x / Math.max(1, css.y);
    const pose = cameraPose(this.preset, cam.fov, cam.aspect, this.handsCfg.enabled, this.adjust);
    cam.position.copy(pose.position);
    this.basePos.copy(pose.position); this.camTarget.copy(pose.target);
    const target = pose.target;
    cam.up.set(0, this.preset === 'top' ? 0 : 1, this.preset === 'top' ? -1 : 0);
    cam.lookAt(target);
    cam.updateProjectionMatrix();
  }

  /** Draw the scene for time `t` seconds. With `fps`, t is snapped to its frame time. */
  renderAt(t: number, opts: { fps?: number } = {}): ViewStats {
    if (this.disposed) return this.stats;
    const tt = opts.fps ? Math.round(t * opts.fps) / opts.fps : t;
    const s = this.settings;
    const t_ = this.theme;
    const speed = FALL_LENGTH / s.lookaheadSec;
    if (this.motion === 'gentle') this.applyMotion(tt);

    // keys
    const depths = keyDepths(this.prepared, tt);
    for (let i = 0; i < KEY_COUNT; i++) {
      const pitch = LOW_PITCH + i;
      const d = depths.get(pitch) ?? 0;
      const black = isBlackKey(pitch);
      const m = this.keyMeshes[i]!;
      m.position.y = this.keyBaseY[i]! - d * (black ? 0.14 : 0.16);
      m.rotation.x = d * 0.035;
      this.keyMats[i]!.color.set(mixHex(black ? t_.blackKey : t_.whiteKey, t_.keyPressed, d * 0.85));
    }

    // notes
    const vis = visibleNotes(this.prepared, tt, s);
    const cap = this.noteMesh.instanceMatrix.count;
    let n = 0, tails = 0;
    for (const v of vis) {
      if (n >= cap) break;
      const kg = keyGeometry(v.pitch);
      const w = kg.width * noteWidthFor(v.velocity, s) * layerScale(v.layer) * (kg.black ? 0.9 : 1);
      const x = kg.centerX - KEYBOARD_WIDTH / 2;
      const intensity = velocityIntensity(v.velocity);
      // written part
      const nearW = v.near, farW = Math.max(v.near, v.writtenFar);
      const lenW = (farW - nearW) * speed;
      if (lenW > 0.001) {
        this.dummy.position.set(x, 0.2 + v.layer * 0.02, -(nearW + farW) / 2 * speed);
        this.dummy.scale.set(w, 0.36, lenW);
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
        this.dummy.position.set(x, 0.12, -(near + far) / 2 * speed);
        this.dummy.scale.set(w * 0.92, 0.22, (far - near) * speed);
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
    this.stats = { visibleNotes: vis.length, truncated: vis.length > cap, drawCalls: info.calls, triangles: info.triangles };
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
    const k = keyGeometry(pitch);
    const v = new THREE.Vector3(k.centerX - KEYBOARD_WIDTH / 2, k.black ? 0.31 : 0.0, k.black ? BLACK_LEN * 0.35 : WHITE_LEN * 0.8);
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
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.noteMesh.dispose();
    this.tailMesh.dispose();
    this.bgTexture?.dispose();
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

/**
 * Camera position and aim for an angle (pure, testable). Every angle except the close-up pulls back until all 88 keys fit the width;
 * the close-up deliberately frames the hands. Height scales the elevation above the aim point, distance scales the whole offset.
 */
export function cameraPose(preset: CameraPreset, fovDeg: number, aspect: number, handsOn: boolean, adj: CameraAdjust = DEFAULT_CAMERA_ADJUST): { position: THREE.Vector3; target: THREE.Vector3 } {
  let pos: THREE.Vector3, target: THREE.Vector3;
  switch (preset) {
    case 'angled': pos = new THREE.Vector3(-18, 22, 16); target = new THREE.Vector3(0, 0, -8); break;
    case 'top': pos = new THREE.Vector3(0, 40, 4); target = new THREE.Vector3(0, 0, -9); break;
    case 'low': pos = new THREE.Vector3(0, 4.5, 14); target = new THREE.Vector3(0, 1.5, -12); break;
    case 'closeup': pos = new THREE.Vector3(0, 15, 20); target = new THREE.Vector3(0, 0, 0); break; // about three octaves across
    case 'wide': pos = new THREE.Vector3(0, 16, 34); target = new THREE.Vector3(0, 0, -12); break;
    case 'scorekeys': pos = new THREE.Vector3(0, 13, 17); target = new THREE.Vector3(0, 0, -6); break;
    default: pos = new THREE.Vector3(0, 24, 16); target = new THREE.Vector3(0, 0, -9);
  }
  // with the hands shown the whole picture moves toward the player a little, so the wrists stay in frame
  if (handsOn) { pos.z += 4; target.z += 4; }
  const a = clampAdjust(adj);
  const dir = pos.clone().sub(target);
  dir.y *= a.height;
  if (preset !== 'closeup') {
    // pull back so the full 88-key width is always visible (perspective and aspect aware)
    const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2) * aspect);
    const needed = (KEYBOARD_WIDTH * 0.62) / Math.tan(hfov / 2);
    if (dir.length() < needed) dir.setLength(needed);
  }
  dir.multiplyScalar(a.distance);
  return { position: target.clone().add(dir), target };
}
