/**
 * Per-frame sampling (MASTER_PLAN §5.3 steps 3–4): forehead and upper-cheek
 * patches kept only where the segmenter says face-skin, highlights and shadows
 * dropped; plus neck skin (makeup check), hair (contrast) and the grey card.
 * Pure functions over plain arrays, so they are tested without a camera.
 */
import { luminance, median, SRGB_TO_LINEAR, type RGB, linearToLab } from './color';
import { LM, type Pt } from './quality';
import type { SkinSettings } from './settings';
import type { ReasonCode } from './types';

/** selfie_multiclass_256x256 classes. */
export const SEG = {
  background: 0,
  hair: 1,
  bodySkin: 2,
  faceSkin: 3,
  clothes: 4,
  other: 5,
} as const;

/** RGBA bytes of a rectangle of the camera frame (from getImageData). */
export type FrameView = {
  data: Uint8ClampedArray;
  x0: number;
  y0: number;
  w: number;
  h: number;
  frameW: number;
  frameH: number;
};
/** The segmenter's category mask, covering the whole frame at its own resolution. */
export type MaskView = { data: Uint8Array; width: number; height: number };

export type XY = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };

/** Convex hull (monotone chain), counter-clockwise, in the order needed by insideConvex. */
export function convexHull(points: XY[]): XY[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: XY[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0)
      lower.pop();
    lower.push(q);
  }
  const upper: XY[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0)
      upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

export function insideConvex(hull: XY[], x: number, y: number): boolean {
  if (hull.length < 3) return false;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    if ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) < 0) return false;
  }
  return true;
}

/** Pulls every point toward the polygon's centre by `share` (0 = unchanged). */
export function shrink(pts: XY[], share: number): XY[] {
  if (!pts.length) return pts;
  const cx = pts.reduce((t, p) => t + p.x, 0) / pts.length;
  const cy = pts.reduce((t, p) => t + p.y, 0) / pts.length;
  return pts.map((p) => ({ x: p.x + (cx - p.x) * share, y: p.y + (cy - p.y) * share }));
}

const rectHull = (r: Rect): XY[] => [
  { x: r.x, y: r.y },
  { x: r.x + r.w, y: r.y },
  { x: r.x + r.w, y: r.y + r.h },
  { x: r.x, y: r.y + r.h },
];

export type Patches = {
  forehead: XY[];
  cheekA: XY[];
  cheekB: XY[];
  neck: XY[];
  hair: XY[];
  card: XY[];
};

/** Every patch for one face, in frame pixels. */
export function facePatches(lm: Pt[], frameW: number, frameH: number, s: SkinSettings): Patches {
  const px = (i: number): XY => ({ x: lm[i].x * frameW, y: lm[i].y * frameH });
  const hull = (ids: readonly number[]) => convexHull(ids.map(px));
  const top = px(LM.foreheadTop);
  const chin = px(LM.chin);
  const faceH = Math.hypot(chin.x - top.x, chin.y - top.y);
  const a = px(LM.cheekEdgeA);
  const b = px(LM.cheekEdgeB);
  const jawA = px(LM.jawA);
  const jawB = px(LM.jawB);
  const jawW = Math.hypot(jawB.x - jawA.x, jawB.y - jawA.y);
  const neck: Rect = {
    x: chin.x - 0.25 * jawW,
    y: chin.y + 0.05 * faceH,
    w: 0.5 * jawW,
    h: 0.3 * faceH,
  };
  const left = Math.min(a.x, b.x);
  const width = Math.abs(b.x - a.x);
  const browY = Math.min(px(LM.browA).y, px(LM.browB).y);
  const hairTop = top.y - 0.6 * faceH;
  const hair: Rect = {
    x: left - 0.15 * width,
    y: hairTop,
    w: 1.3 * width,
    h: Math.max(0, browY - hairTop),
  };
  const c = s.cardBox;
  return {
    forehead: shrink(hull(LM.forehead), s.foreheadShrink),
    cheekA: hull(LM.cheekA),
    cheekB: hull(LM.cheekB),
    neck: rectHull(neck),
    hair: rectHull(hair),
    card: rectHull({ x: c.x * frameW, y: c.y * frameH, w: c.w * frameW, h: c.h * frameH }),
  };
}

