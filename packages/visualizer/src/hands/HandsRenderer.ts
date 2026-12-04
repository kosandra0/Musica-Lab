import * as THREE from 'three';
import { FINGER_RADIUS, PALM, type FingerNo, type Vec3 } from './kinematics';
import type { HandPose } from './motion';
import { resolveHandMaterial, type HandsConfig } from './config';
import type { HandPreset } from './presets';

/**
 * Draws two hands from poses. The poses come from motion.ts (a pure function of time), so this class holds no animation state:
 * every call to `update` sets every transform from scratch, which is what makes live playback and frame-by-frame video identical.
 * The model is built from tapered bones and joint spheres (no external model files, so no licences to carry): a palm, a wrist and forearm,
 * and five fingers with three bones, three joints, a fingertip and a nail each.
 */
type Quality = 'reduced' | 'balanced' | 'quality';
const UP = new THREE.Vector3(0, 1, 0);

interface FingerMeshes { bones: THREE.Mesh[]; joints: THREE.Mesh[]; tip: THREE.Mesh; nail: THREE.Mesh }
interface HandMeshes { root: THREE.Group; palm: THREE.Mesh; knuckles: THREE.Mesh[]; thenar: THREE.Mesh; wrist: THREE.Mesh; forearm: THREE.Mesh; fingers: FingerMeshes[] }

type RimShader = { uniforms: { rimColor: { value: THREE.Color }; rimStrength: { value: number } } };

export class HandsRenderer {
  private material!: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial;
  private nailMaterial!: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial;
  private shader: RimShader | null = null;
  private rim = { color: '#000000', strength: 0 };
  private geos: THREE.BufferGeometry[] = [];
  private hands: Record<'left' | 'right', HandMeshes>;
  private tmpA = new THREE.Vector3(); private tmpB = new THREE.Vector3(); private tmpQ = new THREE.Quaternion(); private tmpD = new THREE.Vector3(); private tmpF = new THREE.Vector3(); private tmpR = new THREE.Vector3();
  private shadows = false;
  private disposed = false;
  readonly group = new THREE.Group();

