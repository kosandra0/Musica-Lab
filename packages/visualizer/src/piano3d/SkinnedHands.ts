import * as THREE from 'three';
import type { HandPose } from '../hands/motion';
import type { FingerNo } from '../hands/kinematics';
import { resolveHandMaterial, type HandsConfig } from '../hands/config';
import type { HandModels, RigBone } from './assets';

/**
 * The Blender hands (smooth skinned meshes with nails, forearm and sleeve) driven by the same poses as before: motion.ts gives the wrist,
 * the hand's direction and the four joint points of every finger for a time t (a pure function), and this class turns them into bone
 * transforms. Nothing is remembered between frames, so live preview, seeking and frame-by-frame video give identical hands.
 *
 * Each bone is placed so that it starts at its joint and points at the next joint, keeping its rest-pose twist (fingers bend around the
 * hand's sideways axis, the thumb around the hand's up axis). The mesh deforms smoothly with the skin weights made in Blender.
 */
const FINGER_NAME: Record<FingerNo, string> = { 1: 'thumb', 2: 'index', 3: 'middle', 4: 'ring', 5: 'pinky' };
const FOREARM_LEN = 8; // rest length of the forearm bone (build_piano_assets.py)

interface BoneInfo { bone: THREE.Bone; restRot: THREE.Quaternion; restFrame: THREE.Matrix4; ref: 'right' | 'up'; parentKey: string | null; world: THREE.Matrix4 }
interface Hand { root: THREE.Object3D; s: 1 | -1; bones: Map<string, BoneInfo>; meshes: THREE.SkinnedMesh[]; sleeves: THREE.SkinnedMesh[] }

const v = (a: [number, number, number]) => new THREE.Vector3(a[0], a[1], a[2]);

function frameFrom(y: THREE.Vector3, refVec: THREE.Vector3, ref: 'right' | 'up', out: THREE.Matrix4): THREE.Matrix4 {
  const Y = y.clone().normalize();
  if (ref === 'right') {
    const X = refVec.clone().addScaledVector(Y, -refVec.dot(Y)).normalize();
    const Z = new THREE.Vector3().crossVectors(X, Y);
    return out.makeBasis(X, Y, Z);
  }
  const Z = refVec.clone().addScaledVector(Y, -refVec.dot(Y)).normalize();
  const X = new THREE.Vector3().crossVectors(Y, Z);
  return out.makeBasis(X, Y, Z);
}

export class SkinnedHands {
  readonly group = new THREE.Group();
  private hands: Record<'left' | 'right', Hand>;
  private skin: THREE.MeshPhysicalMaterial;
  private nail: THREE.MeshPhysicalMaterial;
  private sleeve: THREE.MeshStandardMaterial;
  private shader: { uniforms: { rimColor: { value: THREE.Color }; rimStrength: { value: number } } } | null = null;
  private rim = { color: '#000000', strength: 0 };
  private disposed = false;
  // scratch objects: nothing is allocated per frame
  private W = new THREE.Matrix4(); private P = new THREE.Matrix4(); private L = new THREE.Matrix4(); private Ft = new THREE.Matrix4(); private Q = new THREE.Matrix4();
  private q = new THREE.Quaternion(); private qy = new THREE.Quaternion(); private pos = new THREE.Vector3(); private scl = new THREE.Vector3();
  private a = new THREE.Vector3(); private b = new THREE.Vector3(); private d = new THREE.Vector3(); private R = new THREE.Vector3(); private UP = new THREE.Vector3(0, 1, 0);
  private c = new THREE.Vector3(); private e = new THREE.Vector3();

