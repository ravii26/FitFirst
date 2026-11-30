import { describe, expect, it } from 'vitest';
import { SRGB_TO_LINEAR } from './color';
import {
  convexHull,
  facePatches,
  insideConvex,
  patchesRect,
  readCard,
  sampleFrame,
} from './sample';
import { SKIN_SETTINGS as S } from './settings';
import { frontalFace, H, scene, W } from './testScene';

const lin = (v: number) => SRGB_TO_LINEAR[v];
const SKIN: [number, number, number] = [196, 150, 120];

describe('geometry', () => {
  it('convex hull drops inner points and inside test works', () => {
    const hull = convexHull([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
      { x: 5, y: 5 },
    ]);
    expect(hull).toHaveLength(4);
    expect(insideConvex(hull, 5, 5)).toBe(true);
    expect(insideConvex(hull, 11, 5)).toBe(false);
    expect(insideConvex(hull, -1, -1)).toBe(false);
  });

  it('the forehead patch stays clear of the eyebrows and the hairline', () => {
    const f = facePatches(frontalFace(), W, H, S).forehead;
    const ys = f.map((q) => q.y);
    expect(Math.max(...ys)).toBeLessThan(0.33 * H - 5); // brows at 0.33
    expect(Math.min(...ys)).toBeGreaterThan(0.2 * H + 5); // top of the forehead at 0.20
  });

  it('patches sit inside the frame rectangle that is read', () => {
    const p = facePatches(frontalFace(), W, H, S);
    const r = patchesRect(p, W, H);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(W);
    expect(r.y + r.h).toBeLessThanOrEqual(H);
  });
});

describe('sampleFrame', () => {
  const patches = facePatches(frontalFace(), W, H, S);

  it('reads the skin colour from forehead and cheeks, and the hair and neck', () => {
    const { frame, mask } = scene({ skin: SKIN, hair: [40, 30, 25], neck: [190, 145, 118] });
    const out = sampleFrame(frame, mask, patches, false, S);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.sample.forehead![0]).toBeCloseTo(lin(196), 5);
    expect(out.sample.cheeks![1]).toBeCloseTo(lin(150), 5);
    expect(out.sample.hair![0]).toBeCloseTo(lin(40), 5);
    expect(out.sample.neck![2]).toBeCloseTo(lin(118), 5);
    expect(out.sample.card).toBeNull();
  });

  it('never samples pixels the mask does not call face-skin (beard, scarf, background)', () => {
    const { frame, mask } = scene({ skin: SKIN });
    // Mark the whole mask as clothes: nothing is face-skin any more.
    mask.data.fill(4);
    expect(sampleFrame(frame, mask, patches, false, S)).toEqual({ ok: false, reason: 'no-skin' });
  });

  it('hair is read away from its edge and from shine (lab run: wall and shine gave L* 48-51)', () => {
    const HAIR: [number, number, number] = [40, 30, 25];
    const { frame, mask } = scene({ skin: SKIN, hair: HAIR });
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const fx = x / W;
        const fy = y / H;
        if (!(fx >= 0.33 && fx <= 0.67 && fy >= 0.05 && fy < 0.19)) continue;
        // The mask calls this hair, but its outer 8 px (2 mask cells) is really the bright wall.
        const edge = y < 0.05 * H + 8 || y >= 0.19 * H - 8 || x < 0.33 * W + 8 || x > 0.67 * W - 8;
        // 40% of the rest is shine from the ceiling light.
        const shine = (x + 3 * y) % 5 < 2;
        if (edge) frame.data.set([225, 225, 225], (y * W + x) * 4);
        else if (shine) frame.data.set([150, 140, 130], (y * W + x) * 4);
      }
    }
    const out = sampleFrame(frame, mask, patches, false, S);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.sample.hair![0]).toBeCloseTo(lin(40), 5);
    expect(out.sample.hair![2]).toBeCloseTo(lin(25), 5);
  });

  it('covered hair and a hidden neck give no reading, not a wrong one', () => {
    const { frame, mask } = scene({ skin: SKIN, hair: null, neck: null });
    const out = sampleFrame(frame, mask, patches, false, S);
    expect(out.ok && out.sample.hair).toBeNull();
    expect(out.ok && out.sample.neck).toBeNull();
  });

  it('blown-out light rejects the frame', () => {
    const { frame, mask } = scene({ skin: [255, 255, 255] });
    expect(sampleFrame(frame, mask, patches, false, S)).toEqual({ ok: false, reason: 'light' });
  });

  it('a near-black frame that is not clipped is rejected as too dark (lab run: skin L* 5)', () => {
    const { frame, mask } = scene({ skin: [14, 12, 11] });
    expect(sampleFrame(frame, mask, patches, false, S)).toEqual({ ok: false, reason: 'too-dark' });
  });

  it('a washed-out frame that is not clipped is rejected as too bright', () => {
    const { frame, mask } = scene({ skin: [246, 242, 240] });
    expect(sampleFrame(frame, mask, patches, false, S)).toEqual({
      ok: false,
      reason: 'too-bright',
    });
  });

  it('crushed shadows reject the frame', () => {
    const { frame, mask } = scene({ skin: [2, 2, 2] });
    expect(sampleFrame(frame, mask, patches, false, S)).toEqual({ ok: false, reason: 'light' });
  });

  it('drops the brightest 5% and darkest 10% before the median', () => {
    const { frame, mask } = scene({ skin: SKIN });
    // A specular streak across the forehead: a few very bright (but not clipped) pixels.
    for (let y = 100; y < 104; y++)
      for (let x = 300; x < 340; x++) frame.data.set([245, 240, 238], (y * W + x) * 4);
    const out = sampleFrame(frame, mask, patches, false, S);
    expect(out.ok && out.sample.forehead![0]).toBeCloseTo(lin(196), 5);
  });
});

describe('grey card', () => {
  const card = facePatches(frontalFace(), W, H, S).card;

  it('a flat grey card is found and usable', () => {
    const { frame } = scene({ skin: SKIN, card: [128, 128, 128] });
    const c = readCard(frame, card, S);
    expect(c.found).toBe(true);
    expect(c.usable).toBe(true);
    expect(c.rgb![0]).toBeCloseTo(lin(128), 5);
  });

  it('a warm-tinted card (warm bulb) is still usable', () => {
    const { frame } = scene({ skin: SKIN, card: [150, 120, 95] });
    expect(readCard(frame, card, S).usable).toBe(true);
  });

  it('a busy box (no card, hand or face) is not found', () => {
    const { frame } = scene({ skin: SKIN });
    for (let y = 175; y < 305; y++)
      for (let x = 475; x < 575; x++)
        frame.data.set(((x >> 3) + (y >> 3)) % 2 ? [20, 20, 20] : [220, 220, 220], (y * W + x) * 4);
    expect(readCard(frame, card, S).found).toBe(false);
  });

  it('a clipped card is found but unusable', () => {
    const { frame } = scene({ skin: SKIN, card: [255, 255, 255] });
    const c = readCard(frame, card, S);
    expect(c.found).toBe(true);
    expect(c.usable).toBe(false);
  });

  it('a strongly coloured object is unusable', () => {
    const { frame } = scene({ skin: SKIN, card: [200, 40, 40] });
    expect(readCard(frame, card, S).usable).toBe(false);
  });
});
