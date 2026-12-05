import { isBlackKey } from '../layout';
import { keyGeomAny } from '../keyboardRange';
import { PRESS_SEC, RELEASE_SEC } from '../state';
import type { FingerAssignment, Hand } from './fingering';
import { FINGER_RADIUS, NEUTRAL_X, REACH, solveFinger, v3, type FingerNo, type FingerSolution, type HandFrame, type Vec3 } from './kinematics';

/**
 * Hand motion: a pure function of (fingering, time). Nothing is remembered between frames, so live playback, seeking and the frame-by-frame
 * video renderer all produce the same hands for the same time. Every fingertip movement comes from the notes: a finger waits above its key,
 * rises and descends onto it (higher and faster for louder notes), presses with the key, lifts after the written note ends, and relaxes
 * toward a neutral curved position when it has nothing to do. The wrist follows the fingers that are about to play.
 *
 * The fingering is an inference (see fingering.ts): it is a plausible assignment, not the original performer's fingers.
 */
export const KEY_TRAVEL = { white: 0.16, black: 0.14 };
export const KEY_TOP = { white: 0, black: 0.295 };
const STRIKE_Z = { white: 3.9, black: 2.5, thumbWhite: 4.5 };
const HOVER = 0.95;          // height of a waiting fingertip above the key surface
const LEAVE_SEC = 0.14;      // time for a finger to lift clear of the key after the note ends
const RELAX_SEC = 0.5;       // time to settle into the neutral position when idle
const APPROACH_MIN = 0.17, APPROACH_MAX = 0.32;
const WRIST_BASE_Y = 1.95;

const ease = (x: number): number => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
const lerp = (a: number, b: number, u: number): number => a + (b - a) * u;

interface Seg { pitch: number; start: number; end: number; vel: number }
/** Notes of a hand that begin together (one chord or one single note): the unit the wrist positions itself for. */
interface Group { ts: number; te: number; items: { pitch: number; finger: FingerNo }[] }
export interface HandsTimeline { segs: Record<Hand, Map<FingerNo, Seg[]>>; notes: Record<Hand, { start: number; vel: number }[]>; groups: Record<Hand, Group[]>; has: Record<Hand, boolean> }

/** Groups the fingering by hand and finger once per scene. */
export function buildHandsTimeline(assignments: readonly FingerAssignment[]): HandsTimeline {
  const segs: HandsTimeline['segs'] = { left: new Map(), right: new Map() };
  const notes: HandsTimeline['notes'] = { left: [], right: [] };
  const groups: HandsTimeline['groups'] = { left: [], right: [] };
  for (const a of assignments) {
    if (a.overflow) continue;
    const m = segs[a.hand]; const list = m.get(a.finger as FingerNo) ?? [];
    list.push({ pitch: a.pitch, start: a.startSec, end: a.writtenEndSec, vel: a.velocity }); m.set(a.finger as FingerNo, list);
    notes[a.hand].push({ start: a.startSec, vel: a.velocity });
    const gl = groups[a.hand], lastG = gl[gl.length - 1];
    if (lastG && a.startSec - lastG.ts <= 0.03) (lastG.items.push({ pitch: a.pitch, finger: a.finger as FingerNo }), lastG.te = Math.max(lastG.te, a.writtenEndSec)); else gl.push({ ts: a.startSec, te: a.writtenEndSec, items: [{ pitch: a.pitch, finger: a.finger as FingerNo }] });
  }
  for (const hand of ['left', 'right'] as Hand[]) {
    notes[hand].sort((x, y) => x.start - y.start);
    for (const [f, list] of segs[hand]) {
      list.sort((x, y) => x.start - y.start);
      const clean: Seg[] = [];
      for (const s of list) {
        const last = clean[clean.length - 1];
        if (last && s.start - last.start < 0.002) continue;          // two notes started together on one finger: the first stands
        if (last && last.end > s.start) last.end = s.start;           // a finger cannot hold two notes: it moves on when the next begins
        clean.push({ ...s });
      }
      segs[hand].set(f, clean.filter(s => s.end > s.start));
    }
  }
  return { segs, notes, groups, has: { left: segs.left.size > 0, right: segs.right.size > 0 } };
}

export interface FingerPose { finger: FingerNo; pitch: number | null; pressing: boolean; depth: number; tip: Vec3; solution: FingerSolution }
export interface HandPose { side: Hand; frame: HandFrame; fingers: FingerPose[]; forearmEnd: Vec3; shown: boolean }