  constructor(private readonly parent: THREE.Object3D, models: HandModels, cfg: HandsConfig, private readonly quality: 'reduced' | 'balanced' | 'quality' | 'ultra') {
    this.skin = new THREE.MeshPhysicalMaterial({ color: 0xe1b999, roughness: 0.55, metalness: 0, sheen: quality === 'reduced' ? 0 : 0.35, sheenRoughness: 0.6, sheenColor: new THREE.Color('#ffc2a8'), clearcoat: quality === 'reduced' ? 0 : 0.06, clearcoatRoughness: 0.6 });
    this.nail = new THREE.MeshPhysicalMaterial({ color: 0xf0d6cc, roughness: 0.22, clearcoat: 0.8, clearcoatRoughness: 0.15 });
    this.sleeve = new THREE.MeshStandardMaterial({ color: 0x111216, roughness: 0.85 });
    if (quality !== 'reduced') {
      // soft warm rim: light scattering through the skin edges (cheap stand-in for subsurface scattering)
      this.skin.onBeforeCompile = sh => {
        sh.uniforms.rimColor = { value: new THREE.Color(this.rim.color) }; sh.uniforms.rimStrength = { value: this.rim.strength };
        sh.fragmentShader = 'uniform vec3 rimColor; uniform float rimStrength;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', 'float rimF = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 2.2);\noutgoingLight += rimColor * rimF * rimStrength;\n#include <opaque_fragment>');
        this.shader = sh as unknown as SkinnedHands['shader'];
      };
    }
    this.hands = { left: this.setup(models.left, models.rig.L, -1), right: this.setup(models.right, models.rig.R, 1) };
    this.group.add(this.hands.left.root, this.hands.right.root);
    parent.add(this.group);
    this.applyConfig(cfg);
  }

  private setup(root: THREE.Object3D, rig: RigBone[], s: 1 | -1): Hand {
    root.updateMatrixWorld(true);
    const meshes: THREE.SkinnedMesh[] = [], sleeves: THREE.SkinnedMesh[] = [];
    root.traverse(o => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      m.frustumCulled = false;
      const old = m.material as THREE.Material;
      const isSleeve = /Sleeve/i.test(m.name) || /Sleeve/i.test(old.name);
      m.material = isSleeve ? this.sleeve : /Nail/i.test(old.name) ? this.nail : this.skin;
      old.dispose();
      (isSleeve ? sleeves : meshes).push(m);
    });
    const bones = new Map<string, BoneInfo>();
    for (const rb of rig) {
      const bone = root.getObjectByName(rb.name) as THREE.Bone | undefined;
      if (!bone) throw new Error(`hand model is missing bone ${rb.name}`);
      const ref: 'right' | 'up' = rb.name.startsWith('thumb') ? 'up' : 'right';
      const restDir = v(rb.tail).sub(v(rb.head));
      const restFrame = frameFrom(restDir, ref === 'right' ? new THREE.Vector3(s, 0, 0) : new THREE.Vector3(0, 1, 0), ref, new THREE.Matrix4());
      const restRot = new THREE.Quaternion(); bone.matrixWorld.decompose(new THREE.Vector3(), restRot, new THREE.Vector3());
      bones.set(rb.name.replace(/_[LR]$/, ''), { bone, restRot, restFrame, ref, parentKey: rb.parent ? rb.parent.replace(/_[LR]$/, '') : null, world: new THREE.Matrix4() });
    }
    return { root, s, bones, meshes, sleeves };
  }

  /** Material from the hand preset (colour, roughness, rim light, opacity) plus skin tone and sleeve. */
  applyConfig(cfg: HandsConfig): void {
    const p = resolveHandMaterial(cfg), m = this.skin;
    m.color.set(p.color); m.roughness = p.roughness; m.metalness = p.metalness; m.opacity = p.opacity; m.transparent = p.opacity < 1; m.depthWrite = p.opacity >= 1;
    m.emissive.set(p.emissive); m.emissiveIntensity = p.emissiveIntensity; m.wireframe = p.wireframe; this.nail.wireframe = p.wireframe;
    this.nail.opacity = p.opacity; this.nail.transparent = p.opacity < 1;
    this.rim = { color: p.rimColor, strength: p.rimStrength * 0.8 };
    if (this.shader) { this.shader.uniforms.rimColor.value.set(p.rimColor); this.shader.uniforms.rimStrength.value = this.rim.strength; }
    const sleeve = cfg.sleeve ?? 'dark';
    this.sleeve.color.set(sleeve === 'light' ? '#d9d6cf' : sleeve === 'custom' ? (cfg.sleeveColor ?? '#22252c') : '#121317');
    for (const h of Object.values(this.hands)) for (const sl of h.sleeves) sl.visible = sleeve !== 'none';
    m.needsUpdate = true;
  }
  setShadows(on: boolean): void { for (const h of Object.values(this.hands)) for (const m of [...h.meshes, ...h.sleeves]) { m.castShadow = on; m.receiveShadow = on; } }

  /** World matrix for a bone that starts at `head` and points at `tail` (or, for the hand, keeps its rest direction turned by yaw). */
  private place(h: Hand, key: string, head: THREE.Vector3, tail: THREE.Vector3 | null, yaw: number, scale: number): void {
    const info = h.bones.get(key); if (!info) return;
    if (tail) {
      this.d.subVectors(tail, head);
      if (this.d.lengthSq() < 1e-10) return;
      frameFrom(this.d, info.ref === 'right' ? this.R.set(Math.cos(yaw) * h.s, 0, Math.sin(yaw) * h.s) : this.UP, info.ref, this.Ft);
      this.Q.multiplyMatrices(this.Ft, this.P.copy(info.restFrame).transpose()); // rotation from the rest frame to the target frame
      this.q.setFromRotationMatrix(this.Q);
    } else {
      this.q.setFromAxisAngle(this.UP, -yaw);
    }
    this.qy.multiplyQuaternions(this.q, info.restRot);
    const W = info.world.compose(head, this.qy, this.scl.set(scale, scale, scale));
    // local = parent world ^-1 x world (parents are always placed before their children)
    const pw = info.parentKey ? h.bones.get(info.parentKey)!.world : info.bone.parent!.matrixWorld;
    this.L.copy(pw).invert().multiply(W);
    this.L.decompose(info.bone.position, info.bone.quaternion, info.bone.scale);
  }

  private poseHand(h: Hand, pose: HandPose, scale: number): void {
    h.root.visible = pose.shown;
    if (!pose.shown) return;
    const { wrist, yaw } = pose.frame;
    this.b.set(wrist.x, wrist.y, wrist.z);
    this.d.set(pose.forearmEnd.x - wrist.x, pose.forearmEnd.y - wrist.y, pose.forearmEnd.z - wrist.z).normalize();
    this.a.copy(this.b).addScaledVector(this.d, FOREARM_LEN * scale);
    this.place(h, 'forearm', this.a, this.b, yaw, scale);
    this.place(h, 'hand', this.b, null, yaw, scale);
    for (const fp of pose.fingers) {
      const j = fp.solution.joints, name = FINGER_NAME[fp.finger];
      for (let k = 0; k < 3; k++) this.place(h, `${name}_${k + 1}`, this.c.set(j[k]!.x, j[k]!.y, j[k]!.z), this.e.set(j[k + 1]!.x, j[k + 1]!.y, j[k + 1]!.z), yaw, scale);
    }
    h.root.updateMatrixWorld(true);
  }

  update(left: HandPose, right: HandPose, scale: number): void {
    if (this.disposed) return;
    this.poseHand(this.hands.left, left, scale);
    this.poseHand(this.hands.right, right, scale);
  }
  setVisible(on: boolean): void { this.group.visible = on; }

  dispose(): void {
    if (this.disposed) return; this.disposed = true;
    this.parent.remove(this.group);
    for (const h of Object.values(this.hands)) for (const m of [...h.meshes, ...h.sleeves]) { m.geometry.dispose(); m.skeleton.dispose(); }
    this.skin.dispose(); this.nail.dispose(); this.sleeve.dispose();
  }
}
