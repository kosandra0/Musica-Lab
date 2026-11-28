/**
 * Hand skeleton and finger kinematics (no Three.js, no clock). World units are the piano's: one white key = 1.0 (about 23.5 mm), so a
 * 2.35 cm length is 1.0 unit. Keyboard axes: +x to the player's right (higher keys), +y up, +z toward the player (keys run from z = 0 at
 * the back to z = 5.6 at the front); a hand reaches toward -z.
 *
 * A hand is a wrist point, a yaw, and five fingers. Each finger is a chain of three bones from a knuckle (MCP) fixed on the palm; for the
 * thumb the first bone is its metacarpal. A fingertip target is turned into joint angles by a small deterministic search (planar two-angle
 * inverse kinematics with the last joint coupled to the middle one, the way real fingers bend), so a frame never depends on earlier frames.
 */
export type HandSide = 'left' | 'right';
export type FingerNo = 1 | 2 | 3 | 4 | 5; // 1 thumb ... 5 little

export interface Vec3 { x: number; y: number; z: number }
export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

/** Bone lengths in key units (adult hand: cm / 2.35). */
export const BONES: Record<FingerNo, [number, number, number]> = {
  1: [1.96, 1.36, 1.11],   // thumb: metacarpal, proximal, distal
  2: [1.70, 1.06, 0.85],   // index
  3: [1.87, 1.19, 0.89],   // middle
  4: [1.74, 1.11, 0.85],   // ring
  5: [1.36, 0.81, 0.77],   // little
};
/** Finger thickness (radius) in key units. */
export const FINGER_RADIUS: Record<FingerNo, number> = { 1: 0.40, 2: 0.36, 3: 0.37, 4: 0.34, 5: 0.30 };
/** Knuckle positions on a right hand, relative to the wrist: x to the right, forward along the hand, y up. */
export const MCP: Record<FingerNo, { x: number; fwd: number; y: number }> = {
  1: { x: -1.05, fwd: 0.9, y: 0.05 },
  2: { x: -1.22, fwd: 4.15, y: 0.38 },
  3: { x: -0.40, fwd: 4.40, y: 0.42 },
  4: { x: 0.43, fwd: 4.10, y: 0.38 },
  5: { x: 1.22, fwd: 3.50, y: 0.30 },
};
export const PALM = { width: 3.55, length: 4.3, thickness: 0.95, wristWidth: 2.55 };
/** Comfortable fingertip distance from the wrist along the hand (for choosing the wrist position). */
export const REACH: Record<FingerNo, number> = { 1: 3.4, 2: 6.0, 3: 6.4, 4: 6.0, 5: 5.0 };
/** Sideways offset of each fingertip from the wrist when the hand is relaxed (right hand; mirrored for the left). */
export const NEUTRAL_X: Record<FingerNo, number> = { 1: -1.75, 2: -1.05, 3: -0.2, 4: 0.7, 5: 1.55 };

const MAX_YAW: Record<FingerNo, number> = { 1: 1.15, 2: 0.55, 3: 0.5, 4: 0.55, 5: 0.7 };
const TH1: Record<FingerNo, [number, number]> = { 1: [-0.5, 1.25], 2: [-0.35, 1.45], 3: [-0.35, 1.45], 4: [-0.35, 1.45], 5: [-0.35, 1.45] };
const TH2: Record<FingerNo, [number, number]> = { 1: [-0.1, 1.2], 2: [0, 1.9], 3: [0, 1.9], 4: [0, 1.9], 5: [0, 1.9] };
const DIP_COUPLING = 0.67; // the last joint bends about two thirds as much as the middle one

export interface FingerSolution {
  joints: [Vec3, Vec3, Vec3, Vec3]; // MCP, after bone 1, after bone 2, tip centre
  yaw: number; mcpFlex: number; pipFlex: number; dipFlex: number;
  /** distance between the requested tip target and where the finger can actually reach */
  error: number;
}
export interface HandFrame { wrist: Vec3; yaw: number; side: HandSide }

const sgnOf = (s: HandSide): number => (s === 'right' ? 1 : -1);
export const handAxes = (f: HandFrame) => ({ F: v3(Math.sin(f.yaw), 0, -Math.cos(f.yaw)), R: v3(Math.cos(f.yaw), 0, Math.sin(f.yaw)) });

