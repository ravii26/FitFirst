/**
 * Synthetic face, frame and mask for SP-05 unit tests (no camera needed).
 * A frontal face in a 640 × 480 frame, painted in flat colours.
 */
import type { Pt } from './quality';
import { SEG, type FrameView, type MaskView } from './sample';

export const W = 640;
export const H = 480;

/** Points as (x, y) shares of the frame; side B mirrors side A. */
const SIDE_A: Record<number, [number, number]> = {
  234: [0.38, 0.45],
  33: [0.42, 0.38],
  133: [0.47, 0.38],
  159: [0.445, 0.37],
  145: [0.445, 0.39],
  172: [0.42, 0.62],
  105: [0.44, 0.33],
  109: [0.46, 0.22],
  108: [0.47, 0.3],
  107: [0.48, 0.33],
  117: [0.42, 0.45],
  118: [0.44, 0.45],
  101: [0.45, 0.5],
  50: [0.43, 0.52],
  123: [0.41, 0.5],
  116: [0.4, 0.46],
};
const MIRROR: Record<number, number> = {
  234: 454,
  33: 263,
  133: 362,
  159: 386,
  145: 374,
  172: 397,
  105: 334,
  109: 338,
  108: 337,
  107: 336,
  117: 346,
  118: 347,
  101: 330,
  50: 280,
  123: 352,
  116: 345,
};
const CENTRE: Record<number, [number, number]> = {
  10: [0.5, 0.2],
  9: [0.5, 0.33],
  151: [0.5, 0.27],
  152: [0.5, 0.7],
};

export function frontalFace(
  opts: { scale?: number; yawZ?: number; pitchZ?: number; eyesClosed?: boolean } = {},
): Pt[] {
  const k = opts.scale ?? 1;
  const lm: Pt[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.45, z: 0 }));
  const put = (i: number, [x, y]: [number, number], z = 0) => {
    lm[i] = { x: 0.5 + (x - 0.5) * k, y: 0.45 + (y - 0.45) * k, z };
  };
  for (const [i, p] of Object.entries(SIDE_A)) {
    put(Number(i), p, opts.yawZ ? -opts.yawZ : 0);
    put(MIRROR[Number(i)], [1 - p[0], p[1]], opts.yawZ ?? 0);
  }
  for (const [i, p] of Object.entries(CENTRE)) put(Number(i), p);
  if (opts.pitchZ) lm[152] = { ...lm[152], z: opts.pitchZ };
  if (opts.eyesClosed) {
    lm[159] = { ...lm[145] };
    lm[386] = { ...lm[374] };
  }
  return lm;
}

export type Paint = {
  skin: [number, number, number];
  hair?: [number, number, number] | null;
  neck?: [number, number, number] | null;
  card?: [number, number, number] | null;
  background?: [number, number, number];
};

/** Paints the frame and the matching mask (mask at a quarter of the resolution, to test scaling). */
export function scene(p: Paint): { frame: FrameView; mask: MaskView } {
  const data = new Uint8ClampedArray(W * H * 4);
  const mw = W / 4;
  const mh = H / 4;
  const m = new Uint8Array(mw * mh);
  const bg = p.background ?? [90, 110, 130];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const fx = x / W;
      const fy = y / H;
      let c = bg;
      let cls: number = SEG.background;
      if (fx >= 0.36 && fx <= 0.64 && fy >= 0.19 && fy <= 0.7) {
        c = p.skin;
        cls = SEG.faceSkin;
      } else if (p.hair && fx >= 0.33 && fx <= 0.67 && fy >= 0.05 && fy < 0.19) {
        c = p.hair;
        cls = SEG.hair;
      } else if (p.neck && fx >= 0.42 && fx <= 0.58 && fy > 0.7 && fy <= 0.9) {
        c = p.neck;
        cls = SEG.bodySkin;
      }
      if (p.card && fx >= 0.74 && fx <= 0.9 && fy >= 0.36 && fy <= 0.64) c = p.card;
      const o = (y * W + x) * 4;
      data[o] = c[0];
      data[o + 1] = c[1];
      data[o + 2] = c[2];
      data[o + 3] = 255;
      if (x % 4 === 0 && y % 4 === 0) m[(y / 4) * mw + x / 4] = cls;
    }
  }
  return {
    frame: { data, x0: 0, y0: 0, w: W, h: H, frameW: W, frameH: H },
    mask: { data: m, width: mw, height: mh },
  };
}
