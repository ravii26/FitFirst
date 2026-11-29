import { describe, expect, it } from 'vitest';
import { labToLinear, type Lab, type RGB } from './color';
import {
  contrastFor,
  depthGroupFromIta,
  estimateSkin,
  undertoneFor,
  type ScanContext,
} from './estimate';
import { widen } from './monk';
import type { CardRead, FrameSample } from './sample';
import { SKIN_SETTINGS as S } from './settings';

const lin = (lab: Lab): RGB => labToLinear(lab);
const GREY: CardRead = {
  found: true,
  usable: true,
  rgb: [0.18, 0.18, 0.18],
  spread: 0.01,
  tint: 1,
};
const SKIN: Lab = { L: 60, a: 13, b: 20 }; // ITA about 26.6° → D3

function frames(n: number, over: Partial<FrameSample> = {}, skin: Lab = SKIN): FrameSample[] {
  return Array.from({ length: n }, () => ({
    forehead: lin(skin),
    cheeks: lin(skin),
    neck: lin({ ...skin, L: skin.L - 2 }),
    hair: lin({ L: 12, a: 2, b: 3 }),
    card: GREY,
    ...over,
  }));
}
const ctx = (over: Partial<ScanContext> = {}): ScanContext => ({
  framesTried: 25,
  gateFails: {},
  locked: true,
  cardExpected: true,
  elapsedMs: 1600,
  timedOut: false,
  ...over,
});

describe('depth groups (standard ITA bands)', () => {
  it.each([
    [55, 'D1'],
    [41.01, 'D1'],
    [41, 'D2'],
    [28, 'D3'],
    [10, 'D4'],
    [-30, 'D5'],
    [-50, 'D5'],
  ])('ITA %d° → %s', (a, g) => {
    expect(depthGroupFromIta(a, S)).toBe(g);
  });
});

describe('undertone and contrast rules', () => {
  // D3 prior hue 61°, prior a* 14
  const at = (h: number, a: number): Lab => ({ L: 60, a, b: a * Math.tan((h * Math.PI) / 180) });
  it('warm, cool, olive, neutral', () => {
    expect(undertoneFor(at(65, 14), 'D3', S)).toBe('warm');
    expect(undertoneFor(at(56, 14), 'D3', S)).toBe('cool');
    expect(undertoneFor(at(64, 11), 'D3', S)).toBe('olive');
    expect(undertoneFor(at(61, 14), 'D3', S)).toBe('neutral');
  });
  it('contrast bands', () => {
    expect(contrastFor(60, 14, S)).toBe('HIGH');
    expect(contrastFor(60, 30, S)).toBe('MEDIUM');
    expect(contrastFor(60, 40, S)).toBe('LOW');
  });
});

