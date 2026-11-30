import { describe, expect, it } from 'vitest';
import {
  angleStdDev,
  deltaE00,
  hueAngle,
  ita,
  labToLinear,
  linearToLab,
  linearToSrgbByte,
  median,
  srgbBytesToLab,
  SRGB_TO_LINEAR,
} from './color';

describe('colour conversions', () => {
  it('white and black land on L* 100 and 0 with no colour', () => {
    const w = srgbBytesToLab(255, 255, 255);
    expect(w.L).toBeCloseTo(100, 1);
    expect(Math.abs(w.a)).toBeLessThan(0.01);
    expect(Math.abs(w.b)).toBeLessThan(0.01);
    expect(srgbBytesToLab(0, 0, 0).L).toBeCloseTo(0, 5);
  });

  it('sRGB 119 grey is about L* 50', () => {
    expect(srgbBytesToLab(119, 119, 119).L).toBeCloseTo(50.0, 0);
  });

  it('matches published values for pure sRGB red', () => {
    const r = srgbBytesToLab(255, 0, 0);
    expect(r.L).toBeCloseTo(53.24, 1);
    expect(r.a).toBeCloseTo(80.09, 0);
    expect(r.b).toBeCloseTo(67.2, 0);
  });

  it('Lab → linear → Lab round-trips', () => {
    const lab = { L: 62, a: 14, b: 22 };
    const back = linearToLab(labToLinear(lab));
    expect(back.L).toBeCloseTo(62, 4);
    expect(back.a).toBeCloseTo(14, 4);
    expect(back.b).toBeCloseTo(22, 4);
  });

  it('byte → linear → byte round-trips', () => {
    for (const v of [0, 1, 10, 64, 128, 200, 255])
      expect(linearToSrgbByte(SRGB_TO_LINEAR[v])).toBe(v);
  });
});

describe('ITA° and hue', () => {
  it('ITA is 90° on the L* = 50 line pushed up, 0° at L* 50', () => {
    expect(ita({ L: 50, a: 10, b: 20 })).toBeCloseTo(0, 6);
    expect(ita({ L: 70, a: 10, b: 20 })).toBeCloseTo(45, 6);
    expect(ita({ L: 30, a: 10, b: 20 })).toBeCloseTo(-45, 6);
  });

  it('hue angle is atan2(b, a) in 0–360', () => {
    expect(hueAngle({ L: 50, a: 10, b: 10 })).toBeCloseTo(45, 6);
    expect(hueAngle({ L: 50, a: 10, b: -10 })).toBeCloseTo(315, 6);
  });

  it('angle spread handles the 0/360 wrap', () => {
    expect(angleStdDev([359, 1, 359, 1])).toBeCloseTo(1.15, 1);
  });
});

describe('CIEDE2000 (Sharma, Wu and Dalal 2005 test pairs)', () => {
  const pairs: [number, number, number, number, number, number, number][] = [
    [50, 2.6772, -79.7751, 50, 0, -82.7485, 2.0425],
    [50, 3.1571, -77.2803, 50, 0, -82.7485, 2.8615],
    [50, 2.5, 0, 50, 0, -2.5, 4.3065],
    [50, 2.5, 0, 73, 25, -18, 27.1492],
    [60.2574, -34.0099, 36.2677, 60.4626, -34.1751, 39.4387, 1.2644],
    [22.7233, 20.0904, -46.694, 23.0331, 14.973, -42.5619, 2.0373],
    [90.9257, -0.5406, -0.9208, 88.6381, -0.8985, -0.7239, 1.5381],
  ];
  it.each(pairs)('pair %#', (L1, a1, b1, L2, a2, b2, want) => {
    expect(deltaE00({ L: L1, a: a1, b: b1 }, { L: L2, a: a2, b: b2 })).toBeCloseTo(want, 3);
  });
});

it('median of even and odd lists', () => {
  expect(median([3, 1, 2])).toBe(2);
  expect(median([4, 1, 3, 2])).toBe(2.5);
  expect(Number.isNaN(median([]))).toBe(true);
});