/** The frame rectangle that holds every patch; read only this with getImageData. */
export function patchesRect(p: Patches, frameW: number, frameH: number): Rect {
  const all = [...p.forehead, ...p.cheekA, ...p.cheekB, ...p.neck, ...p.hair, ...p.card];
  const x0 = Math.max(0, Math.floor(Math.min(...all.map((q) => q.x))));
  const y0 = Math.max(0, Math.floor(Math.min(...all.map((q) => q.y))));
  const x1 = Math.min(frameW, Math.ceil(Math.max(...all.map((q) => q.x))));
  const y1 = Math.min(frameH, Math.ceil(Math.max(...all.map((q) => q.y))));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

type Pool = { r: number[]; g: number[]; b: number[]; y: number[]; clipped: number; seen: number };

/** Linear RGB of every usable pixel inside the hulls (and of class `cls`, unless null). */
/** True if the mask cell and every cell within `r` cells straight up, down, left and right are class `cls`. */
function solid(mask: MaskView, cx: number, cy: number, cls: number, r: number): boolean {
  for (let d = 1; d <= r; d++) {
    const pts = [
      [cx - d, cy],
      [cx + d, cy],
      [cx, cy - d],
      [cx, cy + d],
    ];
    for (const [x, y] of pts) {
      if (x < 0 || y < 0 || x >= mask.width || y >= mask.height) return false;
      if (mask.data[y * mask.width + x] !== cls) return false;
    }
  }
  return true;
}

function collect(
  frame: FrameView,
  mask: MaskView | null,
  hulls: XY[][],
  cls: number | null,
  s: SkinSettings,
  erode = 0,
): Pool {
  const pool: Pool = { r: [], g: [], b: [], y: [], clipped: 0, seen: 0 };
  const mx = mask ? mask.width / frame.frameW : 0;
  const my = mask ? mask.height / frame.frameH : 0;
  for (const hull of hulls) {
    if (hull.length < 3) continue;
    const xs = hull.map((q) => q.x);
    const ys = hull.map((q) => q.y);
    const xa = Math.max(frame.x0, Math.ceil(Math.min(...xs)));
    const xb = Math.min(frame.x0 + frame.w - 1, Math.floor(Math.max(...xs)));
    const ya = Math.max(frame.y0, Math.ceil(Math.min(...ys)));
    const yb = Math.min(frame.y0 + frame.h - 1, Math.floor(Math.max(...ys)));
    for (let y = ya; y <= yb; y += s.pixelStep) {
      for (let x = xa; x <= xb; x += s.pixelStep) {
        if (!insideConvex(hull, x + 0.5, y + 0.5)) continue;
        if (mask && cls !== null) {
          const cy = Math.min(mask.height - 1, Math.floor(y * my));
          const cx = Math.min(mask.width - 1, Math.floor(x * mx));
          if (mask.data[cy * mask.width + cx] !== cls) continue;
          if (erode > 0 && !solid(mask, cx, cy, cls, erode)) continue;
        }
        const o = ((y - frame.y0) * frame.w + (x - frame.x0)) * 4;
        const R = frame.data[o];
        const G = frame.data[o + 1];
        const B = frame.data[o + 2];
        pool.seen++;
        if (
          R >= s.clipHigh ||
          G >= s.clipHigh ||
          B >= s.clipHigh ||
          (R <= s.clipLow && G <= s.clipLow && B <= s.clipLow)
        ) {
          pool.clipped++;
          continue;
        }
        const r = SRGB_TO_LINEAR[R];
        const g = SRGB_TO_LINEAR[G];
        const b = SRGB_TO_LINEAR[B];
        pool.r.push(r);
        pool.g.push(g);
        pool.b.push(b);
        pool.y.push(luminance(r, g, b));
      }
    }
  }
  return pool;
}

/** Drop the brightest and darkest shares by luminance, then take the per-channel median. */
export function trimmedMedian(pool: Pool, trimLow: number, trimHigh: number): RGB | null {
  const n = pool.y.length;
  if (!n) return null;
  const order = pool.y.map((_, i) => i).sort((i, j) => pool.y[i] - pool.y[j]);
  const lo = Math.floor(n * trimLow);
  const hi = n - Math.floor(n * trimHigh);
  const keep = order.slice(lo, Math.max(lo + 1, hi));
  return [
    median(keep.map((i) => pool.r[i])),
    median(keep.map((i) => pool.g[i])),
    median(keep.map((i) => pool.b[i])),
  ];
}

/** Cheeks' L* with no mask and no clipping rule: a fast brightness reading for setting the exposure. */
export function cheeksL(frame: FrameView, patches: Patches, s: SkinSettings): number | null {
  const pool = collect(frame, null, [patches.cheekA, patches.cheekB], null, {
    ...s,
    clipHigh: 256,
    clipLow: -1,
  });
  if (pool.y.length < s.minPatchPixels) return null;
  return linearToLab(trimmedMedian(pool, s.trimLow, s.trimHigh)!).L;
}

export type CardRead = {
  found: boolean;
  usable: boolean;
  rgb: RGB | null;
  spread: number;
  tint: number;
};

/** Reads the grey-card box: flat (low spread), not clipped, not too dark or bright, tint within limits. */
export function readCard(frame: FrameView, hull: XY[], s: SkinSettings): CardRead {
  const pool = collect(frame, null, [hull], null, s);
  const none: CardRead = {
    found: false,
    usable: false,
    rgb: null,
    spread: Infinity,
    tint: Infinity,
  };
  if (pool.seen < s.minPatchPixels) return none;
  const n = pool.y.length;
  const meanY = n ? pool.y.reduce((a, b) => a + b, 0) / n : 0;
  const sdY =
    n > 1 ? Math.sqrt(pool.y.reduce((a, b) => a + (b - meanY) ** 2, 0) / (n - 1)) : Infinity;
  const spread = meanY > 0 ? sdY / meanY : Infinity;
  const rgb: RGB | null = n ? [median(pool.r), median(pool.g), median(pool.b)] : null;
  const tint = rgb && Math.min(...rgb) > 0 ? Math.max(...rgb) / Math.min(...rgb) : Infinity;
  const clippedShare = pool.clipped / pool.seen;
  // Clipped, very dark or very bright, a flat card must still be "found" so the shopper is told it is unusable.
  const found = clippedShare > 0.5 || spread <= s.cardMaxSpread;
  const Y = rgb ? luminance(...rgb) : 0;
  const usable =
    found &&
    clippedShare <= 0.02 &&
    spread <= s.cardMaxSpread &&
    tint <= s.cardMaxTint &&
    Y >= s.cardMinY &&
    Y <= s.cardMaxY;
  return { found, usable, rgb, spread, tint };
}

export type FrameSample = {
  forehead: RGB | null;
  cheeks: RGB | null;
  neck: RGB | null;
  hair: RGB | null;
  card: CardRead | null;
};

export type SampleOutcome = { ok: true; sample: FrameSample } | { ok: false; reason: ReasonCode };

/** Samples one frame that passed the face gates. `cardExpected` is the operator saying a card is in the box. */
export function sampleFrame(
  frame: FrameView,
  mask: MaskView,
  patches: Patches,
  cardExpected: boolean,
  s: SkinSettings,
): SampleOutcome {
  const fh = collect(frame, mask, [patches.forehead], SEG.faceSkin, s);
  const ch = collect(frame, mask, [patches.cheekA, patches.cheekB], SEG.faceSkin, s);
  const seen = fh.seen + ch.seen;
  if (seen > 0 && (fh.clipped + ch.clipped) / seen > s.maxClippedShare)
    return { ok: false, reason: 'light' };
  const forehead =
    fh.y.length >= s.minPatchPixels ? trimmedMedian(fh, s.trimLow, s.trimHigh) : null;
  const cheeks = ch.y.length >= s.minPatchPixels ? trimmedMedian(ch, s.trimLow, s.trimHigh) : null;
  if (!forehead && !cheeks)
    return {
      ok: false,
      reason:
        seen > 0 && fh.y.length + ch.y.length === 0 && fh.clipped + ch.clipped > 0
          ? 'light'
          : 'no-skin',
    };
  const skinL = linearToLab(
    forehead && cheeks
      ? [
          (forehead[0] + cheeks[0]) / 2,
          (forehead[1] + cheeks[1]) / 2,
          (forehead[2] + cheeks[2]) / 2,
        ]
      : (forehead ?? cheeks)!,
  ).L;
  if (skinL < s.minSkinL) return { ok: false, reason: 'too-dark' };
  if (skinL > s.maxSkinL) return { ok: false, reason: 'too-bright' };
  const nk = collect(frame, mask, [patches.neck], SEG.bodySkin, s);
  const neck = nk.y.length >= s.minPatchPixels ? trimmedMedian(nk, s.trimLow, s.trimHigh) : null;
  // Hair: away from the mask's edge, and the darker part only (lab run, 29 Nov: wall and shine lifted it to L* 48–51).
  const hr = collect(frame, mask, [patches.hair], SEG.hair, s, s.hairErodeCells);
  const hair =
    hr.y.length >= s.minHairPixels ? trimmedMedian(hr, s.hairTrimLow, s.hairTrimHigh) : null;
  const card = cardExpected ? readCard(frame, patches.card, s) : null;
  return { ok: true, sample: { forehead, cheeks, neck, hair, card } };
}