describe('estimateSkin', () => {
  it('a clean scan with a card gives a confident D3 with 3 swatches', () => {
    const r = estimateSkin(frames(25), ctx(), S);
    expect(r.status).toBe('ok');
    expect(r.depthGroup).toBe('D3');
    expect(r.mstOptions).toEqual([4, 5, 6]);
    expect(r.mstPick).toBeNull();
    expect(r.confidence).toBeGreaterThanOrEqual(0.9);
    expect(r.method).toBe('face-seg-v1+card');
    expect(r.contrast).toBe('HIGH');
    expect(r.undertone).not.toBe('unknown');
    expect(r.lab!.L).toBeCloseTo(60, 1);
  });

  it('the grey card corrects a dim, warm light back to the true colour', () => {
    // Camera saw everything at half brightness with extra red: the card shows the same cast.
    const cast: RGB = [0.6, 0.5, 0.4];
    const tint = (v: RGB): RGB => [v[0] * cast[0], v[1] * cast[1], v[2] * cast[2]];
    const s = frames(25).map((f) => ({
      ...f,
      forehead: tint(f.forehead!),
      cheeks: tint(f.cheeks!),
      neck: tint(f.neck!),
      hair: tint(f.hair!),
      card: { ...GREY, rgb: tint([0.18, 0.18, 0.18]) },
    }));
    const r = estimateSkin(s, ctx(), S);
    expect(r.lab!.L).toBeCloseTo(60, 1);
    expect(r.lab!.a).toBeCloseTo(13, 1);
    expect(r.lab!.b).toBeCloseTo(20, 1);
  });

  it("too few good frames is 'not sure' with the commonest gate reason", () => {
    const r = estimateSkin(
      frames(4),
      ctx({ framesTried: 40, gateFails: { 'face-too-small': 30, 'head-turned': 6 } }),
      S,
    );
    expect(r.status).toBe('not-sure');
    expect(r.depthGroup).toBe('unknown');
    expect(r.mstOptions).toEqual([]);
    expect(r.reasons).toEqual(expect.arrayContaining(['too-few-frames', 'face-too-small']));
  });

  it('no card: runs uncorrected, confidence capped at 0.6, undertone unknown, 5 swatches', () => {
    const r = estimateSkin(frames(25, { card: null }), ctx({ cardExpected: false }), S);
    expect(r.status).toBe('ok');
    expect(r.confidence).toBeLessThanOrEqual(0.6);
    expect(r.method).toBe('face-seg-v1-no-card');
    expect(r.undertone).toBe('unknown');
    expect(r.mstOptions).toEqual([3, 4, 5, 6, 7]);
    expect(r.reasons).toContain('no-card');
  });

  it('a card expected but unusable is reported', () => {
    const r = estimateSkin(frames(25, { card: { ...GREY, usable: false } }), ctx(), S);
    expect(r.reasons).toContain('card-unusable');
    expect(r.method).toBe('face-seg-v1-no-card');
  });

  it('covered hair gives contrast unknown but still a depth group', () => {
    const r = estimateSkin(frames(25, { hair: null }), ctx(), S);
    expect(r.contrast).toBe('unknown');
    expect(r.depthGroup).toBe('D3');
    expect(r.reasons).toContain('hair-hidden');
  });

  it('forehead hidden (fringe, scarf) uses cheeks and lowers confidence', () => {
    const r = estimateSkin(frames(25, { forehead: null }), ctx(), S);
    expect(r.status).toBe('ok');
    expect(r.reasons).toContain('forehead-hidden');
    expect(r.confidence).toBeLessThan(estimateSkin(frames(25), ctx(), S).confidence);
  });

  it('makeup check: face far from neck lowers confidence', () => {
    const r = estimateSkin(frames(25, { neck: lin({ L: 58, a: 4, b: 9 }) }), ctx(), S);
    expect(r.reasons).toContain('makeup-check');
    expect(r.debug.faceNeckDE!).toBeGreaterThan(6);
  });

  it('a neck in shadow (darker, same colour) does not trigger the makeup check', () => {
    const r = estimateSkin(frames(25, { neck: lin({ L: 45, a: 13, b: 20 }) }), ctx(), S);
    expect(r.reasons).not.toContain('makeup-check');
    expect(r.debug.faceNeckDE!).toBeLessThan(1);
    expect(r.debug.faceNeckDL!).toBeCloseTo(15, 0);
  });

  it('records the median head turn and tilt it was given', () => {
    const p = { yawDeg: 3.2, pitchDeg: 11.4, faceWidth: 0.21 };
    expect(estimateSkin(frames(25), ctx({ poseMedian: p }), S).debug.poseMedian).toEqual(p);
  });

  it('a slightly unsteady scan lowers confidence and hides undertone', () => {
    const s = frames(25).map((f, i) => {
      const lab = { L: i % 2 ? 58 : 62, a: i % 2 ? 11 : 15, b: 20 };
      return { ...f, forehead: lin(lab), cheeks: lin(lab) };
    });
    const r = estimateSkin(s, ctx(), S);
    expect(r.status).toBe('ok');
    expect(r.reasons).toEqual(expect.arrayContaining(['unsteady', 'hue-unsteady']));
    expect(r.undertone).toBe('unknown');
  });

  it('a very unsteady scan is "not sure", never an answer (lab run: ITA spread 53°)', () => {
    const s = frames(25).map((f, i) => {
      const lab = { L: i % 2 ? 52 : 68, a: i % 2 ? 9 : 18, b: i % 2 ? 24 : 16 };
      return { ...f, forehead: lin(lab), cheeks: lin(lab) };
    });
    const r = estimateSkin(s, ctx(), S);
    expect(r.status).toBe('not-sure');
    expect(r.mstOptions).toEqual([]);
    expect(r.reasons).toContain('unsteady');
    // Region readings are still recorded, so a "not sure" can be diagnosed.
    expect(r.debug.foreheadLab).not.toBeNull();
    expect(r.debug.cheeksLab).not.toBeNull();
    expect(r.debug.neckLab).not.toBeNull();
    expect(r.debug.hairLab).not.toBeNull();
  });

  it('without a card, penalties still lower confidence (scaled, not hidden by the cap)', () => {
    const r = estimateSkin(
      frames(25, { card: null, forehead: null }),
      ctx({ cardExpected: false }),
      S,
    );
    expect(r.confidence).toBeCloseTo(0.54, 2);
    expect(
      estimateSkin(frames(25, { card: null }), ctx({ cardExpected: false }), S).confidence,
    ).toBe(0.6);
  });

  it('reasons found before sampling are reported, and the exposure time is kept', () => {
    const r = estimateSkin(
      frames(25),
      ctx({ extraReasons: ['exposure-unset'], exposureTime: 312.5 }),
      S,
    );
    expect(r.reasons).toContain('exposure-unset');
    expect(r.debug.exposureTime).toBe(312.5);
  });

  it("many problems at once end in 'not sure', never a guess", () => {
    const shaky = frames(12, {
      forehead: null,
      card: null,
      neck: lin({ L: 40, a: 4, b: 9 }),
    }).map((f, i) => ({
      ...f,
      cheeks: lin(i % 2 ? { L: 58, a: 13, b: 20 } : { L: 62, a: 13, b: 20 }),
    }));
    const r = estimateSkin(shaky, ctx({ cardExpected: false, locked: false, framesTried: 40 }), S);
    expect(r.status).toBe('not-sure');
    expect(r.mstOptions).toEqual([]);
    expect(r.reasons).toContain('low-confidence');
  });

  it('a blue cast (white balance locked wrong) is "not sure", never D1 (lab run: b* -1.6 to -6)', () => {
    const r = estimateSkin(
      frames(25, {}, { L: 57, a: 7.5, b: -5 }),
      ctx({ cardExpected: false }),
      S,
    );
    expect(r.status).toBe('not-sure');
    expect(r.depthGroup).toBe('unknown');
    expect(r.reasons).toContain('colour-cast');
  });

  it('a green cast (hue past 90°) is "not sure"', () => {
    const r = estimateSkin(
      frames(25, {}, { L: 57, a: -3, b: 15 }),
      ctx({ cardExpected: false }),
      S,
    );
    expect(r.reasons).toContain('colour-cast');
  });

  it('a nearly grey reading (b* under 3) is "not sure"', () => {
    const r = estimateSkin(
      frames(25, {}, { L: 50, a: 6.5, b: 0.1 }),
      ctx({ cardExpected: false }),
      S,
    );
    expect(r.reasons).toContain('colour-cast');
  });

  it("no skin in any frame is 'not sure'", () => {
    const r = estimateSkin(frames(25, { forehead: null, cheeks: null }), ctx(), S);
    expect(r.status).toBe('not-sure');
    expect(r.reasons).toContain('no-skin');
  });

  it('every depth group can be reached, darkest to lightest', () => {
    const groups = [
      { L: 78, a: 8, b: 16 },
      { L: 66, a: 11, b: 20 },
      { L: 58, a: 13, b: 22 },
      { L: 45, a: 14, b: 22 },
      { L: 28, a: 10, b: 14 },
    ].map((lab) => estimateSkin(frames(25, {}, lab), ctx(), S).depthGroup);
    expect(groups).toEqual(['D1', 'D2', 'D3', 'D4', 'D5']);
  });
});

describe('widen', () => {
  it('keeps 5 swatches inside 1–10', () => {
    expect(widen([1, 2, 3], 5)).toEqual([1, 2, 3, 4, 5]);
    expect(widen([8, 9, 10], 5)).toEqual([6, 7, 8, 9, 10]);
    expect(widen([4, 5, 6], 5)).toEqual([3, 4, 5, 6, 7]);
  });
});