const keyX = (pitch: number): number => keyGeomAny(pitch).x; // any MIDI pitch (wider keyboards); equal to keyGeometry() inside A0..C8
const surfaceY = (pitch: number, depth: number): number => isBlackKey(pitch) ? KEY_TOP.black - depth * KEY_TRAVEL.black : KEY_TOP.white - depth * KEY_TRAVEL.white;
const keyZ = (pitch: number, finger: FingerNo): number => isBlackKey(pitch) ? STRIKE_Z.black : finger === 1 ? STRIKE_Z.thumbWhite : STRIKE_Z.white;
const depthAt = (s: Seg, t: number): number => t < s.start ? 0 : t < s.end ? ease((t - s.start) / PRESS_SEC) : 1 - ease((t - s.end) / RELEASE_SEC);
const padY = (finger: FingerNo): number => FINGER_RADIUS[finger] * 0.55;

function lastStartIdx(list: Seg[], t: number): number {
  let lo = 0, hi = list.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (list[mid]!.start <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

/** A finger's situation at time t that does not need the wrist: pressing a key, or moving between two anchors. */
interface Raw {
  pressing: boolean; pitch: number | null; depth: number;
  key: Vec3 | null;                    // pressing: the fingertip centre on the key
  start: Vec3 | null;                  // free: anchor above the previous key (null = start from the neutral position)
  target: Vec3 | null;                 // free: contact point on the next key (null = nothing to play next)
  p: number; arc: number; relax: number;
}

/** How the hands move: `lift` scales how high fingers rise between notes (movement intensity), `smooth` scales how long they take to
 * approach, leave and relax (smoothness). 1 and 1 are the original motion. */
export interface MotionStyle { lift: number; smooth: number }
export const DEFAULT_MOTION: MotionStyle = { lift: 1, smooth: 1 };

function rawState(list: Seg[], finger: FingerNo, t: number, st: MotionStyle = DEFAULT_MOTION): Raw | null {
  if (!list.length) return null;
  const i = lastStartIdx(list, t), cur = i >= 0 ? list[i]! : null, nxt = list[i + 1] ?? null;
  const pad = padY(finger);
  if (cur && t < cur.end) {
    const d = depthAt(cur, t), k = v3(keyX(cur.pitch), surfaceY(cur.pitch, d) + pad, keyZ(cur.pitch, finger));
    return { pressing: true, pitch: cur.pitch, depth: d, key: k, start: null, target: null, p: 0, arc: 0, relax: 0 };
  }
  const vel01 = (nxt?.vel ?? cur?.vel ?? 64) / 127;
  const approach = lerp(APPROACH_MAX, APPROACH_MIN, vel01) * st.smooth, leaveSec = LEAVE_SEC * st.smooth, relaxSec = RELAX_SEC * st.smooth;
  const leave = cur ? ease((t - cur.end) / leaveSec) : 1;
  const start = cur ? v3(keyX(cur.pitch), surfaceY(cur.pitch, depthAt(cur, t)) + pad + HOVER * st.lift * leave, keyZ(cur.pitch, finger)) : null;
  const gap = nxt && cur ? nxt.start - cur.end : Infinity;
  const relaxable = !cur || gap > relaxSec + approach + leaveSec + 0.15;
  const relax = !cur ? 1 : relaxable ? ease((t - (cur.end + leaveSec)) / relaxSec) : 0;
  if (nxt) {
    const p = ease((t - (nxt.start - approach)) / approach);
    const target = v3(keyX(nxt.pitch), surfaceY(nxt.pitch, 0) + pad, keyZ(nxt.pitch, finger));
    return { pressing: false, pitch: null, depth: 0, key: null, start, target, p, arc: st.lift * (0.25 + 0.9 * vel01) * Math.sin(Math.PI * p) * (1 - 0.4 * p), relax };
  }
  return { pressing: false, pitch: null, depth: 0, key: null, start, target: null, p: 0, arc: 0, relax };
}

/** Where the hand wants its wrist for a group of notes: each finger sits at its natural place relative to the wrist, so the wrist is the average of (key - that offset). */
function groupWrist(g: Group, s: number, scale: number): { x: number; z: number } {
  let x = 0, z = 0;
  for (const it of g.items) { x += keyX(it.pitch) - s * NEUTRAL_X[it.finger] * scale; z += keyZ(it.pitch, it.finger) + REACH[it.finger] * scale; }
  return { x: x / g.items.length, z: z / g.items.length };
}
const TRAVEL_MIN = 0.12, TRAVEL_MAX = 0.6;
/** The wrist waits at the position for the current group and glides to the next one, arriving exactly when the next notes begin. */
function wristPath(groups: Group[], s: number, scale: number, t: number): { x: number; z: number } | null {
  if (!groups.length) return null;
  let lo = 0, hi = groups.length - 1, idx = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (groups[mid]!.ts <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  if (idx < 0) {
    const a = groupWrist(groups[0]!, s, scale), travel = TRAVEL_MAX, pw = ease((t - (groups[0]!.ts - travel)) / travel);
    return { x: lerp(s * 9, a.x, pw), z: lerp(10.5, a.z, pw) };   // the hand starts in a neutral spot and moves to the first notes
  }
  const g = groups[idx]!, n = groups[idx + 1], a = groupWrist(g, s, scale);
  if (!n) return a;
  // the wrist starts moving when the current notes are released (it may leave a little early in legato playing, never later than TRAVEL_MIN before the next notes)
  const moveStart = Math.max(n.ts - TRAVEL_MAX, Math.min(g.te, n.ts - TRAVEL_MIN)), travel = Math.max(1e-3, n.ts - moveStart);
  const b = groupWrist(n, s, scale), pw = ease((t - moveStart) / travel);
  return { x: lerp(a.x, b.x, pw), z: lerp(a.z, b.z, pw) };
}

/** Velocity-dependent dip of the wrist right after notes begin (a loud note is played with a little arm weight). */
function wristDip(notes: { start: number; vel: number }[], t: number): number {
  let lo = 0, hi = notes.length - 1, idx = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (notes[mid]!.start <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  let dip = 0;
  for (let k = idx; k >= 0 && t - notes[k]!.start < 0.15; k--) dip += 0.3 * (notes[k]!.vel / 127) * (1 - ease((t - notes[k]!.start) / 0.15));
  return Math.min(0.5, dip);
}

const FINGERS: FingerNo[] = [1, 2, 3, 4, 5];

/** The pose of one hand at time t (seconds). Pure: the same inputs always give the same pose. */
export function handPoseAt(tl: HandsTimeline, side: Hand, t: number, scale = 1, style: MotionStyle = DEFAULT_MOTION): HandPose {
  const s = side === 'right' ? 1 : -1;
  const raws = FINGERS.map(f => rawState(tl.segs[side].get(f) ?? [], f, t, style));
  let maxArc = 0; for (const r of raws) if (r) maxArc = Math.max(maxArc, r.arc);
  const w = wristPath(tl.groups[side], s, scale, t);
  const wx = w?.x ?? s * 9, wz = w?.z ?? 10.5;
  const wy = WRIST_BASE_Y * scale + 0.28 * maxArc - wristDip(tl.notes[side], t);
  const frame: HandFrame = { wrist: v3(wx, wy, wz), yaw: -s * 0.08, side };
  const F = v3(Math.sin(frame.yaw), 0, -Math.cos(frame.yaw)), Rr = v3(Math.cos(frame.yaw), 0, Math.sin(frame.yaw));
  const fingers: FingerPose[] = FINGERS.map((f, k) => {
    const rest = v3(wx + F.x * REACH[f] * scale + Rr.x * s * NEUTRAL_X[f] * scale, KEY_TOP.white + HOVER * style.lift * 0.9 + padY(f), wz + F.z * REACH[f] * scale + Rr.z * s * NEUTRAL_X[f] * scale);
    const r = raws[k]; let tip: Vec3;
    if (!r) tip = rest;
    else if (r.pressing) tip = r.key!;
    else {
      const a = r.start ? v3(lerp(r.start.x, rest.x, r.relax), lerp(r.start.y, rest.y, r.relax), lerp(r.start.z, rest.z, r.relax)) : rest;
      tip = r.target ? v3(lerp(a.x, r.target.x, r.p), lerp(a.y, r.target.y, r.p) + r.arc, lerp(a.z, r.target.z, r.p)) : a;
    }
    return { finger: f, pitch: r?.pitch ?? null, pressing: !!r?.pressing, depth: r?.depth ?? 0, tip, solution: solveFinger(frame, f, tip, scale) };
  });
  const sideX = s * 0.2, len = 28, dirLen = Math.hypot(sideX, 0.3, 1);
  return { side, frame, fingers, forearmEnd: v3(wx + (sideX / dirLen) * len, wy + (0.3 / dirLen) * len, wz + (1 / dirLen) * len), shown: tl.has[side] };
}
