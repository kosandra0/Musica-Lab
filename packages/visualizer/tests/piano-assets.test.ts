import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MusicalTimeline, type NoteEvent } from '@musica-lab/core';
import { DEFAULT_HANDS, DEFAULT_SETTINGS, assignFingering, buildHandsTimeline, handPoseAt, keyGeomAny, loadHandModels, loadPianoKit, prepareScene, setPianoAssetFetcher } from '../src';
import { SkinnedHands } from '../src/piano3d/SkinnedHands';

/** The real Blender exports (apps/web/public/models/piano), read from disk through the app's own loader. */
const DIR = resolve(__dirname, '../../../apps/web/public/models/piano');
setPianoAssetFetcher(async f => { const b = readFileSync(resolve(DIR, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; });

const FINGER = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;
const tl = new MusicalTimeline(480, [{ tick: 0, uspq: 500000 }]);
const N = (id: string, pitch: number, startTick: number, durationTicks = 400): NoteEvent => ({ id, channel: 0, pitch, velocity: 90, releaseVelocity: 0, startTick, durationTicks });

describe('Blender piano assets', () => {
  it('the kit has every key variant, the case and the note bars, with real piano proportions', async () => {
    const kit = await loadPianoKit();
    expect(kit.keys.has('KeyB')).toBe(true);
    for (const pc of [0, 2, 4, 5, 7, 9, 11]) expect([...kit.keys.keys()].some(k => k.startsWith(`KeyW_${pc}_`))).toBe(true);
    for (const n of ['Case_Keybed', 'Case_KeySlip', 'Case_Fallboard', 'Case_Felt', 'Case_CheekL', 'Case_CheekR']) expect(kit.parts.has(n)).toBe(true);
    for (const n of ['Note_Bar_Sharp', 'Note_Bar', 'Note_Bar_Round']) expect(kit.bars.has(n)).toBe(true);
    const size = (g: THREE.BufferGeometry) => { g.computeBoundingBox(); return g.boundingBox!.getSize(new THREE.Vector3()); };
    const w = size(kit.keys.get('KeyW_0_01')!), b = size(kit.keys.get('KeyB')!);
    expect(w.x).toBeGreaterThan(0.9); expect(w.x).toBeLessThan(1.0);        // white key width (1 unit = one white key, with a gap)
    expect(w.z).toBeCloseTo(5.6, 1);                                         // white key length
    expect(b.z).toBeCloseTo(3.5, 1); expect(b.x).toBeLessThan(0.65);         // black key shorter and narrower
    kit.keys.get('KeyB')!.computeBoundingBox(); expect(kit.keys.get('KeyB')!.boundingBox!.max.y).toBeGreaterThan(0.2); // stands above the white keys
    const bar = size(kit.bars.get('Note_Bar')!); expect(bar.x).toBeCloseTo(1, 1); expect(bar.y).toBeCloseTo(1, 1); expect(bar.z).toBeCloseTo(1, 1);
    kit.dispose();
  });

  it('each hand is a skinned mesh with nails, a sleeve and the 17-bone rig named in hands_rig.json', async () => {
    const m = await loadHandModels();
    for (const [side, root] of [['L', m.left], ['R', m.right]] as const) {
      const skinned: THREE.SkinnedMesh[] = []; root.traverse(o => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned.push(o as THREE.SkinnedMesh); });
      expect(skinned.length).toBeGreaterThanOrEqual(2);                      // body (skin + nail primitives) and sleeve
      const names = skinned[0]!.skeleton.bones.map(b => b.name).sort();
      expect(names).toEqual(m.rig[side].map(b => b.name).sort());
      expect(names.length).toBe(17);
      const mats = new Set<string>(); for (const s of skinned) for (const mt of ([] as THREE.Material[]).concat(s.material)) mats.add(mt.name);
      expect([...mats]).toEqual(expect.arrayContaining(['Skin', 'Nail', 'Sleeve']));
      const tris = skinned.reduce((a, s) => a + (s.geometry.index ? s.geometry.index.count / 3 : 0), 0);
      expect(tris).toBeGreaterThan(10000); expect(tris).toBeLessThan(40000);
    }
  });

  it('posed from real notes, every bone lands on its joint and the skinned fingertips follow the fingers onto the keys', async () => {
    const models = await loadHandModels();
    // rest-pose bone tails in each bone's own frame (to check the bones point at the next joint after posing)
    const restTail = new Map<string, THREE.Vector3>();
    for (const [side, root] of [['L', models.left], ['R', models.right]] as const) {
      root.updateMatrixWorld(true);
      for (const rb of models.rig[side]) {
        const bone = root.getObjectByName(rb.name)!;
        restTail.set(rb.name, new THREE.Vector3(...rb.tail).applyMatrix4(bone.matrixWorld.clone().invert()));
      }
    }
    const scene = new THREE.Scene();
    const hands = new SkinnedHands(scene, models, { ...DEFAULT_HANDS }, 'balanced');
    const notes = [N('r', 64, 0), N('l', 48, 0)];
    const prepared = prepareScene(notes, tl, [], { ...DEFAULT_SETTINGS, visualSustain: 'off' });
    const htl = buildHandsTimeline(assignFingering(prepared));
    const t = 0.2;                                                            // both notes held
    const L = handPoseAt(htl, 'left', t), R = handPoseAt(htl, 'right', t);
    hands.update(L, R, 1);
    for (const [side, pose, root] of [['L', L, models.left], ['R', R, models.right]] as const) {
      root.updateMatrixWorld(true);
      for (const fp of pose.fingers) {
        const j = fp.solution.joints;
        for (let k = 0; k < 3; k++) {
          const name = `${FINGER[fp.finger - 1]}_${k + 1}_${side}`;
          const bone = root.getObjectByName(name)!;
          const head = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
          expect(head.distanceTo(new THREE.Vector3(j[k]!.x, j[k]!.y, j[k]!.z))).toBeLessThan(1e-3);
          const tail = restTail.get(name)!.clone().applyMatrix4(bone.matrixWorld);
          expect(tail.distanceTo(new THREE.Vector3(j[k + 1]!.x, j[k + 1]!.y, j[k + 1]!.z))).toBeLessThan(0.08); // model bone lengths = kinematic lengths
        }
      }
      // skinning: the mesh vertex furthest along the playing finger ends up near that fingertip
      const body = (() => { let b: THREE.SkinnedMesh | null = null; root.traverse(o => { const s = o as THREE.SkinnedMesh; if (s.isSkinnedMesh && !/Sleeve/i.test(s.name) && !b) b = s; }); return b!; })();
      const playing = pose.fingers.find(f => f.pressing)!;
      expect(playing).toBeTruthy();
      const boneIdx = body.skeleton.bones.findIndex(b => b.name === `${FINGER[playing.finger - 1]}_3_${side}`);
      const skinIdx = body.geometry.getAttribute('skinIndex'), skinW = body.geometry.getAttribute('skinWeight'), pos = body.geometry.getAttribute('position');
      const tip = playing.solution.joints[3]!, tipV = new THREE.Vector3(tip.x, tip.y, tip.z);
      let best = Infinity; const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        let w = 0; for (let c = 0; c < 4; c++) if (skinIdx.getComponent(i, c) === boneIdx) w += skinW.getComponent(i, c);
        if (w < 0.9) continue;
        v.fromBufferAttribute(pos, i); body.applyBoneTransform(i, v); v.applyMatrix4(body.matrixWorld);
        best = Math.min(best, v.distanceTo(tipV));
      }
      expect(best).toBeLessThan(0.6);                                         // the finger pad is at the key, not left behind
      const key = keyGeomAny(playing.pitch!);
      expect(Math.abs(tip.x - key.x)).toBeLessThan(0.5);                      // over the right key
    }
    hands.dispose();
  });
});