  constructor(private readonly parent: THREE.Object3D, private readonly quality: Quality, cfg: HandsConfig) {
    const seg = quality === 'reduced' ? 7 : quality === 'balanced' ? 12 : 18, rings = quality === 'reduced' ? 5 : quality === 'balanced' ? 8 : 12;
    this.boneGeo = this.track(new THREE.CylinderGeometry(0.88, 1, 1, seg, 1));
    this.ballGeo = this.track(new THREE.SphereGeometry(1, seg, rings));
    this.material = this.makeMaterial(resolveHandMaterial(cfg));
    this.nailMaterial = this.quality === 'reduced' ? new THREE.MeshPhongMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, shininess: 80 }) : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, transparent: true, opacity: 0.3 });
    this.hands = { left: this.buildHand(), right: this.buildHand() };
    this.group.add(this.hands.left.root, this.hands.right.root);
    this.group.renderOrder = 5;
    parent.add(this.group);
    this.applyConfig(cfg);
  }
  private boneGeo: THREE.CylinderGeometry; private ballGeo: THREE.SphereGeometry;
  private track<T extends THREE.BufferGeometry>(g: T): T { this.geos.push(g); return g; }

  private mesh(geo: THREE.BufferGeometry, mat: THREE.Material = this.material): THREE.Mesh { const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.castShadow = this.shadows; return m; }

  private buildHand(): HandMeshes {
    const root = new THREE.Group();
    const palm = this.mesh(this.ballGeo), thenar = this.mesh(this.ballGeo), wrist = this.mesh(this.ballGeo), forearm = this.mesh(this.boneGeo);
    const knuckles = [0, 1, 2, 3].map(() => this.mesh(this.ballGeo));
    root.add(palm, thenar, wrist, forearm, ...knuckles);
    const fingers: FingerMeshes[] = ([1, 2, 3, 4, 5] as FingerNo[]).map(() => {
      const bones = [0, 1, 2].map(() => this.mesh(this.boneGeo)), joints = [0, 1, 2].map(() => this.mesh(this.ballGeo)), tip = this.mesh(this.ballGeo), nail = this.mesh(this.ballGeo, this.nailMaterial);
      root.add(...bones, ...joints, tip, nail);
      return { bones, joints, tip, nail };
    });
    return { root, palm, knuckles, thenar, wrist, forearm, fingers };
  }

  private makeMaterial(p: HandPreset): THREE.MeshStandardMaterial | THREE.MeshPhongMaterial {
    const common = { color: new THREE.Color(p.color), transparent: p.opacity < 1, opacity: p.opacity, wireframe: p.wireframe, depthWrite: p.opacity >= 1 || p.wireframe };
    const mat = this.quality === 'reduced'
      ? new THREE.MeshPhongMaterial({ ...common, shininess: Math.max(4, (1 - p.roughness) * 90), specular: new THREE.Color(p.metalness > 0.3 ? p.color : '#222222'), emissive: new THREE.Color(p.emissive) })
      : new THREE.MeshStandardMaterial({ ...common, roughness: p.roughness, metalness: p.metalness, emissive: new THREE.Color(p.emissive) });
    mat.emissiveIntensity = p.emissiveIntensity;
    if (this.quality !== 'reduced') {
      // a soft edge glow (fresnel rim) added to the lit colour: gives glass its bright edges and the cinematic hands their rim light
      mat.onBeforeCompile = sh => {
        sh.uniforms.rimColor = { value: new THREE.Color(this.rim.color) }; sh.uniforms.rimStrength = { value: this.rim.strength };
        sh.fragmentShader = 'uniform vec3 rimColor; uniform float rimStrength;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', 'float rimF = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 2.4);\noutgoingLight += rimColor * rimF * rimStrength;\n#include <opaque_fragment>');
        this.shader = sh as unknown as RimShader;
      };
    }
    return mat;
  }

  /** Applies preset, overrides and visibility. Cheap: only material values change (the shader is compiled once). */
  applyConfig(cfg: HandsConfig): void {
    const p = resolveHandMaterial(cfg), m = this.material;
    m.color.set(p.color); m.opacity = p.opacity; m.transparent = p.opacity < 1; m.wireframe = p.wireframe; m.depthWrite = p.opacity >= 1 || p.wireframe;
    m.emissive.set(p.emissive); m.emissiveIntensity = p.emissiveIntensity;
    if (m instanceof THREE.MeshStandardMaterial) { m.roughness = p.roughness; m.metalness = p.metalness; }
    else { m.shininess = Math.max(4, (1 - p.roughness) * 90); }
    this.rim = { color: p.rimColor, strength: p.rimStrength };
    if (this.shader) { this.shader.uniforms.rimColor.value.set(p.rimColor); this.shader.uniforms.rimStrength.value = p.rimStrength; }
    this.nailMaterial.visible = !p.wireframe;
    m.needsUpdate = true;
  }
  setShadows(on: boolean): void { this.shadows = on; for (const h of Object.values(this.hands)) h.root.traverse(o => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = on; }); }

  private bone(mesh: THREE.Mesh, a: Vec3, b: Vec3, r: number, taper = 1): void {
    this.tmpA.set(a.x, a.y, a.z); this.tmpB.set(b.x, b.y, b.z);
    this.tmpD.subVectors(this.tmpB, this.tmpA); const len = this.tmpD.length();
    mesh.position.addVectors(this.tmpA, this.tmpB).multiplyScalar(0.5);
    mesh.scale.set(r * taper, Math.max(1e-4, len), r * taper);
    if (len > 1e-6) { this.tmpD.multiplyScalar(1 / len); mesh.quaternion.setFromUnitVectors(UP, this.tmpD); }
  }
  private ball(mesh: THREE.Mesh, p: Vec3, rx: number, ry = rx, rz = rx): void { mesh.position.set(p.x, p.y, p.z); mesh.scale.set(rx, ry, rz); mesh.quaternion.identity(); }

  /** Sets every transform of one hand from its pose. */
  private poseHand(h: HandMeshes, pose: HandPose, scale: number): void {
    h.root.visible = pose.shown;
    if (!pose.shown) return;
    const { wrist, yaw, side } = pose.frame, s = side === 'right' ? 1 : -1, sc = scale;
    const F = this.tmpF.set(Math.sin(yaw), 0, -Math.cos(yaw)), R = this.tmpR.set(Math.cos(yaw), 0, Math.sin(yaw)); // reused: no allocation per frame
    const at = (lx: number, fwd: number, y: number): Vec3 => ({ x: wrist.x + R.x * lx * s * sc + F.x * fwd * sc, y: wrist.y + y * sc, z: wrist.z + R.z * lx * s * sc + F.z * fwd * sc });
    // palm: a flattened ellipsoid between the wrist and the knuckle row, thicker on the thumb side
    const pc = at(0, PALM.length * 0.5, 0.2);
    this.ball(h.palm, pc, PALM.width * 0.5 * sc, PALM.thickness * 0.5 * sc, PALM.length * 0.52 * sc); h.palm.rotation.set(0, -yaw, 0);
    const tc = at(-1.0, 1.7, 0.0); this.ball(h.thenar, tc, 0.95 * sc, 0.55 * sc, 1.35 * sc); h.thenar.rotation.set(0, -yaw, 0);
    this.ball(h.wrist, at(0, 0.1, 0.0), PALM.wristWidth * 0.5 * sc, 0.62 * sc, 0.85 * sc); h.wrist.rotation.set(0, -yaw, 0);
    this.bone(h.forearm, { x: wrist.x, y: wrist.y, z: wrist.z }, pose.forearmEnd, 1.0 * sc, 1.28);
    [2, 3, 4, 5].forEach((f, i) => { const m = pose.fingers[f - 1]!.solution.joints[0]; this.ball(h.knuckles[i]!, m, FINGER_RADIUS[f as FingerNo] * 1.02 * sc); });
    pose.fingers.forEach((fp, i) => {
      const fm = h.fingers[i]!, j = fp.solution.joints, r = FINGER_RADIUS[fp.finger] * sc;
      const radii = [r, r * 0.92, r * 0.84];
      for (let b = 0; b < 3; b++) {
        this.bone(fm.bones[b]!, j[b]!, j[b + 1]!, radii[b]!, 1);
        if (b > 0) this.ball(fm.joints[b]!, j[b]!, radii[b - 1]! * 1.0);
      }
      this.ball(fm.joints[0]!, j[0]!, fp.finger === 1 ? r * 1.05 : 0.001);   // the thumb's base joint is visible; the fingers' knuckles are drawn with the palm
      this.ball(fm.tip, j[3]!, r * 0.84);
      // nail: a flat plate on the upper side of the last bone near the tip
      const a = j[2]!, b = j[3]!, k = 0.56;
      const nailPos: Vec3 = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k + r * 0.62, z: a.z + (b.z - a.z) * k };
      this.bone(fm.nail, { x: nailPos.x, y: nailPos.y, z: nailPos.z }, { x: nailPos.x + (b.x - a.x) * 0.5, y: nailPos.y + (b.y - a.y) * 0.5, z: nailPos.z + (b.z - a.z) * 0.5 }, r * 0.42, 1);
      fm.nail.scale.y = Math.max(1e-4, fm.nail.scale.y); // length along the bone
    });
  }

  /** Draws both hands for the poses (pure: no state kept between calls). */
  update(left: HandPose, right: HandPose, scale: number): void {
    if (this.disposed) return;
    this.poseHand(this.hands.left, left, scale); this.poseHand(this.hands.right, right, scale);
  }
  setVisible(v: boolean): void { this.group.visible = v; }

  dispose(): void {
    if (this.disposed) return; this.disposed = true;
    this.parent.remove(this.group);
    for (const g of this.geos) g.dispose();
    this.material.dispose(); this.nailMaterial.dispose();
  }
}
