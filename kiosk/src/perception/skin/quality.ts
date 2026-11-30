/**
 * Face quality gates (MASTER_PLAN §5.3 step 2): exactly one face, big enough,
 * looking at the camera, eyes open. Pure geometry on Face Landmarker points.
 */
import type { SkinSettings } from './settings';
import type { ReasonCode } from './types';

/** A Face Landmarker point: x, y in 0–1 of the frame; z in roughly the same scale as x. */
export type Pt = { x: number; y: number; z: number };

/** Face-mesh point numbers used by SP-05 (MediaPipe 478-point canonical face mesh). */
export const LM = {
  cheekEdgeA: 234,
  cheekEdgeB: 454,
  foreheadTop: 10,
  chin: 152,
  eyeA: { outer: 33, inner: 133, top: 159, bottom: 145 },
  eyeB: { outer: 263, inner: 362, top: 386, bottom: 374 },
  jawA: 172,
  jawB: 397,
  /** Patches: convex hull of these points. A and B are the two sides of the face. */
  // Brow points (107, 336, 9) left out: they pulled eyebrow pixels into the patch (lab run, 29 Nov).
  forehead: [109, 10, 338, 337, 151, 108],
  cheekA: [117, 118, 101, 50, 123, 116],
  cheekB: [346, 347, 330, 280, 352, 345],
  browA: 105,
  browB: 334,
} as const;

export type Pose = { faceWidth: number; yawDeg: number; pitchDeg: number; eyeOpen: number };

/** Face size, head turn and tilt, eye opening; frame size converts to pixels so the angles are not squashed. */
export function facePose(lm: Pt[], frameW: number, frameH: number): Pose {
  const p = (i: number) => ({ x: lm[i].x * frameW, y: lm[i].y * frameH, z: lm[i].z * frameW });
  const a = p(LM.cheekEdgeA);
  const b = p(LM.cheekEdgeB);
  const top = p(LM.foreheadTop);
  const chin = p(LM.chin);
  const deg = 180 / Math.PI;
  const yawDeg = Math.atan2(b.z - a.z, Math.hypot(b.x - a.x, b.y - a.y)) * deg;
  const pitchDeg = Math.atan2(chin.z - top.z, Math.hypot(chin.x - top.x, chin.y - top.y)) * deg;
  const open = (e: { outer: number; inner: number; top: number; bottom: number }) => {
    const w = Math.hypot(p(e.outer).x - p(e.inner).x, p(e.outer).y - p(e.inner).y);
    const h = Math.hypot(p(e.top).x - p(e.bottom).x, p(e.top).y - p(e.bottom).y);
    return w > 0 ? h / w : 0;
  };
  return {
    faceWidth: Math.hypot(b.x - a.x, b.y - a.y) / frameW,
    yawDeg,
    pitchDeg,
    eyeOpen: Math.min(open(LM.eyeA), open(LM.eyeB)),
  };
}

export type Gate = { ok: true; pose: Pose } | { ok: false; reason: ReasonCode; pose?: Pose };

/** Checks one frame's faces. The first failing check is the reason given to the shopper. */
export function checkFace(faces: Pt[][], frameW: number, frameH: number, s: SkinSettings): Gate {
  if (faces.length === 0) return { ok: false, reason: 'no-face' };
  if (faces.length > 1) return { ok: false, reason: 'more-than-one-face' };
  const lm = faces[0];
  if (lm.length < 468) return { ok: false, reason: 'no-face' };
  const pose = facePose(lm, frameW, frameH);
  if (pose.faceWidth < s.minFaceWidth) return { ok: false, reason: 'face-too-small', pose };
  if (Math.abs(pose.yawDeg) > s.maxYawDeg) return { ok: false, reason: 'head-turned', pose };
  if (Math.abs(pose.pitchDeg - s.pitchOffsetDeg) > s.maxPitchDeg) {
    return { ok: false, reason: 'head-tilted', pose };
  }
  if (pose.eyeOpen < s.minEyeOpen) return { ok: false, reason: 'eyes-closed', pose };
  return { ok: true, pose };
}