/** World position of a finger's knuckle for a hand frame. */
export function mcpWorld(f: HandFrame, finger: FingerNo, scale = 1): Vec3 {
  const { F, R } = handAxes(f), m = MCP[finger], s = sgnOf(f.side);
  const lx = m.x * s * scale, lf = m.fwd * scale;
  return v3(f.wrist.x + R.x * lx + F.x * lf, f.wrist.y + m.y * scale, f.wrist.z + R.z * lx + F.z * lf);
}

function planarTip(L: readonly [number, number, number], t1: number, t2: number, t3: number): { p1: [number, number]; p2: [number, number]; p3: [number, number] } {
  const a1 = t1, a2 = t1 + t2, a3 = t1 + t2 + t3;
  const p1: [number, number] = [L[0] * Math.cos(a1), -L[0] * Math.sin(a1)];
  const p2: [number, number] = [p1[0] + L[1] * Math.cos(a2), p1[1] - L[1] * Math.sin(a2)];
  const p3: [number, number] = [p2[0] + L[2] * Math.cos(a3), p2[1] - L[2] * Math.sin(a3)];
  return { p1, p2, p3 };
}

/**
 * Joint angles for one finger so that its tip centre reaches `target` (world). Deterministic coarse-to-fine search; the finger yaws toward the
 * target (clamped), then two flexion angles are searched with a small preference for natural, evenly curved postures.
 */
export function solveFinger(frame: HandFrame, finger: FingerNo, target: Vec3, scale = 1): FingerSolution {
  const { F, R } = handAxes(frame), s = sgnOf(frame.side);
  const M = mcpWorld(frame, finger, scale);
  const L = BONES[finger].map(b => b * scale) as [number, number, number];
  const d = v3(target.x - M.x, target.y - M.y, target.z - M.z);
  const fwd = d.x * F.x + d.z * F.z, lat = d.x * R.x + d.z * R.z;
  let yaw = Math.atan2(lat, Math.max(0.05, fwd));
  const limit = MAX_YAW[finger];
  // the thumb may swing toward the palm's outer side more than inward
  const outward = -s * limit, inward = s * limit * (finger === 1 ? 0.45 : 1); // right hand: outward is toward -x
  yaw = Math.min(Math.max(yaw, Math.min(outward, inward)), Math.max(outward, inward));
  const ex = R.x * Math.sin(yaw) + F.x * Math.cos(yaw), ez = R.z * Math.sin(yaw) + F.z * Math.cos(yaw); // finger heading (unit, horizontal)
  const reach = d.x * ex + d.z * ez, height = d.y;
  const [a1lo, a1hi] = TH1[finger], [a2lo, a2hi] = TH2[finger];
  const cost = (t1: number, t2: number): number => {
    const t3 = (finger === 1 ? 0.6 : DIP_COUPLING) * t2, p = planarTip(L, t1, t2, t3).p3;
    const e = (p[0] - reach) ** 2 + (p[1] - height) ** 2;
    const pref = t2 - (0.35 + 1.05 * Math.max(0, t1)); // keep the curl of the two joints in a natural ratio
    return e * 100 + 0.04 * pref * pref;
  };
  let b1 = (a1lo + a1hi) / 2, b2 = (a2lo + a2hi) / 2, best = Infinity;
  let w1 = (a1hi - a1lo) / 2, w2 = (a2hi - a2lo) / 2;
  for (let round = 0; round < 4; round++) {
    const n = round === 0 ? 14 : 6, c1 = b1, c2 = b2;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      const t1 = Math.min(a1hi, Math.max(a1lo, c1 - w1 + (2 * w1 * i) / n)), t2 = Math.min(a2hi, Math.max(a2lo, c2 - w2 + (2 * w2 * j) / n));
      const c = cost(t1, t2);
      if (c < best) { best = c; b1 = t1; b2 = t2; }
    }
    w1 = (2 * w1) / n * 1.2; w2 = (2 * w2) / n * 1.2;
  }
  const t3 = (finger === 1 ? 0.6 : DIP_COUPLING) * b2, pl = planarTip(L, b1, b2, t3);
  const at = (p: [number, number]): Vec3 => v3(M.x + ex * p[0], M.y + p[1], M.z + ez * p[0]);
  const tip = at(pl.p3);
  return { joints: [M, at(pl.p1), at(pl.p2), tip], yaw, mcpFlex: b1, pipFlex: b2, dipFlex: t3, error: Math.hypot(tip.x - target.x, tip.y - target.y, tip.z - target.z) };
}
