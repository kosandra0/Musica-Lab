import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

/**
 * The 3D piano and hands made in Blender (tools/blender/build_piano_assets.py, source file assets/blender/source/MusicaLab_Piano_Master.blend)
 * and exported as glTF: `models/piano/piano_kit.glb` (keys, case pieces, note bars), `piano_hands.glb` (two rigged hands with sleeves)
 * and `hands_rig.json` (rest-pose bone heads and tails, app units). Files are fetched and parsed once per page; every view gets its own copies,
 * so a preview and an export can run side by side and each frees only what it owns.
 */
export interface RigBone { name: string; parent: string | null; head: [number, number, number]; tail: [number, number, number] }
export interface HandRig { L: RigBone[]; R: RigBone[] }
interface Loaded { kit: THREE.Group; hands: THREE.Group; rig: HandRig }

export type AssetFetcher = (file: string) => Promise<ArrayBuffer>;
let fetcher: AssetFetcher = async file => {
  const base = typeof document !== 'undefined' ? document.baseURI : (globalThis as { location?: { href: string } }).location?.href ?? '';
  const res = await fetch(new URL(`models/piano/${file}`, base).href);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return res.arrayBuffer();
};
let cache: Promise<Loaded> | null = null;
/** Replace how files are read (tests read them from disk). Clears the cache. */
export function setPianoAssetFetcher(f: AssetFetcher): void { fetcher = f; cache = null; }

function parseGlb(buf: ArrayBuffer): Promise<THREE.Group> {
  return new Promise((resolve, reject) => new GLTFLoader().parse(buf, '', g => resolve(g.scene), e => reject(e instanceof Error ? e : new Error(String(e)))));
}
function loadAll(): Promise<Loaded> {
  cache ??= (async () => {
    const [kitBuf, handBuf, rigBuf] = await Promise.all([fetcher('piano_kit.glb'), fetcher('piano_hands.glb'), fetcher('hands_rig.json')]);
    const [kit, hands] = await Promise.all([parseGlb(kitBuf), parseGlb(handBuf)]);
    const rig = (JSON.parse(new TextDecoder().decode(rigBuf)) as { bones: HandRig }).bones;
    if (!rig?.L?.length || !rig?.R?.length) throw new Error('hands_rig.json has no bones');
    return { kit, hands, rig };
  })();
  cache.catch(() => { cache = null; }); // a failed load can be retried
  return cache;
}

export interface PianoKit {
  /** white key shapes by name `KeyW_<pitch class>_<notch left 0|1><notch right 0|1>`, and `KeyB` */
  keys: Map<string, THREE.BufferGeometry>;
  /** unit-width case pieces stretched to the keyboard (`Case_Keybed`, `Case_KeySlip`, `Case_Fallboard`, `Case_Felt`) and the fixed cheeks */
  parts: Map<string, THREE.BufferGeometry>;
  /** falling-note bars 1 x 1 x 1: `Note_Bar_Sharp`, `Note_Bar`, `Note_Bar_Round` */
  bars: Map<string, THREE.BufferGeometry>;
  dispose(): void;
}
export interface HandModels { left: THREE.Object3D; right: THREE.Object3D; rig: HandRig }

/** Loads (once) and returns this view's own copy of the kit geometry. */
export async function loadPianoKit(): Promise<PianoKit> {
  const { kit } = await loadAll();
  const keys = new Map<string, THREE.BufferGeometry>(), parts = new Map<string, THREE.BufferGeometry>(), bars = new Map<string, THREE.BufferGeometry>();
  kit.updateMatrixWorld(true);
  kit.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrixWorld.clone().setPosition(0, 0, 0)); // pieces are modelled at the origin; keep only rotation/scale from the file
    (m.name.startsWith('Key') ? keys : m.name.startsWith('Note') ? bars : parts).set(m.name, g);
  });
  for (const need of ['KeyB', 'KeyW_0_01', 'Case_Keybed', 'Note_Bar']) if (!keys.has(need) && !parts.has(need) && !bars.has(need)) throw new Error(`piano_kit.glb is missing ${need}`);
  const all = [...keys.values(), ...parts.values(), ...bars.values()];
  return { keys, parts, bars, dispose: () => { for (const g of all) g.dispose(); } };
}

/** Loads (once) and returns this view's own rigged copies of the two hands (each a group holding its skeleton and skinned meshes). */
export async function loadHandModels(): Promise<HandModels> {
  const { hands, rig } = await loadAll();
  const pick = (side: 'L' | 'R'): THREE.Object3D => {
    const src = hands.getObjectByName(`Hand_${side}`);
    if (!src) throw new Error(`piano_hands.glb is missing Hand_${side}`);
    return cloneSkinned(src); // clones the armature with its bones and skinned meshes, rebinding the skeleton to the copies
  };
  return { left: pick('L'), right: pick('R'), rig };
}
