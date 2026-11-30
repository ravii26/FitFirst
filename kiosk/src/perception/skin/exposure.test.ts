import { describe, expect, it } from 'vitest';
import { lToY, nextExposure, settled } from './exposure';

const range = { min: 2.44, max: 333, step: 2.44 };
const target = { low: 40, high: 70, aim: 55 };

describe('exposure for the face', () => {
  it('L* to luminance', () => {
    expect(lToY(100)).toBeCloseTo(1, 5);
    expect(lToY(50)).toBeCloseTo(0.184, 3);
  });

  it('a face inside the range needs no change', () => {
    expect(nextExposure(156.25, 55, range, target)).toEqual({ kind: 'ok' });
  });

  it('a near-black face lengthens the exposure, at most x4 per step', () => {
    const n = nextExposure(50, 5, range, target);
    expect(n.kind).toBe('set');
    if (n.kind === 'set') expect(n.value).toBeCloseTo(200, -1);
  });

  it('never goes past the longest allowed exposure', () => {
    const n = nextExposure(156.25, 5, range, target);
    expect(n.kind).toBe('set');
    if (n.kind === 'set') expect(n.value).toBeCloseTo(332, 0); // 333 rounded down to the 2.44 step
  });

  it('already at the longest exposure and still dark: limit', () => {
    expect(nextExposure(333, 10, range, target)).toEqual({ kind: 'limit' });
  });

  it('a washed-out face shortens the exposure, at most by half', () => {
    const n = nextExposure(156.25, 95, range, target);
    expect(n.kind).toBe('set');
    if (n.kind === 'set') expect(n.value).toBeCloseTo(78, 0);
  });

  it('values land on the camera step', () => {
    const n = nextExposure(100, 30, range, target);
    expect(n.kind).toBe('set');
    if (n.kind === 'set') expect((n.value / range.step) % 1).toBeCloseTo(0, 6);
  });
});

describe('waiting for automatic exposure to settle (DEC-48)', () => {
  const rising = [0, 100, 200, 300, 400, 500].map((t, i) => ({ t, L: 20 + i * 6 }));
  const steady = [0, 100, 200, 300, 400, 500].map((t, i) => ({ t, L: 52 + (i % 2) }));

  it('a picture still brightening has not settled', () => {
    expect(settled(rising, 500, 2, 500)).toBe(false);
  });

  it('readings within ±2 for half a second have settled', () => {
    expect(settled(steady, 500, 2, 500)).toBe(true);
  });

  it('too few readings, or too short a window, is not settled yet', () => {
    expect(settled(steady.slice(0, 2), 100, 2, 500)).toBe(false);
    expect(settled(steady.slice(0, 3), 200, 2, 500)).toBe(false);
  });

  it('the 66 ms limit lets a dim room (auto chose 62.5 ms) be reached', () => {
    const n = nextExposure(
      156.25,
      20,
      { min: 2.44, max: 666, step: 2.44 },
      { low: 40, high: 70, aim: 55 },
    );
    expect(n.kind).toBe('set');
    if (n.kind === 'set') expect(n.value).toBeGreaterThan(333);
  });
});
